import { describe, expect, it } from 'vitest';

import { createMatch, getPlayerView, type PlayerView } from '@trickfour/game-engine';

import type { ServerMessage } from '../src/net/protocol';
import {
  applyLocalNotice,
  applyServerMessage,
  canHostStart,
  createInitialState,
  dismissNotice,
  offlineFinalizeFromView,
  resolveMySeat,
  type AppState,
  type RoomState,
} from '../src/state/appState';

const USER = { userId: 'guest_abc123', nickname: '길현', isGuest: true } as const;

function welcome(protocolVersion = '1.0.0'): ServerMessage {
  return { type: 'welcome', protocolVersion, rulesetVersion: 'trickfour-classic-v1', user: USER };
}

function sampleView(you: 0 | 1 | 2 | 3, seed = 1): PlayerView {
  return getPlayerView(createMatch({ seed, targetScore: 1000 }), you);
}

function seatInfo(seat: 0 | 1 | 2 | 3, nickname: string, overrides: Partial<{
  isBot: boolean;
  connected: boolean;
  ready: boolean;
  botControlled: boolean;
  abandoned: boolean;
  isHost: boolean;
}> = {}) {
  return {
    seat,
    nickname,
    isBot: false,
    connected: true,
    ready: false,
    botControlled: false,
    abandoned: false,
    isHost: false,
    ...overrides,
  };
}

describe('applyServerMessage — 로비/방', () => {
  it('초기 상태와 welcome 메시지', () => {
    const initial = createInitialState('http://localhost:2567');
    expect(initial.route).toBe('home');
    expect(initial.connection).toBe('idle');
    expect(initial.profile).toEqual({ mmr: 1200, gamesPlayed: 0, wins: 0, peakMmr: 1200 });

    const next = applyServerMessage(initial, welcome(), 1000);
    expect(next.connection).toBe('connected');
    expect(next.user).toEqual(USER);
    expect(next.notice).toBeNull();
  });

  it('프로토콜 버전이 다르면 오류 공지를 띄운다', () => {
    const next = applyServerMessage(createInitialState('http://x:2567'), welcome('0.9.0'));
    expect(next.notice?.kind).toBe('error');
    expect(next.notice?.text).toContain('0.9.0');
  });

  it('roomCreated → roomInfo: 초대 코드·좌석·내 좌석·시작 가능 판정', () => {
    let state = applyServerMessage(createInitialState('http://x:2567'), welcome());
    state = applyServerMessage(state, { type: 'roomCreated', roomId: 'r1', inviteCode: 'ABC234', seat: 1 });
    expect(state.route).toBe('room');
    expect(state.room?.inviteCode).toBe('ABC234');
    expect(state.room?.mySeat).toBe(1);

    state = applyServerMessage(state, {
      type: 'roomInfo',
      roomId: 'r1',
      inviteCode: 'ABC234',
      mode: 'custom',
      hostSeat: 0,
      started: false,
      ended: false,
      seats: [
        seatInfo(0, '방장', { isHost: true, ready: true }),
        seatInfo(1, '길현', { ready: false }),
        null,
        null,
      ],
    });
    expect(state.room?.seats.filter((seat) => seat !== null)).toHaveLength(2);
    expect(state.room?.mySeat).toBe(1);
    expect(canHostStart(state.room)).toBe(false);

    // 4좌석 + 사람 준비 완료 → 시작 가능
    state = applyServerMessage(state, {
      type: 'roomInfo',
      roomId: 'r1',
      inviteCode: 'ABC234',
      mode: 'custom',
      hostSeat: 0,
      started: false,
      ended: false,
      seats: [
        seatInfo(0, '방장', { isHost: true, ready: true }),
        seatInfo(1, '길현', { ready: true }),
        seatInfo(2, 'AI 달', { isBot: true }),
        seatInfo(3, 'AI 별', { isBot: true }),
      ],
    });
    expect(canHostStart(state.room)).toBe(true);
  });

  it('재접속 후 mySeat이 비어 있으면 닉네임으로 내 좌석을 추정한다', () => {
    const room: RoomState = {
      roomId: 'r2',
      inviteCode: null,
      mode: 'casual',
      hostSeat: null,
      started: true,
      ended: false,
      seats: [seatInfo(0, 'A'), seatInfo(1, '길현'), seatInfo(2, 'B'), seatInfo(3, 'AI')],
      mySeat: null,
    };
    expect(resolveMySeat(room, USER)).toBe(1);
    expect(resolveMySeat({ ...room, mySeat: 3 }, USER)).toBe(3);
    expect(resolveMySeat(null, USER)).toBeNull();
  });

  it('queued는 미리 설정한 allowBotFill·시작 시각을 유지하고 route를 matchmaking으로 바꾼다', () => {
    let state = applyServerMessage(createInitialState('http://x:2567'), welcome());
    state = {
      ...state,
      queue: { ticketId: '', mode: 'ranked', position: 0, startedAt: 500, allowBotFill: true },
    };
    state = applyServerMessage(
      state,
      { type: 'queued', ticketId: 't1', mode: 'ranked', position: 3 },
      900,
    );
    expect(state.route).toBe('matchmaking');
    expect(state.queue).toEqual({ ticketId: 't1', mode: 'ranked', position: 3, startedAt: 500, allowBotFill: true });

    state = applyServerMessage(state, { type: 'queueLeft' });
    expect(state.queue).toBeNull();
    expect(state.route).toBe('home');
  });

  it('matched는 대기열을 비우고 성공 공지를 띄운다', () => {
    let state = applyServerMessage(createInitialState('http://x:2567'), welcome());
    state = { ...state, route: 'matchmaking', queue: { ticketId: 't', mode: 'casual', position: 1, startedAt: 0, allowBotFill: true } };
    state = applyServerMessage(state, { type: 'matched', roomId: 'r9', mode: 'casual', seat: 0 });
    expect(state.queue).toBeNull();
    expect(state.notice?.kind).toBe('success');
  });

  it('roomInfo(started)는 테이블로, roomLeft는 홈으로 되돌린다', () => {
    let state = applyServerMessage(createInitialState('http://x:2567'), welcome());
    state = applyServerMessage(state, { type: 'roomCreated', roomId: 'r1', inviteCode: 'ABC234', seat: 0 });
    state = applyServerMessage(state, {
      type: 'roomInfo',
      roomId: 'r1',
      inviteCode: 'ABC234',
      mode: 'custom',
      hostSeat: 0,
      started: true,
      ended: false,
      seats: [seatInfo(0, '길현', { isHost: true, ready: true }), null, null, null],
    });
    expect(state.route).toBe('table');

    state = applyServerMessage(state, { type: 'roomLeft' });
    expect(state.route).toBe('home');
    expect(state.room).toBeNull();
    expect(state.match).toBeNull();
    expect(state.connections).toBeNull();
    expect(state.finalize).toBeNull();
  });
});

