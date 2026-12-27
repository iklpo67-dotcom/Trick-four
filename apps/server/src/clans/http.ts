/**
 * 5단계 — 클랜·내전 리그 REST API 라우터
 *
 * 기존 Bearer 세션 인증(SessionService.authenticate)을 그대로 재사용한다.
 *   GET    /clans                                   공개 클랜 목록/검색 (+ 로그인 시 내 클랜)
 *   POST   /clans                                   클랜 생성
 *   POST   /clans/join                              초대 코드 또는 공개 가입 / 승인제 신청
 *   GET    /clans/:id                               클랜 상세(멤버·가입 신청·리그 목록)
 *   POST   /clans/:id/requests/:reqId               가입 승인/거절 { action: 'approve'|'reject' }
 *   POST   /clans/:id/leave                         클랜 탈퇴
 *   PATCH  /clans/:id/notice                        클랜 공지 수정 { notice }
 *   PATCH  /clans/:id/members/:userId               역할 변경 { role } / 추방 { kick: true }
 *   POST   /clans/:id/leagues                       내전 리그 생성
 *   GET    /leagues/:leagueId                       리그 상세(참가자·조장·팀·드래프트·대진표·순위표)
 *   POST   /leagues/:leagueId/join                  리그 참가 신청
 *   POST   /leagues/:leagueId/leave                 리그 참가 취소
 *   POST   /leagues/:leagueId/captains              조장 지정 { userId, isCaptain } 또는 { captainIds }
 *   POST   /leagues/:leagueId/draft/start           드래프트 시작
 *   POST   /leagues/:leagueId/draft/pick            팀원 지명 { userId }
 *   POST   /leagues/:leagueId/matches/:matchId/result  경기 결과 입력·수정 { scoreA, scoreB }
 *   POST   /leagues/:leagueId/complete              리그 종료(조기/최종)
 *   PATCH  /leagues/:leagueId/settings              { allowMidLeagueJoin, rules, draftLastRoundStartTeamIndex, endsAt }
 *   POST   /leagues/:leagueId/teams/:teamId/members 진행 중 새 클랜원 팀 추가 { userId }
 *   POST   /leagues/:leagueId/queue/join             자동 2:2 페어 매칭 대기 { mode, partnerId?, isDexMatch? }
 *   POST   /leagues/:leagueId/queue/leave            자동 매칭 대기 취소
 *   GET    /leagues/:leagueId/queue                  선대기 큐 현황
 *   POST   /leagues/:leagueId/matches/:matchId/resolve 일반/탈주/재난 판정 반영
 *   GET    /clans/:id/hall-of-fame                   명예의 전당 조회
 *   POST   /clans/:id/hall-of-fame                   명예의 전당 등록
 *   POST   /leagues/:leagueId/postseason/start       7단계 포스트시즌 시작 (정규 순위 기반 시리즈·포맷·베네핏 초안)
 *   GET    /leagues/:leagueId/postseason             포스트시즌 조회 (시리즈·엔트리·자격·베네핏/패널티·화공 필수 안내)
 *   POST   /leagues/:leagueId/postseason/:seriesId/lineup    조장 엔트리 (세트별 2인 페어·에결 멤버) 제출 — 양 팀 제출 전 비공개(블라인드)
 *   POST   /leagues/:leagueId/postseason/:seriesId/sets/:setNumber/result  세트 결과 (점수·지각·베네핏/패널티 — 수동 없으면 자동 지각 계산)
 *   POST   /leagues/:leagueId/postseason/:seriesId/sets/:setNumber/checkin 세트 체크인 (팀 조장/멤버·관리자) { teamId, checkedInAt? }
 *   POST   /leagues/:leagueId/postseason/:seriesId/schedule  시리즈·세트 예정 시각 설정 (관리자) { scheduledAt, setNumber? }
 *   POST   /leagues/:leagueId/postseason/:seriesId/modifiers 순위별 베네핏/패널티·메모 적용
 *   POST   /leagues/:leagueId/postseason/:seriesId/modifiers/draw  베네핏/패널티 세트 추첨 (관리자) { method: 'ladder'|'pinball', seed? }
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthenticateResult } from '../auth/session.js';
import type { SessionUser } from '../auth/types.js';
import { ClanError, type ClanService } from './service.js';
import type { LeagueMatchmakingQueue } from './leagueQueue.js';

const MAX_CLAN_BODY_BYTES = 16 * 1024;

export interface ClanHttpContext {
  service: ClanService;
  leagueQueue: LeagueMatchmakingQueue;
  authenticate: (token: string | null | undefined) => AuthenticateResult;
  logger?: (level: 'info' | 'warn' | 'error', message: string, detail?: unknown) => void;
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
    let aborted = false;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      if (aborted) return;
      size += chunk.length;
      if (size > MAX_CLAN_BODY_BYTES) {
        aborted = true;
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {});
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => {
      if (!aborted) resolve(null);
    });
  });
}

function bearerOf(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

interface RouteContext {
  ctx: ClanHttpContext;
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: string[];
  query: URLSearchParams;
}

type RouteHandler = (route: RouteContext) => Promise<void> | void;

function optionalUser(route: RouteContext): SessionUser | null {
  const token = bearerOf(route.req);
  if (!token) return null;
  const auth = route.ctx.authenticate(token);
  return auth.ok ? auth.user : null;
}

function requiredUser(route: RouteContext): SessionUser {
  const token = bearerOf(route.req);
  if (!token) throw new ClanError(401, 'AUTH_REQUIRED', '세션 토큰이 필요합니다.');
  const auth = route.ctx.authenticate(token);
  if (!auth.ok) throw new ClanError(401, auth.code, auth.message);
  return auth.user;
}

async function body(route: RouteContext): Promise<Record<string, unknown>> {
  const parsed = await readJsonBody(route.req);
  if (parsed === null) throw new ClanError(400, 'INVALID_BODY', '요청 본문이 올바른 JSON 객체가 아닙니다.');
  return parsed;
}

interface RouteDef {
  method: string;
  pattern: RegExp;
  handler: RouteHandler;
}

const ROUTES: RouteDef[] = [
  {
    method: 'GET',
    pattern: /^\/clans$/,
    handler: (route) => {
      const viewer = optionalUser(route);
      const limitRaw = Number(route.query.get('limit') ?? '50');
      const response = route.ctx.service.listClans(viewer, {
        q: route.query.get('q') ?? undefined,
        limit: Number.isFinite(limitRaw) ? limitRaw : 50,
      });
      sendJson(route.res, 200, response);
    },
  },
  {
    method: 'POST',
    pattern: /^\/clans$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const clan = route.ctx.service.createClan(actor, {
        name: b.name,
        tag: b.tag,
        description: b.description,
        notice: b.notice,
        joinPolicy: b.joinPolicy,
      });
      sendJson(route.res, 201, { clan });
    },
  },
  {
    method: 'POST',
    pattern: /^\/clans\/join$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const result = route.ctx.service.joinClan(actor, {
        clanId: b.clanId,
        inviteCode: b.inviteCode ?? b.code,
        message: b.message,
      });
      sendJson(route.res, 200, result);
    },
  },
  {
    method: 'GET',
    pattern: /^\/clans\/([^/]+)$/,
    handler: (route) => {
      const viewer = optionalUser(route);
      const clan = route.ctx.service.getClan(decode(route.params[0]!), viewer);
      sendJson(route.res, 200, { clan });
    },
  },
  {
    method: 'POST',
    pattern: /^\/clans\/([^/]+)\/requests\/([^/]+)$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const clan = route.ctx.service.decideJoinRequest(actor, decode(route.params[0]!), decode(route.params[1]!), b.action);
      sendJson(route.res, 200, { clan });
    },
  },
  {
    method: 'POST',
    pattern: /^\/clans\/([^/]+)\/leave$/,
    handler: (route) => {
      const actor = requiredUser(route);
      const result = route.ctx.service.leaveClan(actor, decode(route.params[0]!));
      sendJson(route.res, 200, result);
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/clans\/([^/]+)\/notice$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const clan = route.ctx.service.updateNotice(actor, decode(route.params[0]!), b.notice);
      sendJson(route.res, 200, { clan });
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/clans\/([^/]+)\/members\/([^/]+)$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const clan = route.ctx.service.updateMember(actor, decode(route.params[0]!), decode(route.params[1]!), {
        role: b.role,
        kick: b.kick,
      });
      sendJson(route.res, 200, { clan });
    },
  },
  {
    method: 'POST',
    pattern: /^\/clans\/([^/]+)\/leagues$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const league = route.ctx.service.createLeague(actor, decode(route.params[0]!), {
        title: b.title,
        description: b.description,
        startDate: b.startDate,
        endDate: b.endDate,
        teamCount: b.teamCount,
        draftMode: b.draftMode,
        allowMidLeagueJoin: b.allowMidLeagueJoin,
        rules: b.rules,
        draftLastRoundStartTeamIndex: b.draftLastRoundStartTeamIndex,
        endsAt: b.endsAt,
      });
      sendJson(route.res, 201, { league });
    },
  },
  {
    method: 'GET',
    pattern: /^\/leagues\/([^/]+)$/,
    handler: (route) => {
      const viewer = optionalUser(route);
      const league = route.ctx.service.getLeague(decode(route.params[0]!), viewer);
      sendJson(route.res, 200, { league });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/join$/,
    handler: (route) => {
      const actor = requiredUser(route);
      const league = route.ctx.service.joinLeague(actor, decode(route.params[0]!));
      sendJson(route.res, 200, { league });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/leave$/,
    handler: (route) => {
      const actor = requiredUser(route);
      const league = route.ctx.service.leaveLeague(actor, decode(route.params[0]!));
      sendJson(route.res, 200, { league });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/captains$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const league = route.ctx.service.setCaptains(actor, decode(route.params[0]!), {
        userId: b.userId,
        isCaptain: b.isCaptain,
        captainIds: b.captainIds,
      });
      sendJson(route.res, 200, { league });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/draft\/start$/,
    handler: (route) => {
      const actor = requiredUser(route);
      const league = route.ctx.service.startDraft(actor, decode(route.params[0]!));
      sendJson(route.res, 200, { league });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/draft\/pick$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const league = route.ctx.service.draftPick(actor, decode(route.params[0]!), b.userId);
      sendJson(route.res, 200, { league });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/matches\/([^/]+)\/result$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const league = route.ctx.service.recordMatchResult(
        actor,
        decode(route.params[0]!),
        decode(route.params[1]!),
        b.scoreA,
        b.scoreB,
      );
      sendJson(route.res, 200, { league });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/complete$/,
    handler: (route) => {
      const actor = requiredUser(route);
      const league = route.ctx.service.completeLeague(actor, decode(route.params[0]!));
      sendJson(route.res, 200, { league });
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/leagues\/([^/]+)\/settings$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const league = route.ctx.service.updateLeagueSettings(actor, decode(route.params[0]!), {
        allowMidLeagueJoin: b.allowMidLeagueJoin,
        rules: b.rules,
        draftLastRoundStartTeamIndex: b.draftLastRoundStartTeamIndex,
        endsAt: b.endsAt,
      });
      sendJson(route.res, 200, { league });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/teams\/([^/]+)\/members$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const league = route.ctx.service.addTeamMember(
        actor,
        decode(route.params[0]!),
        decode(route.params[1]!),
        b.userId,
      );
      sendJson(route.res, 200, { league });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/queue\/join$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const leagueId = decode(route.params[0]!);
      const result = route.ctx.leagueQueue.join(actor, leagueId, {
        mode: b.mode,
        partnerId: b.partnerId,
        isDexMatch: b.isDexMatch,
      });
      const league = route.ctx.service.getLeague(leagueId, actor);
      sendJson(route.res, 200, { ...result, league });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/queue\/leave$/,
    handler: (route) => {
      const actor = requiredUser(route);
      const leagueId = decode(route.params[0]!);
      const queue = route.ctx.leagueQueue.leave(actor, leagueId);
      const league = route.ctx.service.getLeague(leagueId, actor);
      sendJson(route.res, 200, { queue, league });
    },
  },
  {
    method: 'GET',
    pattern: /^\/leagues\/([^/]+)\/queue$/,
    handler: (route) => {
      const viewer = optionalUser(route);
      const queue = route.ctx.leagueQueue.snapshot(decode(route.params[0]!), viewer?.userId ?? null);
      sendJson(route.res, 200, { queue });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/matches\/([^/]+)\/resolve$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const league = route.ctx.service.resolveLeagueMatch(
        actor,
        decode(route.params[0]!),
        decode(route.params[1]!),
        {
          type: b.type as 'normal' | 'forfeit' | 'disaster' | undefined,
          scoreA: b.scoreA,
          scoreB: b.scoreB,
          abandonedTeamId: b.abandonedTeamId,
          disasterScoreDiff: b.disasterScoreDiff,
          leadingTeamId: b.leadingTeamId,
        },
      );
      sendJson(route.res, 200, { league });
    },
  },
  {
    method: 'GET',
    pattern: /^\/clans\/([^/]+)\/hall-of-fame$/,
    handler: (route) => {
      const result = route.ctx.service.getHallOfFame(decode(route.params[0]!));
      sendJson(route.res, 200, result);
    },
  },
  {
    method: 'POST',
    pattern: /^\/clans\/([^/]+)\/hall-of-fame$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const result = route.ctx.service.addHallOfFame(actor, decode(route.params[0]!), b);
      sendJson(route.res, 201, result);
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/postseason\/start$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const postseason = route.ctx.service.startPostseason(actor, decode(route.params[0]!), b);
      sendJson(route.res, 201, { postseason });
    },
  },
  {
    method: 'GET',
    pattern: /^\/leagues\/([^/]+)\/postseason$/,
    handler: (route) => {
      const viewer = optionalUser(route);
      const postseason = route.ctx.service.getPostseason(decode(route.params[0]!), viewer);
      sendJson(route.res, 200, { postseason });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/postseason\/([^/]+)\/lineup$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const postseason = route.ctx.service.submitPostseasonLineup(
        actor,
        decode(route.params[0]!),
        decode(route.params[1]!),
        b,
      );
      sendJson(route.res, 200, { postseason });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/postseason\/([^/]+)\/sets\/([^/]+)\/result$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const rawSetNumber = decode(route.params[2]!);
      const setNumber = /^\d+$/.test(rawSetNumber) ? Number(rawSetNumber) : rawSetNumber;
      const postseason = route.ctx.service.recordPostseasonSetResult(
        actor,
        decode(route.params[0]!),
        decode(route.params[1]!),
        setNumber,
        b,
      );
      sendJson(route.res, 200, { postseason });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/postseason\/([^/]+)\/modifiers$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const postseason = route.ctx.service.applyPostseasonModifiers(
        actor,
        decode(route.params[0]!),
        decode(route.params[1]!),
        b,
      );
      sendJson(route.res, 200, { postseason });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/postseason\/([^/]+)\/modifiers\/draw$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const postseason = route.ctx.service.drawPostseasonBenefit(
        actor,
        decode(route.params[0]!),
        decode(route.params[1]!),
        { method: b.method, seed: b.seed },
      );
      sendJson(route.res, 200, { postseason });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/postseason\/([^/]+)\/schedule$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const postseason = route.ctx.service.setPostseasonSchedule(
        actor,
        decode(route.params[0]!),
        decode(route.params[1]!),
        { scheduledAt: b.scheduledAt, setNumber: b.setNumber },
      );
      sendJson(route.res, 200, { postseason });
    },
  },
  {
    method: 'POST',
    pattern: /^\/leagues\/([^/]+)\/postseason\/([^/]+)\/sets\/([^/]+)\/checkin$/,
    handler: async (route) => {
      const actor = requiredUser(route);
      const b = await body(route);
      const rawSetNumber = decode(route.params[2]!);
      const setNumber = /^\d+$/.test(rawSetNumber) ? Number(rawSetNumber) : rawSetNumber;
      const postseason = route.ctx.service.checkInPostseasonSet(
        actor,
        decode(route.params[0]!),
        decode(route.params[1]!),
        setNumber,
        { teamId: b.teamId, checkedInAt: b.checkedInAt },
      );
      sendJson(route.res, 200, { postseason });
    },
  },
];

/** 클랜/리그 경로면 처리하고 true, 아니면 false (다른 라우트로 넘김) */
export async function handleClanHttp(
  ctx: ClanHttpContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const pathname = url.pathname;
  if (pathname !== '/clans' && !pathname.startsWith('/clans/') && !pathname.startsWith('/leagues/')) {
    return false;
  }
  const method = req.method ?? 'GET';
  for (const route of ROUTES) {
    if (route.method !== method) continue;
    const match = route.pattern.exec(pathname);
    if (!match) continue;
    try {
      await route.handler({ ctx, req, res, url, params: match.slice(1), query: url.searchParams });
    } catch (error) {
      if (error instanceof ClanError) {
        sendJson(res, error.status, { error: error.code, message: error.message });
        return true;
      }
      ctx.logger?.('error', 'clan route failed', error);
      if (!res.headersSent) sendJson(res, 500, { error: 'INTERNAL_ERROR', message: '서버 오류가 발생했습니다.' });
      else res.end();
    }
    return true;
  }
  sendJson(res, 404, { error: 'NOT_FOUND', message: '존재하지 않는 클랜/리그 경로입니다.' });
  return true;
}
