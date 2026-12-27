import { describe, expect, it } from 'vitest';
import {
  type GameState,
  SEATS,
  type Seat,
  chooseBotAction,
  createSeededRng,
  getCardById,
} from '@trickfour/game-engine';
import { TableRoom, type TableRoomDeps } from '../src/rooms/TableRoom';
import { InMemoryMatchStore } from '../src/persistence/inMemoryStore';
import { PROTOCOL_VERSION } from '../src/protocol';
import type { ClientAction, ClientMessage, GameMode, ServerMessage } from '../src/protocol';
import type { SessionUser } from '../src/auth/types';
import type { ServerConfig } from '../src/config';
import { FakeSender, jsonContainsAny, sleep, testConfig } from './helpers';

const userA: SessionUser = { userId: 'user-a', nickname: '길현', isGuest: false, provider: 'local' };
const userB: SessionUser = { userId: 'user-b', nickname: '친구', isGuest: false, provider: 'local' };
const userC: SessionUser = { userId: 'user-c', nickname: '손님', isGuest: true, provider: 'local' };
const userD: SessionUser = { userId: 'user-d', nickname: '동료', isGuest: true, provider: 'local' };

interface TestRoomHandle {
  room: TableRoom;
  sender: FakeSender;
  store: InMemoryMatchStore;
  errors: { code: string; error: unknown }[];
  closed: boolean[];
}

let roomSeq = 0;

function createTestRoom(
  options: {
    mode?: GameMode;
    config?: Partial<ServerConfig>;
    rngSeed?: number;
    policy?: TableRoomDeps['policy'];
  } = {},
): TestRoomHandle {
  const sender = new FakeSender();
  const store = new InMemoryMatchStore();
  const errors: { code: string; error: unknown }[] = [];
  const closed: boolean[] = [];
  const config = testConfig(options.config);
  const mode = options.mode ?? 'custom';
  roomSeq += 1;
  const rng = createSeededRng(options.rngSeed ?? 20261227);
  let matchSeq = 0;
  const room = new TableRoom({
    id: `room-${roomSeq}`,
    mode,
    inviteCode: mode === 'custom' ? `CODE${roomSeq}` : null,
    config,
    store,
    rng,
    clock: () => Date.now(),
    send: sender.send,
    newId: () => `match-${roomSeq}-${(matchSeq += 1)}`,
    onRoomClosed: () => {
      closed.push(true);
    },
    onError: (code, error) => {
      errors.push({ code, error });
    },
    policy: options.policy,
  });
  return { room, sender, store, errors, closed };
}

/** 사람 좌석들을 봇 의사결정으로 대신 조작하며 조건이 될 때까지 진행 */
async function driveUntil(
  room: TableRoom,
  connBySeat: Partial<Record<Seat, string>>,
  stop: () => boolean,
  timeoutMs = 15_000,
): Promise<void> {
  const start = Date.now();
  let seq = 0;
  while (!stop()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(
        `driveUntil timeout (phase=${room.state?.phase ?? 'none'}, version=${room.stateVersion}, roomPhase=${room.phase})`,
      );
    }
    if (room.phase === 'active' && room.state) {
      for (const seat of SEATS) {
        const connId = connBySeat[seat];
        if (!connId) continue;
        const player = room.seats[seat];
        if (!player || player.connectionId !== connId || player.botControlled || player.abandoned) continue;
        const action = chooseBotAction(room.state, seat, { beginNextRound: false });
        if (!action) continue;
        seq += 1;
        room.handleAction(connId, `auto-${seq}-${Math.random().toString(36).slice(2)}`, room.stateVersion, action);
        if (room.phase !== 'active') break;
      }
    }
    await sleep(2);
  }
}