describe('applyServerMessage — 게임 상태·타이머·거부', () => {
  it('matchStarted → state: 뷰·버전·내 좌석을 반영한다', () => {
    let state = applyServerMessage(createInitialState('http://x:2567'), welcome());
    state = applyServerMessage(state, { type: 'roomCreated', roomId: 'r1', inviteCode: 'ABC234', seat: 2 });
    state = applyServerMessage(state, {
      type: 'roomInfo',
      roomId: 'r1',
      inviteCode: 'ABC234',
      mode: 'ranked',
      hostSeat: null,
      started: true,
      ended: false,
      seats: [
        seatInfo(0, 'A'),
        seatInfo(1, 'B'),
        seatInfo(2, '길현'),
        seatInfo(3, 'AI 구름', { isBot: true }),
      ],
    });
    state = applyServerMessage(state, {
      type: 'matchStarted',
      roomId: 'r1',
      matchId: 'm1',
      mode: 'ranked',
      stateVersion: 1,
      seats: [
        { seat: 0, nickname: 'A', isBot: false },
        { seat: 1, nickname: 'B', isBot: false },
        { seat: 2, nickname: '길현', isBot: false },
        { seat: 3, nickname: 'AI 구름', isBot: true },
      ],
    });
    expect(state.route).toBe('table');
    expect(state.playMode).toBe('network');
    expect(state.match?.matchId).toBe('m1');
    expect(state.match?.view).toBeNull();

    const view = sampleView(2);
    state = applyServerMessage(state, { type: 'state', stateVersion: 2, view });
    expect(state.match?.stateVersion).toBe(2);
    expect(state.match?.view).toBe(view);
    // roomInfo(시작됨)가 먼저 와도 table로 이동하고, state의 view.you로 내 좌석을 확정한다
    expect(state.room?.mySeat).toBe(2);
  });

  it('actionRejected는 거부 정보와 오류 공지를 남긴다', () => {
    const state = applyServerMessage(
      createInitialState('http://x:2567'),
      { type: 'actionRejected', actionId: 'a1', code: 'STALE_STATE', message: '상태가 낡았습니다.' },
      1234,
    );
    expect(state.rejection).toEqual({ actionId: 'a1', code: 'STALE_STATE', message: '상태가 낡았습니다.', at: 1234 });
    expect(state.notice?.kind).toBe('error');
  });

  it('turnTimer·bombWindow·connection 메시지를 저장한다', () => {
    let state = createInitialState('http://x:2567');
    state = applyServerMessage(
      state,
      { type: 'turnTimer', seat: 1, seats: [1], deadlineEpochMs: 5000, phase: 'PLAY', remainingMs: 25000 },
      2000,
    );
    expect(state.timer).toMatchObject({ seat: 1, deadlineEpochMs: 5000, remainingMs: 25000, receivedAt: 2000 });
    state = applyServerMessage(state, { type: 'bombWindow', openedBy: 2, deadlineEpochMs: 9000 });
    expect(state.bombWindow).toEqual({ openedBy: 2, deadlineEpochMs: 9000 });
    state = applyServerMessage(state, {
      type: 'connection',
      seats: [{ seat: 0, connected: false, botControlled: true, isBot: false }],
    });
    expect(state.connections).toEqual([{ seat: 0, connected: false, botControlled: true, isBot: false }]);
  });

  it('state가 새 페이즈로 넘어가면 이전 페이즈의 타이머/폭탄 배지를 정리한다', () => {
    let state = createInitialState('http://x:2567');
    const view = sampleView(0);
    state = applyServerMessage(state, {
      type: 'matchStarted',
      roomId: 'r1',
      matchId: 'm1',
      mode: 'custom',
      stateVersion: 1,
      seats: [{ seat: 0, nickname: '길현', isBot: false }],
    });
    state = applyServerMessage(state, { type: 'bombWindow', openedBy: 1, deadlineEpochMs: 9000 });
    state = applyServerMessage(state, {
      type: 'turnTimer',
      seat: 0,
      seats: [0],
      deadlineEpochMs: 9000,
      phase: 'GRAND_CALL',
      remainingMs: 20000,
    });
    // phase가 같은 GRAND_CALL이면 유지, 폭탄 배지는 currentPlay가 없으므로 정리
    state = applyServerMessage(state, { type: 'state', stateVersion: 2, view });
    expect(state.timer?.phase).toBe('GRAND_CALL');
    expect(state.bombWindow).toBeNull();

    // 다른 페이즈로 넘어가면 타이머 정리
    const exchangeView: PlayerView = { ...view, phase: 'EXCHANGE', status: 'EXCHANGE_PICK' };
    state = applyServerMessage(state, { type: 'state', stateVersion: 3, view: exchangeView });
    expect(state.timer).toBeNull();
  });
});

