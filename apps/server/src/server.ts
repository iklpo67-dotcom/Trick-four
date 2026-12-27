/**
 * TrickFour 실시간 서버 — HTTP(헬스 체크/게스트 세션) + WebSocket 게이트웨이
 *
 * 실행: `npm run start --workspace @trickfour/server` (빌드 후 dist/index.js)
 * 테스트에서 createTrickFourServer({ config: { port: 0, ... } })로 직접 기동한다.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { RULESET_VERSION, isSeat } from '@trickfour/game-engine';
import { type ServerConfig, resolveConfig } from './config.js';
import { SessionService } from './auth/session.js';
import type { SessionUser } from './auth/types.js';
import { InMemoryMatchStore } from './persistence/inMemoryStore.js';
import { JsonFileMatchStore } from './persistence/jsonFileStore.js';
import { SupabaseMatchStore } from './persistence/supabaseStore.js';
import type { LeaderboardRow, MatchStore } from './persistence/types.js';
import type { SettlementPolicy } from './persistence/finalize.js';
import { RoomManager } from './rooms/RoomManager.js';
import { TableRoom } from './rooms/TableRoom.js';
import { MatchmakingQueue } from './matchmaking/MatchmakingQueue.js';
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type ServerMessage,
} from './protocol.js';
import { handleClanHttp } from './clans/http.js';
import { ClanService } from './clans/service.js';
import { InMemoryClanStore, JsonFileClanStore } from './clans/store.js';
import { LeagueMatchmakingQueue } from './clans/leagueQueue.js';
import type { ClanStore } from './clans/types.js';

export interface TrickFourServerOptions {
  config?: Partial<ServerConfig>;
  store?: MatchStore;
  /** 5단계: 클랜·내전 리그 저장소 (미지정 시 CLAN_STORE_PATH 있으면 JSON, 없으면 인메모리) */
  clanStore?: ClanStore;
  sessionSecret?: string;
  rng?: () => number;
  clock?: () => number;
  policy?: Partial<SettlementPolicy>;
  logger?: (level: 'info' | 'warn' | 'error', message: string, detail?: unknown) => void;
}

export interface TrickFourServer {
  readonly config: ServerConfig;
  readonly store: MatchStore;
  readonly clanStore: ClanStore;
  readonly clans: ClanService;
  readonly sessions: SessionService;
  readonly rooms: RoomManager;
  readonly queue: MatchmakingQueue;
  readonly leagueQueue: LeagueMatchmakingQueue;
  readonly httpServer: ReturnType<typeof createServer>;
  readonly wss: WebSocketServer;
  listen(port?: number, host?: string): Promise<{ port: number; host: string }>;
  /** 원격 저장소(Supabase) 초기 적재 완료 대기. 로컬 저장소면 즉시 완료 */
  ready(): Promise<void>;
  close(): Promise<void>;
  address(): { port: number; host: string } | null;
  connectionCount(): number;
}

interface Connection {
  id: string;
  socket: WebSocket;
  user: SessionUser;
  roomId: string | null;
  alive: boolean;
  closed: boolean;
  rateWindowStart: number;
  rateCount: number;
}

const MAX_BODY_BYTES = 4096;

function defaultLogger(level: 'info' | 'warn' | 'error', message: string, detail?: unknown): void {
  if (level === 'error') console.error(`[trickfour] ${message}`, detail ?? '');
  else if (level === 'warn') console.warn(`[trickfour] ${message}`, detail ?? '');
  else if (process.env.NODE_ENV !== 'test') console.log(`[trickfour] ${message}`, detail ?? '');
}

function cryptoRng(): number {
  return randomBytes(4).readUInt32BE(0) / 0x100000000;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  res.end(payload);
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null);
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