describe('TableRoom — 친선 방 로비', () => {
  it('생성·참가·봇 충원·준비·시작이 동작하고 초대 코드/좌석 정보가 전파된다', () => {
    const { room, sender } = createTestRoom();
    expect(room.inviteCode).toMatch(/^CODE\d+$/);
    const a = room.addHuman(userA, 'conn-a');
    expect(a).toEqual({ ok: true, seat: 0 });
    expect(room.hostSeat).toBe(0);
    const b = room.addHuman(userB, 'conn-b');
    expect(b).toEqual({ ok: true, seat: 1 });
    expect(room.addHuman(userC, 'conn-c')).toEqual({ ok: true, seat: 2 });
    expect(room.addHuman(userD, 'conn-d')).toEqual({ ok: true, seat: 3 });
    expect(room.addHuman({ userId: 'user-e', nickname: '초대손님' }, 'conn-e')).toMatchObject({ ok: false, code: 'ROOM_FULL' });

    // 봇이 있던 자리를 비우고 다시 채운다
    room.leave('conn-d');
    const bot = room.addBot();
    expect(bot).toEqual({ ok: true, seat: 3 });
    expect(room.seats[3]!.isBot).toBe(true);
    expect(room.seats[3]!.nickname).toContain('봇');

    // 준비 전 시작 실패
    expect(room.startMatch({ startedBy: 0 })).toMatchObject({ ok: false, code: 'NOT_ALL_READY' });
    // 방장이 아니면 시작 실패
    room.setReady(1, true);
    room.setReady(2, true);
    expect(room.startMatch({ startedBy: 1 })).toMatchObject({ ok: false, code: 'NOT_HOST' });
    room.setReady(0, true);
    const started = room.startMatch({ startedBy: 0 });
    expect(started.ok).toBe(true);
    expect(room.phase).toBe('active');
    expect(room.state?.phase).toBe('GRAND_CALL');
    expect(room.state?.hands[0]).toHaveLength(8);
    expect(room.stateVersion).toBe(1);

    // 모든 연결에 matchStarted/roomInfo/state가 전달된다
    for (const conn of ['conn-a', 'conn-b', 'conn-c']) {
      expect(sender.last(conn, 'matchStarted')?.matchId).toBe(room.matchId);
      expect(sender.lastState(conn)?.view.phase).toBe('GRAND_CALL');
      expect(sender.last(conn, 'roomInfo')?.started).toBe(true);
    }
    const info = sender.last('conn-a', 'roomInfo')!;
    expect(info.seats[3]).toMatchObject({ seat: 3, isBot: true });
    expect(info.seats.filter(Boolean)).toHaveLength(4);
  });

  it('방장이 나가면 다음 사람에게 방장이 넘어가고, 사람이 없으면 방이 닫힌다', () => {
    const { room, closed } = createTestRoom();
    room.addHuman(userA, 'conn-a');
    room.addHuman(userB, 'conn-b');
    room.leave('conn-a');
    expect(room.hostSeat).toBe(1);
    expect(room.seats[1]!.isHost).toBe(true);
    room.leave('conn-b');
    expect(closed).toHaveLength(1);
  });
});

