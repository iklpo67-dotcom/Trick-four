import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SEATS, createSeededRng, type Seat } from '@trickfour/game-engine';
import { type TrickFourServer, createTrickFourServer } from '../src/server';
import { TestClient, autoPlay, jsonContainsAny, sleep, testConfig } from './helpers';

let server: TrickFourServer;
let httpUrl = '';
let wsUrl = '';
const clients: TestClient[] = [];

function track<T extends TestClient>(client: T): T {
  clients.push(client);
  return client;
}

async function guest(nickname: string): Promise<{ token: string; userId: string; nickname: string }> {
  const res = await fetch(`${httpUrl}/auth/guest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nickname }),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { token: string; user: { userId: string; nickname: string; isGuest: boolean } };
  expect(body.user.isGuest).toBe(true);
  return { token: body.token, userId: body.user.userId, nickname: body.user.nickname };
}

async function connectClient(token: string): Promise<TestClient> {
  const client = track(new TestClient(wsUrl, token));
  await client.connect();
  return client;
}

beforeAll(async () => {
  server = createTrickFourServer({
    config: testConfig({
      port: 0,
      host: '127.0.0.1',
      targetScore: 200,
      callTimeMs: 250,
      turnTimeLeadMs: 300,
      turnTimeFollowMs: 300,
      dragonGiftTimeMs: 250,
      roundEndDelayMs: 15,
      botMoveDelayMs: 1,
      disconnectGraceMs: 50,
      botFillRankedMs: 40,
      botFillCasualMs: 30,
      matchTickMs: 10,
      bombWindowMs: 10,
      queueDisconnectGraceMs: 200,
      heartbeatIntervalMs: 60_000,
      heartbeatTimeoutMs: 120_000,
      rateLimitPerSecond: 5000,
    }),
    rng: createSeededRng(20261227),
    logger: () => undefined,
  });
  const addr = await server.listen(0, '127.0.0.1');
  httpUrl = `http://127.0.0.1:${addr.port}`;
  wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
});

afterEach(() => {
  while (clients.length > 0) {
    clients.pop()!.close();
  }
});

afterAll(async () => {
  await server.close();
});