export function createTrickFourServer(options: TrickFourServerOptions = {}): TrickFourServer {
  const config = resolveConfig(options.config);
  const clock = options.clock ?? (() => Date.now());
  const rng = options.rng ?? cryptoRng;
  const log = options.logger ?? defaultLogger;
  const startedAt = clock();
  const store: MatchStore =
    options.store ??
    (config.supabaseUrl && config.supabaseServiceRoleKey
      ? new SupabaseMatchStore({
          url: config.supabaseUrl,
          serviceRoleKey: config.supabaseServiceRoleKey,
          logger: log,
        })
      : config.matchStorePath
        ? new JsonFileMatchStore(config.matchStorePath)
        : new InMemoryMatchStore());
  const clanStore: ClanStore =
    options.clanStore ??
    (config.clanStorePath ? new JsonFileClanStore(config.clanStorePath) : new InMemoryClanStore());
  const clans = new ClanService({
    store: clanStore,
    now: clock,
    mmrOf: (userId) => store.getRating(userId).mmr,
    logger: log,
  });
  const sessions = new SessionService({
    sessionSecret: options.sessionSecret ?? config.sessionSecret,
    supabaseJwtSecret: config.supabaseJwtSecret,
    supabaseJwtAudience: config.supabaseJwtAudience,
    allowGuests: config.allowGuests,
    now: clock,
  });

  const connections = new Map<string, Connection>();

  const sendToConnection = (connectionId: string, message: ServerMessage): void => {
    const conn = connections.get(connectionId);
    if (!conn || conn.closed || conn.socket.readyState !== WebSocket.OPEN) return;
    try {
      conn.socket.send(JSON.stringify(message));
    } catch (err) {
      log('error', 'ws send failed', err);
    }
  };

  let leagueQueue!: LeagueMatchmakingQueue;
  const rooms = new RoomManager({
    config,
    store,
    rng,
    clock,
    send: sendToConnection,
    newId: () => randomUUID(),
    policy: options.policy,
    onConnectionBound: (connectionId, roomId) => {
      const conn = connections.get(connectionId);
      if (conn) conn.roomId = roomId;
    },
    onRoomClosed: (roomId) => {
      for (const conn of connections.values()) {
        if (conn.roomId === roomId) conn.roomId = null;
      }
      log('info', `room closed: ${roomId}`);
    },
    onMatchFinalized: (room, record, outcome) => {
      log('info', `match finalized: ${room.id} (${record.id}) at ${outcome.settlement.finalizedAt}`);
      // 6단계: 리그 자동 매칭 방이면 결과를 리그에 자동 기록
      leagueQueue.handleRoomFinalized(room.id, record);
    },
    onError: (code, error) => log('error', `room error: ${code}`, error),
  });

  const LeagueRoomAdd = (userId: string, nickname: string) => {
    let connectionId = `league-offline-${userId}`;
    for (const conn of connections.values()) {
      if (!conn.closed && conn.user.userId === userId) {
        connectionId = conn.id;
        break;
      }
    }
    return { userId, nickname, connectionId };
  };

  leagueQueue = new LeagueMatchmakingQueue({
    clans,
    now: clock,
    onMatched: (info) => {
      const room = rooms.createLeagueMatchmadeRoom({
        teamA: [
          LeagueRoomAdd(info.teamAPlayerIds[0], info.teamAPlayerNicknames[0]),
          LeagueRoomAdd(info.teamAPlayerIds[1], info.teamAPlayerNicknames[1]),
        ],
        teamB: [
          LeagueRoomAdd(info.teamBPlayerIds[0], info.teamBPlayerNicknames[0]),
          LeagueRoomAdd(info.teamBPlayerIds[1], info.teamBPlayerNicknames[1]),
        ],
      });
      log(
        'info',
        `league auto match: ${info.teamAName} vs ${info.teamBName} (${info.matchId}) room=${room.id}`,
      );
      return room.id;
    },
    onError: (code, error) => log('error', `league queue error: ${code}`, error),
  });

  const queue = new MatchmakingQueue({
    config,
    clock,
    onMatched: (group) => {
      rooms.createMatchmadeRoom(group);
    },
    onError: (code, error) => log('error', `matchmaking error: ${code}`, error),
  });

  // -------------------------------------------------------------------------
  // HTTP
  // -------------------------------------------------------------------------

  const httpHandler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
        'access-control-allow-headers': 'content-type,authorization',
      });
      res.end();
      return;
    }
    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        service: '@trickfour/server',
        protocolVersion: PROTOCOL_VERSION,
        rulesetVersion: RULESET_VERSION,
        now: new Date(clock()).toISOString(),
        uptimeSec: Math.max(0, Math.floor((clock() - startedAt) / 1000)),
        rooms: rooms.stats(),
        queue: { casual: queue.size('casual'), ranked: queue.size('ranked') },
        connections: connections.size,
        auth: { guests: config.allowGuests, supabaseJwt: config.supabaseJwtSecret !== null },
        store: { kind: store.kind ?? 'custom', matches: store.listMatches().length },
        clanStore: { kind: clanStore.kind ?? 'custom', ...clans.stats() },
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/auth/guest') {
      if (!config.allowGuests) {
        sendJson(res, 403, { error: 'GUESTS_DISABLED', message: '게스트 로그인이 비활성화되어 있습니다.' });
        return;
      }
      const body = await readJsonBody(req);
      if (body === null) {
        sendJson(res, 400, { error: 'INVALID_BODY', message: '요청 본문이 올바르지 않습니다.' });
        return;
      }
      const nickname = typeof body.nickname === 'string' ? body.nickname : undefined;
      const issued = sessions.issueGuest(nickname);
      sendJson(res, 201, {
        token: issued.token,
        user: { userId: issued.user.userId, nickname: issued.user.nickname, isGuest: issued.user.isGuest },
        protocolVersion: PROTOCOL_VERSION,
      });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/leaderboard') {
      const limitRaw = Number(url.searchParams.get('limit') ?? '20');
      const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, Math.floor(limitRaw))) : 20;
      let rows: LeaderboardRow[];
      if (store.fetchLeaderboard) {
        // Supabase 등 원격 저장소: get_leaderboard RPC(닉네임 포함) 우선, 실패 시 캐시로 대체
        try {
          rows = await store.fetchLeaderboard(limit);
        } catch (err) {
          log('warn', 'leaderboard fetch failed; serving cached rows', err);
          rows = store.getLeaderboard(limit);
        }
      } else {
        rows = store.getLeaderboard(limit);
      }
      sendJson(res, 200, {
        leaderboard: rows.map((row) => ({
          profileId: row.profileId,
          nickname: row.nickname ?? null,
          mmr: row.mmr,
          gamesPlayed: row.gamesPlayed,
          wins: row.wins,
          peakMmr: row.peakMmr,
        })),
      });
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/account') {
      // 본인 계정 삭제: 유효한 세션 토큰(로컬 tf1.* 또는 Supabase JWT)의 Authorization: Bearer 필요
      const authHeader = req.headers.authorization;
      const bearer = typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : null;
      const token = bearer ?? url.searchParams.get('token');
      const auth = sessions.authenticate(token);
      if (!auth.ok) {
        sendJson(res, 401, { error: auth.code, message: auth.message });
        return;
      }
      const userId = auth.user.userId;
      // 진행 중인 방/매칭 큐/연결을 먼저 정리한다 (방 안에 있으면 탈주 처리 후 종료)
      queue.leave(userId);
      for (const conn of [...connections.values()]) {
        if (conn.user.userId !== userId) continue;
        if (conn.roomId) {
          rooms.getRoom(conn.roomId)?.leave(conn.id);
          conn.roomId = null;
        }
        conn.closed = true;
        connections.delete(conn.id);
        try {
          conn.socket.close(4002, 'ACCOUNT_DELETED');
        } catch {
          conn.socket.terminate();
        }
      }
      try {
        const result = await store.deleteAccount(userId);
        log('info', `account deleted: ${userId} (anonymized ${result.anonymizedMatches})`);
        sendJson(res, 200, {
          deleted: result.deleted,
          profileId: result.profileId,
          deletedAt: result.deletedAt,
          anonymizedMatches: result.anonymizedMatches,
        });
      } catch (err) {
        log('error', 'account deletion failed', err);
        sendJson(res, 502, {
          error: 'DELETE_FAILED',
          message: '계정 삭제 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
        });
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/') {
      sendJson(res, 200, {
        service: '@trickfour/server',
        protocolVersion: PROTOCOL_VERSION,
        rulesetVersion: RULESET_VERSION,
        endpoints: [
          '/health',
          'POST /auth/guest',
          '/leaderboard',
          'DELETE /account',
          '/clans',
          'POST /clans',
          'POST /clans/join',
          '/clans/:id',
          '/clans/:id/leagues',
          '/leagues/:leagueId',
          'POST /leagues/:leagueId/queue/join',
          'GET /leagues/:leagueId/queue',
          'POST /leagues/:leagueId/matches/:matchId/resolve',
          '/clans/:id/hall-of-fame',
          'POST /leagues/:leagueId/postseason/start',
          'GET /leagues/:leagueId/postseason',
          'POST /leagues/:leagueId/postseason/:seriesId/lineup',
          'POST /leagues/:leagueId/postseason/:seriesId/sets/:setNumber/result',
          'POST /leagues/:leagueId/postseason/:seriesId/sets/:setNumber/checkin',
          'POST /leagues/:leagueId/postseason/:seriesId/schedule',
          'POST /leagues/:leagueId/postseason/:seriesId/modifiers',
          'POST /leagues/:leagueId/postseason/:seriesId/modifiers/draw',
          'WS /ws?token=',
        ],
      });
      return;
    }
    if (
      await handleClanHttp(
        {
          service: clans,
          leagueQueue,
          authenticate: (token) => sessions.authenticate(token),
          logger: log,
        },
        req,
        res,
        url,
      )
    ) {
      return;
    }
    sendJson(res, 404, { error: 'NOT_FOUND', message: '존재하지 않는 경로입니다.' });
  };

  const httpServer = createServer((req, res) => {
    httpHandler(req, res).catch((err) => {
      log('error', 'http handler failed', err);
      if (!res.headersSent) sendJson(res, 500, { error: 'INTERNAL_ERROR' });
      else res.end();
    });
  });

  // -------------------------------------------------------------------------
  // WebSocket
  // -------------------------------------------------------------------------

  const wss = new WebSocketServer({ noServer: true, maxPayload: config.maxMessageBytes });

  httpServer.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws' && url.pathname !== '/') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    let user: SessionUser | null = null;
    const queryToken = url.searchParams.get('token');
    const authHeader = req.headers.authorization;
    const bearer = typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : null;
    const token = queryToken ?? bearer;
    if (token) {
      const result = sessions.authenticate(token);
      if (result.ok) {
        user = result.user;
      } else {
        socket.write(`HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ error: result.code, message: result.message })}`);
        socket.destroy();
        return;
      }
    } else if (config.allowGuests) {
      // 개발 편의: 토큰 없이 연결하면 게스트 세션을 자동 발급 (닉네임은 ?nickname=)
      user = sessions.issueGuest(url.searchParams.get('nickname') ?? undefined).user;
    } else {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const authenticated = user;
    wss.handleUpgrade(req, socket, head, (ws) => {
      handleConnection(ws, authenticated);
    });
  });

  const handleConnection = (ws: WebSocket, user: SessionUser): void => {
    const conn: Connection = {
      id: randomUUID(),
      socket: ws,
      user,
      roomId: null,
      alive: true,
      closed: false,
      rateWindowStart: clock(),
      rateCount: 0,
    };
    connections.set(conn.id, conn);

    // 같은 사용자의 기존 연결이 있으면 교체한다 (재접속)
    for (const existing of connections.values()) {
      if (existing.id !== conn.id && existing.user.userId === user.userId) {
        existing.closed = true;
        connections.delete(existing.id);
        try {
          existing.socket.close(4001, 'REPLACED');
        } catch {
          existing.socket.terminate();
        }
      }
    }

    send(conn, {
      type: 'welcome',
      protocolVersion: PROTOCOL_VERSION,
      rulesetVersion: RULESET_VERSION,
      user: { userId: user.userId, nickname: user.nickname, isGuest: user.isGuest },
    });

    // 진행 중인 방/큐에 좌석이 있으면 자동 재접속
    const existingRoom = rooms.findRoomForUser(user.userId);
    if (existingRoom) {
      const res = existingRoom.reconnect(user, conn.id);
      if (!res.ok) log('info', `auto reconnect skipped: ${res.code}`);
    }
    queue.markReconnected(user.userId, conn.id);

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        send(conn, { type: 'error', code: 'INVALID_MESSAGE', message: '텍스트 JSON 메시지만 지원합니다.' });
        return;
      }
      handleRawMessage(conn, data.toString('utf8'));
    });
    ws.on('pong', () => {
      conn.alive = true;
    });
    ws.on('close', () => handleClose(conn));
    ws.on('error', () => {
      /* close 이벤트에서 정리 */
    });
  };

  const handleClose = (conn: Connection): void => {
    if (conn.closed && !connections.has(conn.id)) {
      // 이미 교체된 연결 — 정리만
    }
    if (connections.get(conn.id) === conn) {
      connections.delete(conn.id);
    }
    queue.markDisconnected(conn.id);
    if (conn.roomId) {
      const room = rooms.getRoom(conn.roomId);
      room?.onDisconnect(conn.id);
      conn.roomId = null;
    }
  };

  function send(conn: Connection, message: ServerMessage): void {
    if (conn.closed || conn.socket.readyState !== WebSocket.OPEN) return;
    try {
      conn.socket.send(JSON.stringify(message));
    } catch (err) {
      log('error', 'ws send failed', err);
    }
  }

  const sendError = (conn: Connection, code: string, message: string, requestId?: unknown): void => {
    send(conn, {
      type: 'error',
      ...(typeof requestId === 'string' ? { requestId } : {}),
      code,
      message,
    });
  };

  const handleRawMessage = (conn: Connection, raw: string): void => {
    // 간단한 rate limit (연결당 초당 메시지 수)
    const now = clock();
    if (now - conn.rateWindowStart >= 1000) {
      conn.rateWindowStart = now;
      conn.rateCount = 0;
    }
    conn.rateCount += 1;
    if (conn.rateCount > config.rateLimitPerSecond) {
      sendError(conn, 'RATE_LIMITED', '메시지를 너무 빠르게 보냈습니다.');
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      sendError(conn, 'INVALID_JSON', 'JSON 메시지를 해석할 수 없습니다.');
      return;
    }
    if (!parsed || typeof parsed !== 'object' || typeof (parsed as { type?: unknown }).type !== 'string') {
      sendError(conn, 'INVALID_MESSAGE', 'type 필드가 있는 객체 메시지가 필요합니다.');
      return;
    }
    const msg = parsed as ClientMessage & { requestId?: unknown };
    const requestId = typeof msg.requestId === 'string' ? msg.requestId : undefined;

    try {
      routeMessage(conn, msg, requestId);
    } catch (err) {
      log('error', 'message handler failed', err);
      sendError(conn, 'INTERNAL_ERROR', '메시지 처리 중 오류가 발생했습니다.', requestId);
    }
  };

  const currentRoom = (conn: Connection): TableRoom | null => {
    return conn.roomId ? rooms.getRoom(conn.roomId) : null;
  };

  /** 종료된 방에 머무는 연결은 새 방/매칭을 위해 자동 정리 */
  const leaveEndedRoom = (conn: Connection): void => {
    const room = currentRoom(conn);
    if (!room) return;
    if (room.phase !== 'ended') return;
    room.leave(conn.id);
    conn.roomId = null;
  };

  const routeMessage = (conn: Connection, msg: ClientMessage, requestId?: string): void => {
    switch (msg.type) {
      case 'ping':
        send(conn, { type: 'pong', now: clock() });
        return;

      case 'createRoom': {
        leaveEndedRoom(conn);
        if (conn.roomId) {
          sendError(conn, 'ALREADY_IN_ROOM', '이미 방에 참가하고 있습니다.', requestId);
          return;
        }
        const res = rooms.createCustomRoom(conn.user, conn.id);
        if (!res.ok) {
          sendError(conn, res.code, res.message, requestId);
          return;
        }
        conn.roomId = res.room.id;
        send(conn, {
          type: 'roomCreated',
          ...(requestId ? { requestId } : {}),
          roomId: res.room.id,
          inviteCode: res.room.inviteCode as string,
          seat: res.seat,
        });
        return;
      }

      case 'joinRoom': {
        leaveEndedRoom(conn);
        if (conn.roomId) {
          sendError(conn, 'ALREADY_IN_ROOM', '이미 방에 참가하고 있습니다.', requestId);
          return;
        }
        if (typeof msg.inviteCode !== 'string' || msg.inviteCode.trim() === '') {
          sendError(conn, 'INVALID_INVITE_CODE', '초대 코드를 입력하세요.', requestId);
          return;
        }
        const res = rooms.joinRoomByCode(conn.user, conn.id, msg.inviteCode);
        if (!res.ok) {
          sendError(conn, res.code, res.message, requestId);
          return;
        }
        conn.roomId = res.room.id;
        send(conn, {
          type: 'joined',
          ...(requestId ? { requestId } : {}),
          roomId: res.room.id,
          inviteCode: res.room.inviteCode,
          seat: res.seat,
        });
        return;
      }

      case 'leaveRoom': {
        const room = currentRoom(conn);
        if (!room) {
          sendError(conn, 'NOT_IN_ROOM', '참가 중인 방이 없습니다.', requestId);
          return;
        }
        room.leave(conn.id);
        conn.roomId = null;
        send(conn, { type: 'roomLeft', ...(requestId ? { requestId } : {}) });
        return;
      }

      case 'setReady': {
        const room = currentRoom(conn);
        if (!room) return sendError(conn, 'NOT_IN_ROOM', '참가 중인 방이 없습니다.', requestId);
        const seat = room.findSeatByConnection(conn.id);
        if (seat === undefined) return sendError(conn, 'NOT_IN_ROOM', '좌석을 찾을 수 없습니다.', requestId);
        const res = room.setReady(seat, msg.ready === true);
        if (!res.ok) sendError(conn, res.code ?? 'READY_FAILED', res.message ?? '준비 상태를 변경할 수 없습니다.', requestId);
        return;
      }

      case 'addBot': {
        const ctx = requireHostContext(conn, requestId);
        if (!ctx) return;
        if (msg.seat !== undefined && !isSeat(msg.seat)) {
          sendError(conn, 'INVALID_SEAT', '좌석 번호가 올바르지 않습니다.', requestId);
          return;
        }
        const res = ctx.room.addBot(msg.seat);
        if (!res.ok) sendError(conn, res.code, res.message, requestId);
        return;
      }

      case 'fillBots': {
        const ctx = requireHostContext(conn, requestId);
        if (!ctx) return;
        ctx.room.fillBots();
        return;
      }

      case 'removeBot': {
        const ctx = requireHostContext(conn, requestId);
        if (!ctx) return;
        if (!isSeat(msg.seat)) {
          sendError(conn, 'INVALID_SEAT', '좌석 번호가 올바르지 않습니다.', requestId);
          return;
        }
        const res = ctx.room.removeBot(msg.seat);
        if (!res.ok) sendError(conn, res.code ?? 'REMOVE_BOT_FAILED', res.message ?? '봇을 제거할 수 없습니다.', requestId);
        return;
      }

      case 'startMatch': {
        const room = currentRoom(conn);
        if (!room) return sendError(conn, 'NOT_IN_ROOM', '참가 중인 방이 없습니다.', requestId);
        const seat = room.findSeatByConnection(conn.id);
        if (seat === undefined) return sendError(conn, 'NOT_IN_ROOM', '좌석을 찾을 수 없습니다.', requestId);
        const res = room.startMatch({ startedBy: seat });
        if (!res.ok) sendError(conn, res.code, res.message, requestId);
        return;
      }

      case 'enqueue': {
        if (msg.mode !== 'casual' && msg.mode !== 'ranked') {
          sendError(conn, 'INVALID_MODE', 'mode는 casual 또는 ranked여야 합니다.', requestId);
          return;
        }
        leaveEndedRoom(conn);
        const room = currentRoom(conn);
        if (room) {
          if (room.phase !== 'lobby') {
            sendError(conn, 'ALREADY_IN_ROOM', '진행 중인 방/매치가 있으면 매칭 대기할 수 없습니다.', requestId);
            return;
          }
          room.leave(conn.id);
          conn.roomId = null;
        }
        const rating = store.getRating(conn.user.userId);
        const allowBotFill =
          typeof msg.allowBotFill === 'boolean' ? msg.allowBotFill : msg.mode === 'casual';
        const res = queue.enqueue({
          userId: conn.user.userId,
          nickname: conn.user.nickname,
          connectionId: conn.id,
          mode: msg.mode,
          mmr: rating.mmr,
          gamesPlayed: rating.gamesPlayed,
          allowBotFill,
        });
        send(conn, {
          type: 'queued',
          ...(requestId ? { requestId } : {}),
          ticketId: res.entry.ticketId,
          mode: res.entry.mode,
          position: queue.position(conn.user.userId),
        });
        return;
      }

      case 'cancelQueue': {
        queue.leave(conn.user.userId);
        send(conn, { type: 'queueLeft', ...(requestId ? { requestId } : {}) });
        return;
      }

      case 'action': {
        const room = currentRoom(conn);
        if (!room) {
          send(conn, {
            type: 'actionRejected',
            actionId: typeof msg.actionId === 'string' ? msg.actionId : '',
            code: 'NOT_IN_ROOM',
            message: '참가 중인 방이 없습니다.',
          });
          return;
        }
        const res = room.handleAction(conn.id, msg.actionId, msg.expectedStateVersion, msg.action);
        if (!res.ok) {
          send(conn, {
            type: 'actionRejected',
            actionId: typeof msg.actionId === 'string' ? msg.actionId : '',
            code: res.code,
            message: res.message,
          });
        }
        return;
      }

      case 'requestState': {
        const room = currentRoom(conn);
        if (!room) return sendError(conn, 'NOT_IN_ROOM', '참가 중인 방이 없습니다.', requestId);
        send(conn, room.roomInfoMessage());
        const seat = room.findSeatByConnection(conn.id);
        const view = seat !== undefined ? room.snapshotFor(seat) : null;
        if (seat !== undefined && view && room.state) {
          send(conn, { type: 'state', stateVersion: room.stateVersion, view });
        }
        room.broadcastConnection();
        return;
      }

      default:
        sendError(conn, 'UNKNOWN_MESSAGE', `알 수 없는 메시지 타입입니다: ${String((msg as { type?: unknown }).type)}`, requestId);
    }
  };

  const requireHostContext = (conn: Connection, requestId?: string): { room: TableRoom } | null => {
    const room = currentRoom(conn);
    if (!room) {
      sendError(conn, 'NOT_IN_ROOM', '참가 중인 방이 없습니다.', requestId);
      return null;
    }
    const seat = room.findSeatByConnection(conn.id);
    if (seat === undefined) {
      sendError(conn, 'NOT_IN_ROOM', '좌석을 찾을 수 없습니다.', requestId);
      return null;
    }
    if (room.phase !== 'lobby') {
      sendError(conn, 'ROOM_STARTED', '이미 시작된 방입니다.', requestId);
      return null;
    }
    if (room.hostSeat !== seat) {
      sendError(conn, 'NOT_HOST', '방장만 할 수 있는 작업입니다.', requestId);
      return null;
    }
    return { room };
  };

  // -------------------------------------------------------------------------
  // 하트비트
  // -------------------------------------------------------------------------

  const heartbeat = setInterval(() => {
    for (const conn of connections.values()) {
      if (!conn.alive) {
        conn.socket.terminate();
        continue;
      }
      conn.alive = false;
      try {
        conn.socket.ping();
      } catch {
        conn.socket.terminate();
      }
    }
  }, Math.max(50, config.heartbeatIntervalMs));
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  // -------------------------------------------------------------------------
  // 공개 API
  // -------------------------------------------------------------------------

  const listen = (port?: number, host?: string): Promise<{ port: number; host: string }> =>
    new Promise((resolve, reject) => {
      const onError = (err: Error): void => reject(err);
      httpServer.once('error', onError);
      httpServer.listen(port ?? config.port, host ?? config.host, () => {
        httpServer.removeListener('error', onError);
        const addr = httpServer.address();
        if (addr && typeof addr === 'object') {
          queue.start();
          resolve({ port: addr.port, host: addr.address });
        } else {
          reject(new Error('서버 주소를 확인할 수 없습니다.'));
        }
      });
    });

  const ready = async (): Promise<void> => {
    if (store.initialize) await store.initialize();
  };

  const close = async (): Promise<void> => {
    clearInterval(heartbeat);
    queue.stop();
    for (const conn of connections.values()) {
      try {
        conn.socket.terminate();
      } catch {
        /* ignore */
      }
    }
    connections.clear();
    rooms.closeAll();
    try {
      if (store.flush) await store.flush();
    } catch (err) {
      log('error', 'store flush failed on close', err);
    }
    try {
      if (clanStore.flush) await clanStore.flush();
    } catch (err) {
      log('error', 'clan store flush failed on close', err);
    }
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
      httpServer.close(() => resolve());
      httpServer.closeAllConnections?.();
    });
  };

  const address = (): { port: number; host: string } | null => {
    const addr = httpServer.address();
    if (addr && typeof addr === 'object') return { port: addr.port, host: addr.address };
    return null;
  };

  return {
    config,
    store,
    clanStore,
    clans,
    sessions,
    rooms,
    queue,
    leagueQueue,
    httpServer,
    wss,
    listen,
    ready,
    close,
    address,
    connectionCount: () => connections.size,
  };
}