describe('applyServerMessage — matchFinalized와 MMR/전적', () => {
  function stateWithYouAt(seat: 0 | 1 | 2 | 3): AppState {
    let state = applyServerMessage(createInitialState('http://x:2567'), welcome());
    state = applyServerMessage(state, {
      type: 'matchStarted',
      roomId: 'r1',
      matchId: 'm1',
      mode: 'ranked',
      stateVersion: 1,
      seats: [
        { seat: 0, nickname: 'A', isBot: false },
        { seat: 1, nickname: 'B', isBot: false },
        { seat: 2, nickname: 'C', isBot: false },
        { seat: 3, nickname: 'D', isBot: false },
      ],
    });
    return applyServerMessage(state, { type: 'state', stateVersion: 2, view: sampleView(seat) });
  }

  it('랭크전 승리: MMR·판수·승수·최고 MMR을 갱신한다 (좌석 2 = 팀 0)', () => {
    let state = stateWithYouAt(2);
    state = applyServerMessage(state, {
      type: 'matchFinalized',
      matchId: 'm1',
      mode: 'ranked',
      ranked: true,
      result: null,
      scores: [1010, 880],
      winnerTeam: 0,
      mmr: [
        { seat: 0, before: 1200, after: 1216, delta: 16, abandoned: false },
        { seat: 1, before: 1200, after: 1184, delta: -16, abandoned: false },
        { seat: 2, before: 1200, after: 1216, delta: 16, abandoned: false },
        { seat: 3, before: 1200, after: 1184, delta: -16, abandoned: false },
      ],
    });
    expect(state.profile).toEqual({ mmr: 1216, gamesPlayed: 1, wins: 1, peakMmr: 1216 });
    expect(state.finalize?.ranked).toBe(true);
    expect(state.finalize?.winnerTeam).toBe(0);
    expect(state.timer).toBeNull();
  });

  it('랭크전 패배·무승부·이미 정산·비랭크 처리', () => {
    let state = stateWithYouAt(1); // 좌석 1 = 팀 1
    const lose: ServerMessage = {
      type: 'matchFinalized',
      matchId: 'm1',
      mode: 'ranked',
      ranked: true,
      result: null,
      scores: [1010, 880],
      winnerTeam: 0,
      mmr: [
        { seat: 0, before: 1200, after: 1216, delta: 16, abandoned: false },
        { seat: 1, before: 1200, after: 1184, delta: -16, abandoned: false },
        { seat: 2, before: 1200, after: 1216, delta: 16, abandoned: false },
        { seat: 3, before: 1200, after: 1184, delta: -16, abandoned: false },
      ],
    };
    state = applyServerMessage(state, lose);
    expect(state.profile).toEqual({ mmr: 1184, gamesPlayed: 1, wins: 0, peakMmr: 1200 });

    // 같은 메시지를 alreadyFinalized로 다시 받아도 중복 반영하지 않는다
    const again = applyServerMessage(state, { ...lose, alreadyFinalized: true });
    expect(again.profile).toBe(state.profile);
    expect(again.finalize?.alreadyFinalized).toBe(true);

    // 비랭크(일반전)는 MMR/전적 변동 없음
    const casual = applyServerMessage(state, { ...lose, mode: 'casual', ranked: false });
    expect(casual.profile).toBe(state.profile);

    // 무승부: 판수만 +1, 승리 수 유지
    const drawState = stateWithYouAt(0);
    const draw = applyServerMessage(drawState, {
      ...lose,
      winnerTeam: null,
      scores: [1000, 1000],
      mmr: [
        { seat: 0, before: 1200, after: 1200, delta: 0, abandoned: false },
        { seat: 1, before: 1200, after: 1200, delta: 0, abandoned: false },
        { seat: 2, before: 1200, after: 1200, delta: 0, abandoned: false },
        { seat: 3, before: 1200, after: 1200, delta: 0, abandoned: false },
      ],
    });
    expect(draw.profile).toEqual({ mmr: 1200, gamesPlayed: 1, wins: 0, peakMmr: 1200 });
  });

  it('MATCH_END 상태 메시지가 뒤에 와도 finalize를 유지하고, 새 라운드가 시작되면 지운다', () => {
    let state = stateWithYouAt(0);
    state = applyServerMessage(state, {
      type: 'matchFinalized',
      matchId: 'm1',
      mode: 'ranked',
      ranked: true,
      result: null,
      scores: [1050, 720],
      winnerTeam: 0,
      mmr: [{ seat: 0, before: 1200, after: 1216, delta: 16, abandoned: false }],
    });
    const baseView = sampleView(0);
    const matchEndView: PlayerView = { ...baseView, phase: 'MATCH_END', status: 'MATCH_END', matchWinner: 0, scores: [1050, 720] };
    state = applyServerMessage(state, { type: 'state', stateVersion: 99, view: matchEndView });
    expect(state.finalize).not.toBeNull();
    expect(state.match?.view?.phase).toBe('MATCH_END');

    const nextRoundView: PlayerView = { ...baseView, phase: 'GRAND_CALL', status: 'GRAND_DECISION', roundNumber: 2 };
    state = applyServerMessage(state, { type: 'state', stateVersion: 100, view: nextRoundView });
    expect(state.finalize).toBeNull();
  });
});