describe('TableRoom — 권위 상태·비공개 패 필터링·액션 검증', () => {
  function startedRoom(config: Partial<ServerConfig> = {}) {
    const handle = createTestRoom({ config: { ...config } });
    const { room } = handle;
    room.addHuman(userA, 'conn-a');
    room.addHuman(userB, 'conn-b');
    room.addBot();
    room.addBot();
    room.setReady(0, true);
    room.setReady(1, true);
    expect(room.startMatch({ startedBy: 0 }).ok).toBe(true);
    return handle;
  }

  it('GRAND_CALL·EXCHANGE 상태에서 각 좌석은 자기 패만 받는다 (타인 패·덱·교환 선택 비노출)', async () => {
    const { room, sender } = startedRoom();
    const state = room.state as GameState;

    for (const [connId, seat] of [['conn-a', 0], ['conn-b', 1]] as [string, Seat][]) {
      const msg = sender.lastState(connId)!;
      expect(msg.view.you).toBe(seat);
      expect(msg.view.hand.map((c) => c.id).sort()).toEqual(state.hands[seat].map((c) => c.id).sort());
      const serialized = JSON.stringify(msg.view);
      for (const other of SEATS) {
        if (other === seat) continue;
        const otherIds = state.hands[other].map((c) => c.id);
        expect(jsonContainsAny(serialized, otherIds), `seat ${seat} view leaked seat ${other}`).toBe(false);
      }
      // 남은 덱(24장)의 카드 ID도 뷰에 없다
      const deckIds = state.deckRemaining.map((c) => c.id);
      expect(jsonContainsAny(serialized, deckIds)).toBe(false);
      // 전체 상태 키가 섞여 있지 않다
      expect(serialized).not.toContain('"hands"');
      expect(serialized).not.toContain('"deckRemaining"');
      expect(serialized).not.toContain('"exchangePicks"');
      expect(msg.view.deckRemainingCount).toBe(24);
    }

    // 그랜드 콜을 모두 마치면(봇 2 + 사람 2) EXCHANGE: 14장 손패, 교환 선택은 본인 것만
    expect(room.handleAction('conn-a', 'a-grand', room.stateVersion, { type: 'decideGrandCall', call: false }).ok).toBe(true);
    expect(room.handleAction('conn-b', 'b-grand', room.stateVersion, { type: 'decideGrandCall', call: false }).ok).toBe(true);
    // 봇 2명은 타이머로 결정하므로 EXCHANGE가 될 때까지 기다린다
    const waitStart = Date.now();
    while (room.state?.phase !== 'EXCHANGE' && Date.now() - waitStart < 1000) await sleep(5);
    expect(room.state?.phase).toBe('EXCHANGE');
    const exchangeState = room.state as GameState;
    // 좌석 0의 교환 선택 제출
    const pickIds = exchangeState.hands[0].slice(0, 3).map((c) => c.id);
    const res = room.handleAction('conn-a', 'a-ex', room.stateVersion, {
      type: 'submitExchange',
      pick: { toNext: pickIds[0]!, toPartner: pickIds[1]!, toPrevious: pickIds[2]! },
    });
    expect(res.ok).toBe(true);
    const bView = sender.lastState('conn-b')!.view;
    const serializedB = JSON.stringify(bView);
    // 좌석 1(conn-b)에게 좌석 0의 교환 선택 카드 3장이 노출되지 않는다
    const bHandIds = new Set((room.state as GameState).hands[1].map((c) => c.id));
    const hiddenFromB = pickIds.filter((id) => !bHandIds.has(id));
    expect(hiddenFromB.length).toBe(3);
    expect(jsonContainsAny(serializedB, hiddenFromB)).toBe(false);
    expect(bView.exchangeSubmitted[0]).toBe(true);
    expect(bView.exchangeSubmitted[1]).toBe(false);
    expect(bView.yourExchangePick).toBeNull();
    expect(sender.lastState('conn-a')!.view.yourExchangePick).not.toBeNull();
    // EXCHANGE에서도 타인 손패·교환 선택 비공개
    for (const [connId, seat] of [['conn-a', 0], ['conn-b', 1]] as [string, Seat][]) {
      const viewJson = JSON.stringify(sender.lastState(connId)!.view);
      for (const other of SEATS) {
        if (other === seat) continue;
        expect(jsonContainsAny(viewJson, (room.state as GameState).hands[other].map((c) => c.id))).toBe(false);
      }
    }
    room.destroy();
  });

  it('액션 검증: 버전 불일치·중복 actionId·잘못된 조합·권한/좌석 오류는 거부되고 상태가 변하지 않는다', () => {
    const { room, sender } = startedRoom();
    const version0 = room.stateVersion;
    const state0 = JSON.stringify(room.state);

    // 잘못된 연결
    expect(room.handleAction('unknown-conn', 'x1', version0, { type: 'decideGrandCall', call: false })).toMatchObject({
      ok: false,
      code: 'NOT_IN_ROOM',
    });
    // 버전 불일치
    expect(room.handleAction('conn-a', 'x2', version0 + 5, { type: 'decideGrandCall', call: false })).toMatchObject({
      ok: false,
      code: 'STALE_STATE',
    });
    // 형식 오류
    expect(room.handleAction('conn-a', 'x3', version0, null)).toMatchObject({ ok: false, code: 'INVALID_ACTION' });
    expect(room.handleAction('conn-a', 'x4', version0, { type: 'explode' })).toMatchObject({ ok: false, code: 'INVALID_ACTION' });
    expect(room.handleAction('conn-a', 'x5', version0, { type: 'decideGrandCall', call: 'yes' })).toMatchObject({
      ok: false,
      code: 'INVALID_ACTION',
    });
    // 단계 오류 (GRAND_CALL에서 playCards)
    expect(
      room.handleAction('conn-a', 'x6', version0, { type: 'playCards', cardIds: ['SUN-2'] }),
    ).toMatchObject({ ok: false, code: 'INVALID_PHASE' });
    // actionId 누락
    expect(room.handleAction('conn-a', '', version0, { type: 'decideGrandCall', call: false })).toMatchObject({
      ok: false,
      code: 'INVALID_ACTION_ID',
    });
    expect(JSON.stringify(room.state)).toBe(state0);
    expect(room.stateVersion).toBe(version0);

    // 정상 액션 후 같은 actionId 재전송 → DUPLICATE_ACTION
    const ok = room.handleAction('conn-a', 'dup-1', version0, { type: 'decideGrandCall', call: false });
    expect(ok.ok).toBe(true);
    expect(room.stateVersion).toBe(version0 + 1);
    const dup = room.handleAction('conn-a', 'dup-1', room.stateVersion, { type: 'decideGrandCall', call: false });
    expect(dup).toMatchObject({ ok: false, code: 'DUPLICATE_ACTION' });
    // 이미 결정한 좌석의 다른 actionId → ALREADY_DECIDED (엔진 규칙)
    expect(room.handleAction('conn-a', 'dup-2', room.stateVersion, { type: 'decideGrandCall', call: true })).toMatchObject({
      ok: false,
      code: 'ALREADY_DECIDED',
    });

    // 응답 메시지: state 메시지의 stateVersion이 도착 순서대로 증가한다
    const versions = sender
      .all('conn-a')
      .filter((m): m is Extract<ServerMessage, { type: 'state' }> => m.type === 'state')
      .map((m) => m.stateVersion);
    for (let i = 1; i < versions.length; i += 1) expect(versions[i]!).toBeGreaterThanOrEqual(versions[i - 1]!);
    expect(versions.at(-1)).toBe(room.stateVersion);
  });

  it('무작위 액션 퍼징: 임의 cardIds/type/좌석에도 예외 없이 거부·불변 유지', () => {
    const { room, errors } = startedRoom();
    const deckIds = ['SUN-2', 'MOON-14', 'PHOENIX', 'DRAGON', 'MAHJONG', 'DOG', 'CLOUD-5'];
    const types = [
      'decideGrandCall',
      'submitExchange',
      'decideSmallCall',
      'playCards',
      'pass',
      'chooseDragonGift',
      'beginNextRound',
      'unknownType',
    ];
    let seed = 123456;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!;
    for (let i = 0; i < 120; i += 1) {
      const before = JSON.stringify(room.state);
      const beforeVersion = room.stateVersion;
      const connId = pick(['conn-a', 'conn-b', 'ghost']);
      const action = {
        type: pick(types),
        call: rand() < 0.5,
        cardIds: [pick(deckIds), pick(deckIds)],
        wish: Math.floor(rand() * 20) - 2,
        targetSeat: Math.floor(rand() * 6) - 1,
        pick: { toNext: pick(deckIds), toPartner: pick(deckIds), toPrevious: pick(deckIds) },
      };
      let result: { ok: boolean; code?: string };
      if (rand() < 0.1) {
        result = room.handleAction(connId, `fuzz-bad-${i}`, beforeVersion, { type: pick(types), cardIds: 'nope' } as never);
      } else {
        result = room.handleAction(connId, `fuzz-${i}`, rand() < 0.8 ? beforeVersion : beforeVersion + 1, action as never);
      }
      if (!result.ok) {
        expect(typeof result.code).toBe('string');
        expect(JSON.stringify(room.state)).toBe(before);
        expect(room.stateVersion).toBe(beforeVersion);
      } else {
        expect(room.stateVersion).toBe(beforeVersion + 1);
      }
      if (room.phase !== 'active') break; // 우연히 매치가 끝난 경우
    }
    expect(errors.filter((e) => e.code === 'action_failed')).toHaveLength(0);
  });
});