describe('실서버 통합 — HTTP 헬스 체크·게스트 인증', () => {
  it('/health가 상태·프로토콜·방/큐 통계를 돌려준다', async () => {
    const res = await fetch(`${httpUrl}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      protocolVersion: string;
      rulesetVersion: string;
      rooms: { total: number };
      queue: { casual: number; ranked: number };
    };
    expect(body.status).toBe('ok');
    expect(body.protocolVersion).toBe('1.0.0');
    expect(body.rulesetVersion).toBe('trickfour-classic-v1');
    expect(body.rooms.total).toBeGreaterThanOrEqual(0);
    expect(body.queue).toEqual({ casual: 0, ranked: 0 });
  });

  it('잘못된 세션 토큰은 WebSocket 업그레이드를 거부한다', async () => {
    const bad = track(new TestClient(wsUrl, 'tf1.invalid.token'));
    await expect(bad.connect()).rejects.toThrow();
  });
});

describe('실서버 통합 — 친선 방(초대 코드) 4인 게임', () => {
  it('방 생성→초대 코드 참가→봇 충원→준비/시작→비공개 패 필터링→매치 완주·정산', async () => {
    const gA = await guest('길현');
    const gB = await guest('친구');
    const clientA = await connectClient(gA.token);
    const clientB = await connectClient(gB.token);

    const welcomeA = await clientA.waitFor('welcome');
    expect(welcomeA.user).toMatchObject({ userId: gA.userId, nickname: '길현', isGuest: true });
    expect(welcomeA.protocolVersion).toBe('1.0.0');
    await clientB.waitFor('welcome');

    // 방 생성
    clientA.send({ type: 'createRoom', requestId: 'create-1' });
    const created = await clientA.waitFor('roomCreated');
    expect(created.requestId).toBe('create-1');
    expect(created.seat).toBe(0);
    expect(created.inviteCode).toMatch(/^[A-Z2-9]{6}$/);

    // 초대 코드 참가 (소문자/공백도 허용)
    clientB.send({ type: 'joinRoom', inviteCode: ` ${created.inviteCode.toLowerCase()} `, requestId: 'join-1' });
    const joined = await clientB.waitFor('joined');
    expect(joined.seat).toBe(1);
    expect(joined.roomId).toBe(created.roomId);
    await clientA.waitFor('roomInfo', (m) => m.seats.filter(Boolean).length === 2);
    await clientB.waitFor('roomInfo', (m) => m.seats.filter(Boolean).length === 2);

    // 없는 초대 코드
    const gX = await guest('나그네');
    const clientX = await connectClient(gX.token);
    await clientX.waitFor('welcome');
    clientX.send({ type: 'joinRoom', inviteCode: 'ZZZZZZ', requestId: 'join-bad' });
    const notFound = await clientX.waitFor('error', (m) => m.requestId === 'join-bad');
    expect(notFound.code).toBe('ROOM_NOT_FOUND');
    clientX.close();

    // 방장이 봇 2명 충원
    clientA.send({ type: 'addBot', requestId: 'bot-1' });
    clientA.send({ type: 'addBot', requestId: 'bot-2' });
    const fullInfo = await clientA.waitFor('roomInfo', (m) => m.seats.filter(Boolean).length === 4);
    expect(fullInfo.seats.filter((s) => s?.isBot)).toHaveLength(2);
    await clientB.waitFor('roomInfo', (m) => m.seats.filter(Boolean).length === 4);

    // 시작 전 액션 → 거부
    clientA.sendAction({ type: 'decideGrandCall', call: false }, undefined, 'pre-start');
    const preStart = await clientA.waitFor('actionRejected', (m) => m.actionId === 'pre-start');
    expect(preStart.code).toBe('MATCH_NOT_STARTED');

    // 준비 전 시작 실패
    clientA.send({ type: 'startMatch', requestId: 's1' });
    const notReady = await clientA.waitFor('error', (m) => m.requestId === 's1');
    expect(notReady.code).toBe('NOT_ALL_READY');

    // 준비 완료 후 시작
    clientB.send({ type: 'setReady', ready: true });
    clientA.send({ type: 'setReady', ready: true });
    await clientA.waitFor('roomInfo', (m) => m.seats.every((s) => !s || s.ready));
    clientA.send({ type: 'startMatch', requestId: 's2' });

    const startedA = await clientA.waitFor('matchStarted');
    await clientB.waitFor('matchStarted');
    expect(startedA.mode).toBe('custom');
    expect(startedA.seats.filter((s) => s.isBot)).toHaveLength(2);

    // --- 비공개 패 필터링 (GRAND_CALL: 각자 8장만) ---
    const stateA = await clientA.waitFor('state');
    const stateB = await clientB.waitFor('state');
    expect(stateA.view.you).toBe(0);
    expect(stateB.view.you).toBe(1);
    const room = server.rooms.getRoom(startedA.roomId)!;
    const authoritative = room.state!;
    expect(authoritative.hands[0]).toHaveLength(8);
    for (const [view, seat] of [
      [stateA.view, 0],
      [stateB.view, 1],
    ] as const) {
      const json = JSON.stringify(view);
      expect(json).not.toContain('"hands"');
      expect(json).not.toContain('"deckRemaining"');
      expect(view.hand.map((c) => c.id).sort()).toEqual(
        authoritative.hands[seat].map((c) => c.id).sort(),
      );
      for (const other of SEATS) {
        if (other === seat) continue;
        expect(jsonContainsAny(json, authoritative.hands[other].map((c) => c.id))).toBe(false);
      }
      expect(jsonContainsAny(json, authoritative.deckRemaining.map((c) => c.id))).toBe(false);
    }

    // --- 두 사람 모두 PlayerView만 보고 자동으로 액션을 보내 매치를 완주 ---
    const stopA = autoPlay(clientA);
    const stopB = autoPlay(clientB);
    const finalizedA = await clientA.waitFor('matchFinalized', undefined, 30_000);
    const finalizedB = await clientB.waitFor('matchFinalized', undefined, 30_000);
    stopA();
    stopB();

    expect(finalizedA.matchId).toBe(finalizedB.matchId);
    expect(finalizedA.mode).toBe('custom');
    expect(finalizedA.ranked).toBe(false);
    expect(finalizedA.mmr.every((m) => m.delta === null)).toBe(true);
    expect(Math.max(finalizedA.scores[0], finalizedA.scores[1])).toBeGreaterThanOrEqual(200);
    expect(finalizedA.winnerTeam === 0 || finalizedA.winnerTeam === 1 || finalizedA.winnerTeam === null).toBe(true);

    // 저장소 기록 + 정산 멱등성
    const saved = server.store.getMatch(finalizedA.matchId)!;
    expect(saved.status).toBe('completed');
    expect(saved.finalizedAt).not.toBeNull();
    expect(saved.mode).toBe('custom');
    expect(saved.isBotMatch).toBe(true);
    const outcome = server.store.getFinalizeOutcome(finalizedA.matchId)!;
    expect(outcome.settlement.events).toHaveLength(0);
    const replay = server.store.finalizeMatch(outcome.settlement);
    expect(replay.alreadyFinalized).toBe(true);
    expect(server.store.getRating(gA.userId).gamesPlayed).toBe(0);

    // 방 정보가 종료 상태로 갱신될 수 있다
    const endInfo = await clientA.waitFor('roomInfo', (m) => m.ended, 2000).catch(() => null);
    if (endInfo) expect(endInfo.ended).toBe(true);
  }, 45_000);
});

describe('실서버 통합 — 랭크 랜덤 매칭·봇 충원·재접속·Elo', () => {
  it('랭크 큐 → 봇 충원 매칭 → 연결 끊김/재접속 → 매치 완주 → Elo 반영·멱등', async () => {
    const gC = await guest('랭커1');
    const gD = await guest('랭커2');
    const clientC = await connectClient(gC.token);
    let clientD = await connectClient(gD.token);
    await clientC.waitFor('welcome');
    await clientD.waitFor('welcome');

    // 두 사람 모두 랭크전 큐에 참가 (봇 충원 옵트인)
    clientC.send({ type: 'enqueue', mode: 'ranked', allowBotFill: true, requestId: 'q-c' });
    clientD.send({ type: 'enqueue', mode: 'ranked', allowBotFill: true, requestId: 'q-d' });
    const queuedC = await clientC.waitFor('queued');
    expect(queuedC.mode).toBe('ranked');
    await clientD.waitFor('queued');

    // 40ms 후 틱에서 사람 2명 + 봇 2명으로 매칭
    const matchedC = await clientC.waitFor('matched', undefined, 5000);
    const matchedD = await clientD.waitFor('matched', undefined, 5000);
    expect(matchedC.roomId).toBe(matchedD.roomId);
    expect(matchedC.mode).toBe('ranked');
    expect(new Set([matchedC.seat, matchedD.seat])).toEqual(new Set<Seat>([0, 1]));

    await clientC.waitFor('matchStarted');
    await clientD.waitFor('matchStarted');
    const firstStateC = await clientC.waitFor('state');
    await clientD.waitFor('state');

    // 진행 중 실서버 방 확인: 사람 2 + 봇 2
    const room = server.rooms.getRoom(matchedC.roomId)!;
    expect(room.seats.filter((p) => p?.isBot)).toHaveLength(2);
    expect(room.state?.phase).toBe('GRAND_CALL');

    // --- 재접속 시나리오: D 연결 끊김 → 유예 후 봇 대리 → 재접속 → 제어권 반환 ---
    const dSeat = matchedD.seat;
    clientD.close();
    const stoppedConn = await clientC.waitFor(
      'connection',
      (m) => m.seats[dSeat]?.connected === false && m.seats[dSeat]?.botControlled === true,
      5000,
    );
    expect(stoppedConn.seats[dSeat]!.botControlled).toBe(true);

    clientD = await connectClient(gD.token);
    await clientD.waitFor('welcome');
    // 자동 재접속: roomInfo + 진행 중 state가 새 연결로 온다
    const rejoinInfo = await clientD.waitFor('roomInfo', (m) => m.roomId === matchedC.roomId, 5000);
    expect(rejoinInfo.started).toBe(true);
    const resumedState = await clientD.waitFor('state', undefined, 5000);
    expect(resumedState.view.you).toBe(dSeat);
    const restoredConn = await clientC.waitFor(
      'connection',
      (m) => m.seats[dSeat]?.connected === true && m.seats[dSeat]?.botControlled === false,
      5000,
    );
    expect(restoredConn.seats[dSeat]!.botControlled).toBe(false);

    // --- 두 사람 모두 PlayerView만 보고 자동 응답 → 매치 완주 ---
    const stopC = autoPlay(clientC);
    const stopD = autoPlay(clientD);
    const finalizedC = await clientC.waitFor('matchFinalized', undefined, 40_000);
    const finalizedD = await clientD.waitFor('matchFinalized', undefined, 40_000);
    stopC();
    stopD();

    expect(finalizedC.matchId).toBe(finalizedD.matchId);
    expect(finalizedC.ranked).toBe(true);
    expect(finalizedC.mode).toBe('ranked');
    const mmr = new Map(finalizedC.mmr.map((m) => [m.seat, m]));
    // 봇 좌석은 레이팅 없음
    for (const botSeat of [2, 3] as Seat[]) expect(mmr.get(botSeat)!.delta).toBeNull();
    // 사람 좌석: 배치 K=64, 동일 레이팅, 봇 포함 계수 ×0.5 → ±16, 서로 반대 부호
    const humanSeats = [matchedC.seat, matchedD.seat] as [Seat, Seat];
    const d0 = mmr.get(humanSeats[0])!.delta!;
    const d1 = mmr.get(humanSeats[1])!.delta!;
    expect(Math.abs(d0)).toBe(16);
    expect(Math.abs(d1)).toBe(16);
    expect(Math.sign(d0)).toBe(-Math.sign(d1));
    expect(mmr.get(humanSeats[0])!.after).toBe(1200 + d0);

    // 저장소: 레이팅·전적·이력·매치 기록
    const ratingC = server.store.getRating(gC.userId);
    const ratingD = server.store.getRating(gD.userId);
    expect(ratingC.mmr).toBe(1200 + (mmr.get(matchedC.seat)!.delta ?? 0));
    expect(ratingD.mmr).toBe(1200 + (mmr.get(matchedD.seat)!.delta ?? 0));
    expect(ratingC.gamesPlayed).toBe(1);
    expect(ratingD.gamesPlayed).toBe(1);
    expect(server.store.getRatingEvents(gC.userId)).toHaveLength(1);
    expect(server.store.getRatingEvents(gD.userId)).toHaveLength(1);
    const saved = server.store.getMatch(finalizedC.matchId)!;
    expect(saved.status).toBe('completed');
    expect(saved.isBotMatch).toBe(true);
    expect(saved.players.filter((p) => p.abandoned)).toHaveLength(0);

    // 멱등: 같은 매치를 다시 정산해도 레이팅·이력이 변하지 않는다
    const outcome = server.store.getFinalizeOutcome(finalizedC.matchId)!;
    expect(outcome.settlement.players.filter((p) => p.mmrDelta !== null)).toHaveLength(2);
    const mmrBefore = server.store.getRating(gC.userId).mmr;
    const eventsBefore = server.store.getRatingEvents(gC.userId).length;
    const again = server.store.finalizeMatch(outcome.settlement);
    expect(again.alreadyFinalized).toBe(true);
    expect(server.store.getRating(gC.userId).mmr).toBe(mmrBefore);
    expect(server.store.getRatingEvents(gC.userId)).toHaveLength(eventsBefore);

    // 헬스: 큐는 비어 있고 매치 수가 증가했다
    const health = (await (await fetch(`${httpUrl}/health`)).json()) as {
      queue: { casual: number; ranked: number };
      store: { matches: number };
    };
    expect(health.queue).toEqual({ casual: 0, ranked: 0 });
    expect(health.store.matches).toBeGreaterThanOrEqual(1);

    void firstStateC;
    void sleep;
  }, 60_000);
});