describe('로컬 공지·오프라인 결과 헬퍼', () => {
  it('applyLocalNotice는 id를 증가시키고 dismissNotice로 같은 id만 지운다', () => {
    let state = applyLocalNotice(createInitialState('http://x:2567'), '첫 공지', 'info');
    const firstId = state.notice!.id;
    expect(state.notice?.text).toBe('첫 공지');
    state = applyLocalNotice(state, '두 번째', 'error');
    expect(state.notice?.id).toBe(firstId + 1);
    expect(dismissNotice(state, firstId)).toBe(state);
    const cleared = dismissNotice(state, state.notice!.id);
    expect(cleared.notice).toBeNull();
  });

  it('offlineFinalizeFromView는 MATCH_END일 때만 결과를 만든다', () => {
    const view = sampleView(0);
    expect(offlineFinalizeFromView(view, 'offline-x')).toBeNull();
    const endView: PlayerView = { ...view, phase: 'MATCH_END', status: 'MATCH_END', matchWinner: 0, scores: [1020, 500] };
    const finalize = offlineFinalizeFromView(endView, 'offline-x');
    expect(finalize).toMatchObject({
      matchId: 'offline-x',
      ranked: false,
      practice: true,
      winnerTeam: 0,
      scores: [1020, 500],
    });
    expect(finalize?.mmr).toHaveLength(4);
  });

  it('error 메시지는 오류 공지를 띄운다', () => {
    const state = applyServerMessage(createInitialState('http://x:2567'), {
      type: 'error',
      code: 'NOT_IN_ROOM',
      message: '참가 중인 방이 없습니다.',
    });
    expect(state.notice?.kind).toBe('error');
    expect(state.notice?.text).toBe('참가 중인 방이 없습니다.');
  });
});