describe('TableRoom — 매치 진행·정산', () => {
  it('사람 1 + 봇 3 매치가 끝까지 진행되고 커스텀 방은 Elo 없이 정산된다', async () => {
    const { room, sender, store } = createTestRoom({ config: { targetScore: 100 }, rngSeed: 4242 });
    room.addHuman(userA, 'conn-a');
    room.addBot();
    room.addBot();
    room.addBot();
    room.setReady(0, true);
    expect(room.startMatch({ startedBy: 0 }).ok).toBe(true);

    await driveUntil(room, { 0: 'conn-a' }, () => room.phase === 'ended');
    expect(room.state?.phase).toBe('MATCH_END');
    expect(room.state?.matchWinner === 0 || room.state?.matchWinner === 1 || room.state?.matchWinner === null).toBe(true);
    const finalized = sender.last('conn-a', 'matchFinalized');
    expect(finalized).toBeDefined();
    expect(finalized!.ranked).toBe(false);
    expect(finalized!.mmr.every((m) => m.delta === null)).toBe(true);
    expect(finalized!.scores[0] >= 100 || finalized!.scores[1] >= 100).toBe(true);

    const saved = store.getMatch(finalized!.matchId)!;
    expect(saved.status).toBe('completed');
    expect(saved.finalizedAt).not.toBeNull();
    expect(saved.players.find((p) => p.seat === 0)).toMatchObject({ isBot: false, abandoned: false, mmrDelta: null });
    // 커스텀 방에서는 레이팅이 변하지 않는다
    expect(store.getRating('user-a').gamesPlayed).toBe(0);
    expect(room.actionLog.length).toBeGreaterThan(10);
    expect(room.actionLog.at(-1)!.stateVersion).toBe(room.stateVersion);
  }, 30_000);

  it('ROUND_END 후 자동으로 다음 라운드가 시작된다 (딜러 회전, 점수 유지)', async () => {
    const { room } = createTestRoom({ config: { targetScore: 1000, roundEndDelayMs: 15 }, rngSeed: 555 });
    room.addHuman(userA, 'conn-a');
    room.addBot();
    room.addBot();
    room.addBot();
    room.setReady(0, true);
    room.startMatch({ startedBy: 0 });
    await driveUntil(room, { 0: 'conn-a' }, () => (room.state?.roundNumber ?? 1) >= 2 || room.phase !== 'active');
    expect(room.phase).toBe('active');
    expect(room.state?.roundNumber).toBe(2);
    expect(room.state?.phase).toBe('GRAND_CALL');
    expect(room.state?.dealerSeat).toBe(1);
    room.destroy();
  }, 30_000);

  it('랭크 방 정상 완주: 사람 Elo 변동·저장·멱등 정산', async () => {
    const { room, sender, store } = createTestRoom({ mode: 'ranked', config: { targetScore: 100 }, rngSeed: 9090 });
    room.addHuman(userA, 'conn-a');
    room.addHuman(userB, 'conn-b');
    room.addBot();
    room.addBot();
    expect(room.startMatch().ok).toBe(true);
    await driveUntil(room, { 0: 'conn-a', 1: 'conn-b' }, () => room.phase === 'ended');

    const finalized = sender.last('conn-a', 'matchFinalized')!;
    expect(finalized).toBeDefined();
    expect(finalized.ranked).toBe(true);
    const mmr = new Map(finalized.mmr.map((m) => [m.seat, m]));
    // 봇 좌석은 변동 없음
    expect(mmr.get(2)!.delta).toBeNull();
    expect(mmr.get(3)!.delta).toBeNull();
    // 사람 2명은 서로 반대 부호, 배치 K=64 × 봇 계수 0.5 = ±16
    const d0 = mmr.get(0)!.delta!;
    const d1 = mmr.get(1)!.delta!;
    expect(Math.sign(d0)).toBe(-Math.sign(d1));
    expect(Math.abs(d0)).toBe(16);
    expect(Math.abs(d1)).toBe(16);
    expect(mmr.get(0)!.after).toBe(1200 + d0);
    expect(mmr.get(1)!.after).toBe(1200 + d1);

    // 저장소 반영
    const ratingA = store.getRating('user-a');
    expect(ratingA.mmr).toBe(1200 + d0);
    expect(ratingA.gamesPlayed).toBe(1);
    expect(store.getRatingEvents('user-a')).toHaveLength(1);
    expect(store.getRatingEvents('user-b')).toHaveLength(1);

    // 멱등: 같은 정산을 다시 넣어도 변동 없음
    const outcome = store.getFinalizeOutcome(finalized.matchId)!;
    const again = store.finalizeMatch(outcome.settlement);
    expect(again.alreadyFinalized).toBe(true);
    expect(store.getRating('user-a').mmr).toBe(1200 + d0);
    expect(store.getRating('user-a').gamesPlayed).toBe(1);
    expect(store.getRatingEvents('user-a')).toHaveLength(1);
  }, 30_000);

  it('명시적 탈주: 봇 대리로 완주하고 탈주 페널티·Elo가 정산에 반영된다', async () => {
    const { room, sender, store } = createTestRoom({ mode: 'ranked', config: { targetScore: 100 }, rngSeed: 31337 });
    room.addHuman(userA, 'conn-a');
    room.addHuman(userB, 'conn-b');
    room.addBot();
    room.addBot();
    expect(room.startMatch().ok).toBe(true);
    // seat 0 탈주
    room.leave('conn-a');
    expect(room.seats[0]!.abandoned).toBe(true);
    expect(room.seats[0]!.botControlled).toBe(true);

    await driveUntil(room, { 1: 'conn-b' }, () => room.phase === 'ended');
    const finalized = sender.last('conn-b', 'matchFinalized')!;
    const mmr = new Map(finalized.mmr.map((m) => [m.seat, m]));
    expect(mmr.get(0)!.abandoned).toBe(true);
    expect(mmr.get(0)!.delta!).toBeLessThanOrEqual(-10);
    expect(mmr.get(0)!.after!).toBeLessThan(1200);
    // 탈주자는 재접속 불가
    expect(room.reconnect(userA, 'conn-a2')).toMatchObject({ ok: false, code: 'ABANDONED' });
    // 저장소 기록
    const saved = store.getMatch(finalized.matchId)!;
    expect(saved.players.find((p) => p.seat === 0)).toMatchObject({ abandoned: true });
    expect(saved.players.find((p) => p.seat === 0)!.mmrDelta).toBe(mmr.get(0)!.delta);
    expect(store.getRating('user-a').mmr).toBe(mmr.get(0)!.after);
    expect(store.getRating('user-a').wins).toBe(0);
  }, 30_000);
});

describe('TableRoom — 재접속·봇 대리·타임아웃', () => {
  it('연결 끊김 → 유예 후 AI 봇 대리 → 재접속 시 제어권 반환', async () => {
    const { room, sender } = createTestRoom({
      config: {
        targetScore: 1000,
        disconnectGraceMs: 40,
        botMoveDelayMs: 10,
        callTimeMs: 2000,
        turnTimeLeadMs: 2000,
        turnTimeFollowMs: 2000,
      },
      rngSeed: 777,
    });
    room.addHuman(userA, 'conn-a');
    room.addHuman(userB, 'conn-b');
    room.addBot();
    room.addBot();
    room.setReady(0, true);
    room.setReady(1, true);
    room.startMatch({ startedBy: 0 });
    await driveUntil(room, { 0: 'conn-a', 1: 'conn-b' }, () => room.state?.phase === 'PLAY');
    expect(room.state?.phase).toBe('PLAY');

    // 좌석 0 연결 끊김
    room.onDisconnect('conn-a');
    expect(room.seats[0]!.connected).toBe(false);
    // 유예 중: 아직 봇 대리 아님
    let connMsg = sender.last('conn-b', 'connection')!;
    expect(connMsg.seats[0]).toMatchObject({ seat: 0, connected: false, botControlled: false });

    // 유예(40ms) 경과 → 봇 대리 전환
    await sleep(90);
    connMsg = sender.last('conn-b', 'connection')!;
    expect(connMsg.seats[0]).toMatchObject({ seat: 0, connected: false, botControlled: true });
    expect(room.seats[0]!.botControlled).toBe(true);

    // 봇이 대리해서 게임이 계속 진행된다
    const versionBefore = room.stateVersion;
    const start = Date.now();
    while (room.stateVersion === versionBefore && Date.now() - start < 3000) await sleep(5);
    expect(room.stateVersion).toBeGreaterThan(versionBefore);

    // 봇 대리 중에는 원래 연결로 액션이 거부된다
    if (room.state && room.state.phase === 'PLAY' && room.state.turnSeat === 0) {
      const rejected = room.handleAction('conn-a2', 'while-bot', room.stateVersion, { type: 'pass' });
      expect(rejected).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });
    }

    // 재접속: 새 연결로 좌석 0 복귀 → 제어권 반환
    await sleep(15); // 봇 타이머가 대리 액션을 하나 끝낼 여유
    const res = room.reconnect(userA, 'conn-a2');
    expect(res).toEqual({ ok: true, seat: 0 });
    expect(room.seats[0]!.connected).toBe(true);
    expect(room.seats[0]!.botControlled).toBe(false);
    expect(sender.last('conn-a2', 'roomInfo')?.roomId).toBe(room.id);
    const stateMsg = sender.lastState('conn-a2');
    expect(stateMsg).toBeDefined();
    expect(stateMsg!.view.you).toBe(0);
    expect(sender.last('conn-b', 'connection')!.seats[0]).toMatchObject({ connected: true, botControlled: false });

    // 복귀 후 좌석 0의 차례가 오면 새 연결로 액션이 수락된다
    let accepted = false;
    const deadline = Date.now() + 4000;
    while (!accepted && Date.now() < deadline) {
      if (room.phase === 'active' && room.state) {
        const action = chooseBotAction(room.state, 0, { beginNextRound: false });
        if (action) {
          const result = room.handleAction('conn-a2', `after-reconnect-${Date.now()}`, room.stateVersion, action as ClientAction);
          if (result.ok) accepted = true;
        }
      }
      if (!accepted) await sleep(4);
    }
    expect(accepted).toBe(true);
    room.destroy();
  }, 30_000);

  it('턴 타임아웃이 누적(botTakeoverAfterTimeouts=2)되면 AI 봇 대리로 전환된다', async () => {
    const { room, sender } = createTestRoom({
      config: {
        targetScore: 1000,
        callTimeMs: 25,
        turnTimeLeadMs: 25,
        turnTimeFollowMs: 25,
        dragonGiftTimeMs: 25,
        botMoveDelayMs: 1,
        botTakeoverAfterTimeouts: 2,
      },
      rngSeed: 2024,
    });
    room.addHuman(userA, 'conn-a');
    room.addHuman(userB, 'conn-b');
    room.addBot();
    room.addBot();
    room.setReady(0, true);
    room.setReady(1, true);
    room.startMatch({ startedBy: 0 });
    // 두 사람 모두 응답하지 않는다 → 그랜드/교환/스몰 콜은 기본값으로 자동 진행
    await sleep(120);
    expect(room.state?.phase).toBe('PLAY');

    // 턴 타임아웃 누적으로 두 사람 모두 봇 대리 전환
    const start = Date.now();
    while (Date.now() - start < 4000 && !(room.seats[0]!.botControlled && room.seats[1]!.botControlled)) {
      await sleep(10);
    }
    expect(room.seats[0]!.botControlled).toBe(true);
    expect(room.seats[1]!.botControlled).toBe(true);
    expect(room.seats[0]!.timeouts).toBeGreaterThanOrEqual(2);
    expect(sender.last('conn-a', 'connection')!.seats[0]!.botControlled).toBe(true);
    // 봇 대리로 게임이 계속 진행된다
    const version = room.stateVersion;
    await sleep(60);
    expect(room.stateVersion).toBeGreaterThan(version);
    room.destroy();
  }, 30_000);
});

// 프로토콜/세션 타입이 실제로 쓰이는지 컴파일 타임에 확인
void PROTOCOL_VERSION;
void getCardById;
void ({} as ClientMessage);
