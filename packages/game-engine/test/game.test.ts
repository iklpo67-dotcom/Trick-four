import { describe, expect, it } from 'vitest';
import {
  type GameState,
  GameRuleError,
  SEATS,
  type Seat,
  beginNextRound,
  cardsPoints,
  chooseDragonGift,
  createDeck,
  createMatch,
  decideGrandCall,
  decideSmallCall,
  determineMatchWinner,
  getCardById,
  isMahjong,
  partnerOf,
  pass,
  playCards,
  previousSeat,
  submitExchange,
} from '../src';
import {
  C,
  DOG,
  DRAGON,
  MAHJONG,
  PHOENIX,
  fillPostHands,
  playOutSeat,
  startPlay,
} from './helpers';

function expectRuleError(fn: () => unknown, code: string): GameRuleError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(GameRuleError);
    expect((err as GameRuleError).code).toBe(code);
    return err as GameRuleError;
  }
  throw new Error(`GameRuleError(${code})가 발생해야 하는데 발생하지 않았습니다.`);
}

function mahjongHolder(state: GameState): Seat {
  const holder = SEATS.find((seat) => state.hands[seat].some((c) => isMahjong(c)));
  if (holder === undefined) throw new Error('마작 보유자 없음');
  return holder;
}

function cardId(state: GameState, seat: Seat, predicate: (card: GameState['hands'][Seat][number]) => boolean): string {
  const card = state.hands[seat].find(predicate);
  if (!card) throw new Error(`seat ${seat} 손패에서 조건에 맞는 카드가 없습니다.`);
  return card.id;
}

describe('매치 시작 · 그랜드 콜 · 6장 배분 · 교환 · 스몰 콜', () => {
  it('새 매치는 GRAND_CALL 단계에서 8장씩, 남은 덱 24장으로 시작한다', () => {
    const state = createMatch({ seed: 20261227 });
    expect(state.phase).toBe('GRAND_CALL');
    expect(state.roundNumber).toBe(1);
    expect(state.dealerSeat).toBe(0);
    expect(state.scores).toEqual([0, 0]);
    expect(state.targetScore).toBe(1000);
    expect(state.hands.map((h) => h.length)).toEqual([8, 8, 8, 8]);
    expect(state.deckRemaining).toHaveLength(24);
    expect(state.grandDecided).toEqual([false, false, false, false]);
    expect(state.finishOrder).toEqual([]);
    expect(state.trickLeader).toBeNull();
  });

  it('그랜드 콜은 한 번만 결정할 수 있고, 4명이 모두 결정하면 6장씩 추가 배분 후 EXCHANGE로 간다', () => {
    let state = createMatch({ seed: 20261227 });
    state = decideGrandCall(state, 0, true);
    expect(state.grandCalls).toEqual([true, false, false, false]);
    expect(state.grandDecided).toEqual([true, false, false, false]);
    expectRuleError(() => decideGrandCall(state, 0, false), 'ALREADY_DECIDED');

    state = decideGrandCall(state, 1, false);
    state = decideGrandCall(state, 2, false);
    expect(state.phase).toBe('GRAND_CALL');
    expect(state.hands.map((h) => h.length)).toEqual([8, 8, 8, 8]);

    state = decideGrandCall(state, 3, false);
    expect(state.phase).toBe('EXCHANGE');
    expect(state.hands.map((h) => h.length)).toEqual([14, 14, 14, 14]);
    expect(state.deckRemaining).toEqual([]);
    expect(state.grandCalls).toEqual([true, false, false, false]);
    expect(state.exchangePicks).toEqual([null, null, null, null]);
    expectRuleError(() => decideGrandCall(state, 0, false), 'INVALID_PHASE');
  });

  it('카드 교환: 손에 없는 카드/중복 카드는 거부되고, 4명 모두 제출하면 동시에 교환된다', () => {
    let state = createMatch({ seed: 7 });
    for (const seat of SEATS) state = decideGrandCall(state, seat, false);
    expect(state.phase).toBe('EXCHANGE');

    const hand0 = state.hands[0].map((c) => c.id);
    expectRuleError(
      () => submitExchange(state, 0, { toNext: hand0[0]!, toPartner: hand0[0]!, toPrevious: hand0[1]! }),
      'INVALID_EXCHANGE',
    );
    const notInHand = ['SUN-2', 'MOON-2', 'STAR-2', 'CLOUD-2'].find((id) => !hand0.includes(id))!;
    expectRuleError(
      () => submitExchange(state, 0, { toNext: notInHand, toPartner: hand0[1]!, toPrevious: hand0[2]! }),
      'CARD_NOT_IN_HAND',
    );

    const before = state.hands.map((hand) => hand.map((c) => c.id));
    const picks = before.map((ids) => ({ toNext: ids[0]!, toPartner: ids[1]!, toPrevious: ids[2]! }));

    state = submitExchange(state, 0, picks[0]!);
    expectRuleError(() => submitExchange(state, 0, picks[0]!), 'ALREADY_DECIDED');
    state = submitExchange(state, 1, picks[1]!);
    state = submitExchange(state, 2, picks[2]!);
    expect(state.phase).toBe('EXCHANGE');
    state = submitExchange(state, 3, picks[3]!);
    // 교환 직후 별도 스몰티츄 대기 단계 없이 바로 PLAY로 진입한다 (참새 보유자가 첫 리드)
    expect(state.phase).toBe('PLAY');
    expect(state.turnSeat).toBe(mahjongHolder(state));
    expect(state.trickLeader).toBe(mahjongHolder(state));
    expect(state.trickNumber).toBe(1);
    expect(state.hasPlayed).toEqual([false, false, false, false]);
    expect(state.smallCalls).toEqual([false, false, false, false]);
    expect(state.hands.map((h) => h.length)).toEqual([14, 14, 14, 14]);

    // 카드 보존
    const allIds = state.hands.flat().map((c) => c.id);
    expect(new Set(allIds).size).toBe(56);

    // 좌석별 받은 카드 매핑과 손패 변화 검증
    for (const seat of SEATS) {
      const fromPrev = picks[previousSeat(seat)]!.toNext;
      const fromPartner = picks[partnerOf(seat)]!.toPartner;
      const fromNext = picks[(seat + 1) % 4]!.toPrevious;
      expect(state.received[seat]!.map((r) => r.card.id).sort()).toEqual(
        [fromPrev, fromPartner, fromNext].sort(),
      );
      expect(state.received[seat]!.map((r) => r.from).sort()).toEqual(
        [previousSeat(seat), partnerOf(seat), (seat + 1) % 4].sort(),
      );
      const expectedHand = [
        ...before[seat]!.slice(3),
        fromPrev,
        fromPartner,
        fromNext,
      ].sort();
      expect(state.hands[seat]!.map((c) => c.id).sort()).toEqual(expectedHand);
    }
  });

  it('스몰티츄: 교환 직후 PLAY에서 첫 패 전까지 선언 가능 — 라지티츄 선언자는 불가, 참새 보유자가 리드', () => {
    let state = createMatch({ seed: 11 });
    for (const seat of SEATS) state = decideGrandCall(state, seat, seat === 0);
    const picks = state.hands.map((hand) => ({
      toNext: hand[0]!.id,
      toPartner: hand[1]!.id,
      toPrevious: hand[2]!.id,
    }));
    for (const seat of SEATS) state = submitExchange(state, seat, picks[seat]!);
    // 교환 완료 → 곧바로 PLAY (SMALL_CALL 대기 단계 없음)
    expect(state.phase).toBe('PLAY');
    expect(state.turnSeat).toBe(mahjongHolder(state));
    expect(state.trickLeader).toBe(mahjongHolder(state));
    expect(state.trickNumber).toBe(1);
    expect(state.currentPlay).toBeNull();
    expect(state.hasPlayed).toEqual([false, false, false, false]);

    // 라지티츄(seat 0)는 스몰티츄 불가
    expectRuleError(() => decideSmallCall(state, 0, true), 'CANNOT_CALL_BOTH');
    // PLAY에서는 true 선언만 가능
    expectRuleError(() => decideSmallCall(state, 1, false), 'INVALID_ACTION');
    state = decideSmallCall(state, 1, true);
    expect(state.phase).toBe('PLAY');
    expect(state.smallCalls).toEqual([false, true, false, false]);
    expectRuleError(() => decideSmallCall(state, 1, true), 'ALREADY_CALLED');

    // 내 차례가 아니어도, 아직 첫 카드를 내지 않았으면 선언할 수 있다
    const leader = state.turnSeat;
    const other = ([0, 1, 2, 3] as const).find((seat) => seat !== leader && seat !== 1 && seat !== 0)!;
    state = decideSmallCall(state, other, true);
    expect(state.smallCalls[other]).toBe(true);
    // 참새 보유자가 첫 카드를 내기 전까지는 여전히 PLAY
    expect(state.phase).toBe('PLAY');
    expect(state.hasPlayed).toEqual([false, false, false, false]);
  });
});

describe('기본 트릭 진행: 리드 · 따기 · 패스 · 트릭 획득 · 다음 리드', () => {
  function basicScenario(): GameState {
    return startPlay(
      fillPostHands({
        0: [MAHJONG, 'SUN-5'],
        1: ['SUN-9', 'SUN-2'],
      }),
    );
  }

  it('리드 차례에는 패스할 수 없고, 차례가 아니면 낼 수 없다', () => {
    const state = basicScenario();
    expect(state.turnSeat).toBe(0);
    expectRuleError(() => pass(state, 0), 'CANNOT_PASS_ON_LEAD');
    expectRuleError(() => playCards(state, 1, ['SUN-9']), 'NOT_YOUR_TURN');
  });

  it('더 높은 같은 종류만 이기고, 3명이 연속 패스하면 마지막 플레이어가 트릭을 가져가 다음 리드를 한다', () => {
    let state = basicScenario();
    state = playCards(state, 0, ['SUN-5']);
    expect(state.currentPlay).toMatchObject({ seat: 0 });
    expect(state.currentPlay!.combo.type).toBe('SINGLE');
    expect(state.turnSeat).toBe(1);
    expect(state.trickPlays).toHaveLength(1);

    expectRuleError(() => pass(state, 2), 'NOT_YOUR_TURN');
    expectRuleError(() => playCards(state, 1, ['SUN-2']), 'DOES_NOT_BEAT');

    state = playCards(state, 1, ['SUN-9']);
    expect(state.currentPlay).toMatchObject({ seat: 1 });
    expect(state.currentPlay!.combo.rank).toBe(9);
    expect(state.passesInARow).toBe(0);
    expect(state.turnSeat).toBe(2);

    state = pass(state, 2);
    expect(state.turnSeat).toBe(3);
    expect(state.currentPlay).not.toBeNull();
    state = pass(state, 3);
    expect(state.passesInARow).toBe(2);
    state = pass(state, 0);
    // 3명 연속 패스 → 트릭 종료
    expect(state.currentPlay).toBeNull();
    expect(state.trickPlays).toEqual([]);
    expect(state.passesInARow).toBe(0);
    expect(state.captured[1]!.map((c) => c.id).sort()).toEqual(['SUN-5', 'SUN-9']);
    expect(state.turnSeat).toBe(1);
    expect(state.trickLeader).toBe(1);
    expect(state.trickNumber).toBe(2);

    // 새 트릭은 리더가 어떤 조합으로든 시작할 수 있다
    state = playCards(state, 1, ['SUN-2']);
    expect(state.currentPlay).toMatchObject({ seat: 1 });
    expect(state.currentPlay!.combo.rank).toBe(2);
  });

  it('PLAY 중 스몰 콜은 첫 카드를 내기 전까지만 가능하고, 그랜드 콜 플레이어는 불가', () => {
    let state = startPlay(fillPostHands({ 0: [MAHJONG, 'SUN-5'], 1: ['SUN-9'] }));
    state = decideSmallCall(state, 3, true);
    expect(state.smallCalls[3]).toBe(true);
    expectRuleError(() => decideSmallCall(state, 3, true), 'ALREADY_CALLED');
    expectRuleError(() => decideSmallCall(state, 3, false), 'ALREADY_CALLED');

    state = playCards(state, 0, ['SUN-5']);
    expectRuleError(() => decideSmallCall(state, 0, true), 'CALL_TOO_LATE');
    expect(state.smallCalls[0]).toBe(false);

    let grandState = startPlay(fillPostHands({ 0: [MAHJONG, 'SUN-5'] }), {
      grandCalls: [true, false, false, false],
    });
    expectRuleError(() => decideSmallCall(grandState, 0, true), 'CANNOT_CALL_BOTH');
    grandState = decideSmallCall(grandState, 2, true);
    expect(grandState.smallCalls[2]).toBe(true);
  });
});

describe('마작 소원(WISH)', () => {
  it('소원 선언은 마작을 낼 때 2..A만 가능하고, 다음 플레이어가 소원 랭크를 낼 수 있으면 반드시 내야 한다', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG, 'SUN-2', 'STAR-9', 'CLOUD-9'],
        1: ['MOON-9', 'SUN-3'],
      }),
    );
    expect(state.turnSeat).toBe(0);

    expectRuleError(() => playCards(state, 0, [MAHJONG], { wish: 1 }), 'INVALID_WISH');
    expectRuleError(() => playCards(state, 0, [MAHJONG], { wish: 15 }), 'INVALID_WISH');
    expectRuleError(() => playCards(state, 0, [MAHJONG], { wish: 9.5 }), 'INVALID_WISH');
    expectRuleError(() => playCards(state, 0, ['SUN-2'], { wish: 9 }), 'WISH_REQUIRES_MAHJONG');

    state = playCards(state, 0, [MAHJONG], { wish: 9 });
    expect(state.wish).toEqual({ rank: 9, bySeat: 0 });
    expect(state.currentPlay!.combo.rank).toBe(1);
    expect(state.turnSeat).toBe(1);

    // 소원 9를 이행할 수 있는 seat1: 패스 불가, 다른 카드 불가, 9만 가능
    expectRuleError(() => pass(state, 1), 'MUST_FULFILL_WISH');
    expectRuleError(() => playCards(state, 1, ['SUN-3']), 'MUST_FULFILL_WISH');
    expectRuleError(() => playCards(state, 1, ['SUN-3', 'MOON-9']), 'INVALID_COMBO');

    state = playCards(state, 1, ['MOON-9']);
    expect(state.wish).toBeNull(); // 소원 이행 완료
    expect(state.currentPlay).toMatchObject({ seat: 1 });
    expect(state.currentPlay!.combo.rank).toBe(9);
  });

  it('아무도 소원 랭크를 내지 못하면 소원은 유지되고, 트릭이 넘어간 뒤에도 리더를 강제한다', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG, 'SUN-2', 'SUN-9', 'MOON-9', 'STAR-9', 'CLOUD-9'],
      }),
    );
    state = playCards(state, 0, [MAHJONG], { wish: 9 });
    state = pass(state, 1);
    state = pass(state, 2);
    state = pass(state, 3);

    // 트릭 종료 → seat0이 다시 리드, 소원 유지
    expect(state.currentPlay).toBeNull();
    expect(state.turnSeat).toBe(0);
    expect(state.wish).toEqual({ rank: 9, bySeat: 0 });
    expect(state.captured[0]!.map((c) => c.id)).toEqual([MAHJONG]);

    expectRuleError(() => playCards(state, 0, ['SUN-2']), 'MUST_FULFILL_WISH');
    expectRuleError(() => pass(state, 0), 'CANNOT_PASS_ON_LEAD');
    state = playCards(state, 0, ['SUN-9']);
    expect(state.wish).toBeNull();
    expect(state.currentPlay!.combo.rank).toBe(9);
  });

  it('봉황만 있고 소원 랭크의 실제 카드가 없으면 패스할 수 있고, 소원 랭크를 가진 뒷순서 플레이어는 강제된다', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG, 'SUN-2'],
        1: [PHOENIX, 'SUN-3'],
        3: ['SUN-10', 'MOON-10', 'STAR-10', 'CLOUD-10'],
      }),
    );
    state = playCards(state, 0, [MAHJONG], { wish: 10 });
    expect(state.turnSeat).toBe(1);
    // seat1: 봉황은 있으나 10은 없다 → 강제 아님
    state = pass(state, 1);
    state = pass(state, 2);
    expect(state.turnSeat).toBe(3);
    expect(state.wish).toEqual({ rank: 10, bySeat: 0 });
    expectRuleError(() => pass(state, 3), 'MUST_FULFILL_WISH');
    state = playCards(state, 3, ['SUN-10']);
    expect(state.wish).toBeNull();
    expect(state.currentPlay).toMatchObject({ seat: 3 });
    expect(state.currentPlay!.combo.rank).toBe(10);
    expect(state.turnSeat).toBe(0);
  });

  it('폭탄 이행: 소원 랭크를 포함한 폭탄으로 이길 수 있으면 폭탄도 강제된다', () => {
    // seat0이 마작-2-3-4-5 스트레이트로 8을 소원 → 상대는 스트레이트로는 이행 불가, 폭탄(포카드 8)만 가능
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG, 'SUN-2', 'MOON-3', 'STAR-4', 'CLOUD-5'],
        2: ['SUN-8', 'MOON-8', 'STAR-8', 'CLOUD-8'],
      }),
    );
    state = playCards(state, 0, [MAHJONG, 'SUN-2', 'MOON-3', 'STAR-4', 'CLOUD-5'], { wish: 8 });
    expect(state.currentPlay!.combo).toMatchObject({ type: 'STRAIGHT', rank: 5, containsMahjong: true });
    expect(state.wish).toEqual({ rank: 8, bySeat: 0 });
    expect(state.turnSeat).toBe(1);

    state = pass(state, 1); // seat1은 8이 없어 강제되지 않음
    expect(state.turnSeat).toBe(2);

    // seat2는 8을 4장 갖고 있다: 단일 8은 스트레이트를 못 이기지만 포카드 8은 이길 수 있어 강제된다
    expectRuleError(() => pass(state, 2), 'MUST_FULFILL_WISH');
    expectRuleError(() => playCards(state, 2, ['SUN-8']), 'TYPE_MISMATCH');
    state = playCards(state, 2, ['SUN-8', 'MOON-8', 'STAR-8', 'CLOUD-8']);
    expect(state.currentPlay).toMatchObject({ seat: 2 });
    expect(state.currentPlay!.combo.type).toBe('BOMB_FOUR');
    expect(state.wish).toBeNull();
  });
});

describe('오프턴 폭탄 인터럽트', () => {
  it('차례가 아닌 플레이어는 현재 top을 이기는 폭탄만 낼 수 있고, 내면 다음 차례는 폭탄 플레이어의 다음 좌석이 된다', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG, 'SUN-3'],
        2: ['SUN-7', 'MOON-7', 'STAR-7', 'CLOUD-7'],
      }),
    );
    state = playCards(state, 0, ['SUN-3']);
    expect(state.turnSeat).toBe(1);

    // 오프턴 비폭탄 불가
    const anyNormal = cardId(
      state,
      3,
      (c) => c.kind === 'normal' && c.rank !== 7 && c.rank !== 3,
    );
    expectRuleError(() => playCards(state, 3, [anyNormal]), 'NOT_YOUR_TURN');

    // 오프턴 폭탄은 가능 (2번 좌석이 아직 차례가 아닌데도)
    state = playCards(state, 2, ['SUN-7', 'MOON-7', 'STAR-7', 'CLOUD-7']);
    expect(state.currentPlay).toMatchObject({ seat: 2 });
    expect(state.currentPlay!.combo.type).toBe('BOMB_FOUR');
    expect(state.turnSeat).toBe(3);
    expect(state.passesInARow).toBe(0);
    expect(state.trickPlays).toHaveLength(2);

    // 폭탄 이후 responders(0,1,3) 3명 패스 → seat2가 트릭 획득
    state = pass(state, 3);
    state = pass(state, 0);
    expect(state.currentPlay).not.toBeNull();
    state = pass(state, 1);
    expect(state.currentPlay).toBeNull();
    expect(state.captured[2]!.map((c) => c.id).sort()).toEqual(
      ['CLOUD-7', 'MOON-7', 'STAR-7', 'SUN-7', 'SUN-3'].sort(),
    );
    expect(state.turnSeat).toBe(2);
    expect(state.trickNumber).toBe(2);
  });

  it('오프턴 폭탄이 top 폭탄보다 약하면 거부된다', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG, 'SUN-3'],
        1: ['SUN-9', 'MOON-9', 'STAR-9', 'CLOUD-9'],
        2: ['SUN-10', 'MOON-10', 'STAR-10', 'CLOUD-10'],
        3: ['SUN-5', 'MOON-5', 'STAR-5', 'CLOUD-5'],
      }),
    );
    state = playCards(state, 0, ['SUN-3']);
    state = playCards(state, 1, ['SUN-9', 'MOON-9', 'STAR-9', 'CLOUD-9']); // 턴 플레이어의 폭탄
    expect(state.turnSeat).toBe(2);
    expectRuleError(
      () => playCards(state, 3, ['SUN-5', 'MOON-5', 'STAR-5', 'CLOUD-5']),
      'DOES_NOT_BEAT',
    );
    state = playCards(state, 2, ['SUN-10', 'MOON-10', 'STAR-10', 'CLOUD-10']);
    expect(state.currentPlay).toMatchObject({ seat: 2 });
    expect(state.turnSeat).toBe(3);
    state = pass(state, 3);
    state = pass(state, 0);
    state = pass(state, 1);
    expect(state.currentPlay).toBeNull();
    expect(state.captured[2]).toHaveLength(9); // SUN-3 + 9 폭탄 4장 + 10 폭탄 4장
    expect(state.turnSeat).toBe(2);
  });

  it('오프턴 폭탄은 소원 이행 의무에서 예외지만, 폭탄에 소원 랭크가 실제로 포함되면 소원을 이행한다', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG, 'STAR-8', 'CLOUD-8'],
        1: [
          'MOON-8',
          'CLOUD-2',
          'CLOUD-3',
          'CLOUD-4',
          'CLOUD-5',
          'CLOUD-6',
          'CLOUD-7',
          'CLOUD-10',
          'CLOUD-11',
          'CLOUD-12',
          'CLOUD-13',
          'CLOUD-14',
          'STAR-2',
          'STAR-3',
        ],
        2: ['SUN-9', 'MOON-9', 'STAR-9', 'CLOUD-9', 'SUN-8'],
      }),
    );
    state = playCards(state, 0, [MAHJONG], { wish: 8 });
    expect(state.turnSeat).toBe(1);
    expectRuleError(() => pass(state, 1), 'MUST_FULFILL_WISH');

    // seat2는 소원 8(실제 카드)을 갖고 있지만, 오프턴 폭탄은 소원 이행 없이 가능
    state = playCards(state, 2, ['SUN-9', 'MOON-9', 'STAR-9', 'CLOUD-9']);
    expect(state.currentPlay).toMatchObject({ seat: 2 });
    expect(state.wish).toEqual({ rank: 8, bySeat: 0 }); // 아직 미이행
    expect(state.turnSeat).toBe(3);

    state = pass(state, 3);
    state = pass(state, 0);
    state = pass(state, 1);
    expect(state.currentPlay).toBeNull();
    expect(state.turnSeat).toBe(2);
    expect(state.wish).toEqual({ rank: 8, bySeat: 0 });

    // 이제 리드 차례가 된 seat2는 소원 8을 포함해 리드해야 한다
    const nonEight = cardId(state, 2, (c) => c.kind === 'normal' && c.rank !== 8);
    expectRuleError(() => playCards(state, 2, [nonEight]), 'MUST_FULFILL_WISH');
    state = playCards(state, 2, ['SUN-8']);
    expect(state.wish).toBeNull();
  });

  it('오프턴 폭탄에 소원 랭크가 포함되면 소원이 이행된다', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG, 'SUN-2'],
        1: ['MOON-9'],
        2: ['SUN-7', 'SUN-8', 'SUN-9', 'SUN-10', 'SUN-11'],
      }),
    );
    state = playCards(state, 0, [MAHJONG], { wish: 9 });
    expect(state.turnSeat).toBe(1);
    expectRuleError(() => pass(state, 1), 'MUST_FULFILL_WISH'); // seat1은 MOON-9로 이행 가능

    // 아직 차례가 아닌 seat2가 같은 문양 7-J 스티플 폭탄(9 포함)으로 끼어든다
    state = playCards(state, 2, ['SUN-7', 'SUN-8', 'SUN-9', 'SUN-10', 'SUN-11']);
    expect(state.currentPlay).toMatchObject({ seat: 2 });
    expect(state.currentPlay!.combo.type).toBe('BOMB_STRAIGHT_FLUSH');
    expect(state.wish).toBeNull(); // 폭탄에 실제 9가 포함되어 소원 이행
    expect(state.turnSeat).toBe(3);
  });
});

describe('개(DOG): 리드 전용, 트릭 즉시 종료 후 파트너가 리드', () => {
  it('개를 리드하면 트릭이 바로 끝나고 파트너가 다음 리드를 한다', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG, DOG, 'SUN-4'],
      }),
    );
    expect(state.turnSeat).toBe(0);
    state = playCards(state, 0, [DOG]);
    expect(state.currentPlay).toBeNull();
    expect(state.trickPlays).toEqual([]);
    expect(state.turnSeat).toBe(2); // 파트너
    expect(state.trickLeader).toBe(2);
    expect(state.trickNumber).toBe(2);
    expect(state.finishOrder).toEqual([]);
    // 기록상 개 카드는 파트너 더미로(0점)
    expect(state.captured[2]!.map((c) => c.id)).toEqual([DOG]);
    expect(cardsPoints(state.captured[2]!)).toBe(0);

    // 파트너가 새 트릭을 리드
    const lead = cardId(state, 2, (c) => c.kind === 'normal');
    state = playCards(state, 2, [lead]);
    expect(state.currentPlay).toMatchObject({ seat: 2 });
  });

  it('개는 리드로만 낼 수 있다(따라 낼 때는 거부)', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG, 'SUN-4'],
        1: [DOG, 'SUN-5'],
      }),
    );
    state = playCards(state, 0, ['SUN-4']);
    expect(state.turnSeat).toBe(1);
    expectRuleError(() => playCards(state, 1, [DOG]), 'DOG_REQUIRES_LEAD');
  });
});

describe('용(DRAGON): 최강 단일 카드 · 이긴 트릭을 상대에게 양도', () => {
  it('용은 단일 최강(봉황도 못 이김)이고, 트릭을 이기면 상대를 골라 양도한 뒤 다시 리드한다', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG, DRAGON, 'SUN-2'],
        1: [PHOENIX, 'SUN-14'],
      }),
    );
    state = playCards(state, 0, [DRAGON]);
    expect(state.currentPlay).toMatchObject({ seat: 0 });
    expect(state.currentPlay!.combo.rank).toBe(15);
    expect(state.turnSeat).toBe(1);

    expectRuleError(() => playCards(state, 1, ['SUN-14']), 'DOES_NOT_BEAT');
    expectRuleError(() => playCards(state, 1, [PHOENIX]), 'PHOENIX_CANNOT_BEAT_DRAGON');

    state = pass(state, 1);
    state = pass(state, 2);
    state = pass(state, 3);
    expect(state.phase).toBe('DRAGON_GIFT');
    expect(state.pendingDragonGift).toEqual({ seat: 0, pendingRoundEnd: false });
    expect(state.captured[1]).toEqual([]); // 아직 양도 전

    expectRuleError(() => chooseDragonGift(state, 1, 3), 'NOT_YOUR_DECISION');
    expectRuleError(() => chooseDragonGift(state, 0, 2), 'INVALID_DRAGON_GIFT'); // 파트너에게 불가
    expectRuleError(() => chooseDragonGift(state, 0, 0), 'INVALID_DRAGON_GIFT');

    state = chooseDragonGift(state, 0, 3);
    expect(state.phase).toBe('PLAY');
    expect(state.pendingDragonGift).toBeNull();
    expect(state.captured[3]!.map((c) => c.id)).toEqual([DRAGON]);
    expect(state.currentPlay).toBeNull();
    expect(state.turnSeat).toBe(0); // 용을 낸 플레이어가 다음 트릭을 리드
    expect(state.trickNumber).toBe(2);
  });

  it('용의 트릭은 폭탄으로 뺏을 수 있고, 그 경우 양도 단계가 없다', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG, DRAGON],
        1: ['SUN-7', 'MOON-7', 'STAR-7', 'CLOUD-7'],
      }),
    );
    state = playCards(state, 0, [DRAGON]);
    expect(state.turnSeat).toBe(1);
    state = playCards(state, 1, ['SUN-7', 'MOON-7', 'STAR-7', 'CLOUD-7']);
    expect(state.currentPlay).toMatchObject({ seat: 1 });
    expect(state.currentPlay!.combo.type).toBe('BOMB_FOUR');
    state = pass(state, 2);
    state = pass(state, 3);
    state = pass(state, 0);
    expect(state.phase).toBe('PLAY');
    expect(state.pendingDragonGift).toBeNull();
    expect(state.captured[1]!.map((c) => c.id).sort()).toEqual(
      ['CLOUD-7', 'DRAGON', 'MOON-7', 'STAR-7', 'SUN-7'].sort(),
    );
    expect(state.turnSeat).toBe(1);
  });
});

describe('아웃 · 라운드 종료 · 더블 승리 · 점수 정산 · 1000점', () => {
  it('첫 아웃 플레이어는 건너뛰고, 3번째 아웃에서 라운드가 즉시 끝나 점수가 정산된다', () => {
    let state = startPlay(fillPostHands({ 0: [MAHJONG], 3: [DOG] }));
    expect(state.turnSeat).toBe(0);

    state = playOutSeat(state, 0);
    expect(state.phase).toBe('PLAY');
    expect(state.finishOrder).toEqual([0]);
    expect(state.hands[0]).toEqual([]);
    expect(state.turnSeat).toBe(1); // 다음 활성 좌석
    expect(state.scores).toEqual([0, 0]);

    state = playOutSeat(state, 1);
    expect(state.phase).toBe('PLAY');
    expect(state.finishOrder).toEqual([0, 1]);
    expect(state.turnSeat).toBe(2);

    state = playOutSeat(state, 2);
    expect(state.phase).toBe('ROUND_END');
    expect(state.roundResult).not.toBeNull();
    const result = state.roundResult!;
    expect(result.doubleVictory).toBe(false);
    expect(result.finishOrder).toEqual([0, 1, 2]);
    expect(result.tailSeat).toBe(3);
    expect(result.firstOutSeat).toBe(0);
    expect(result.tailHandPoints).toBe(cardsPoints(state.hands[3]!));
    expect(result.tailTrickPoints).toBe(cardsPoints(state.captured[3]!));
    expect(result.capturedPoints[1]).toBe(cardsPoints(state.captured[1]!));
    // 팀1: 좌석1 트릭 + (꼴찌 트릭은 첫 아웃 팀0으로) → 꼴찌(3)는 팀1이므로 손패는 팀0으로
    expect(result.cardPoints[1]).toBe(cardsPoints(state.captured[1]!));
    expect(result.cardPoints[0] + result.cardPoints[1]).toBe(100);
    expect(result.roundDelta).toEqual(result.cardPoints);
    expect(state.scores).toEqual(result.scoresAfter);
    expect(state.scores[0] + state.scores[1]).toBe(100);
    expect(state.matchWinner).toBeNull();

    // 다음 라운드: 점수 유지, 딜러 회전, 상태 초기화
    const next = beginNextRound(state, { seed: 5 });
    expect(next.phase).toBe('GRAND_CALL');
    expect(next.roundNumber).toBe(2);
    expect(next.dealerSeat).toBe(1);
    expect(next.scores).toEqual(state.scores);
    expect(next.hands.map((h) => h.length)).toEqual([8, 8, 8, 8]);
    expect(next.deckRemaining).toHaveLength(24);
    expect(next.finishOrder).toEqual([]);
    expect(next.roundResult).toBeNull();
    expect(next.grandCalls).toEqual([false, false, false, false]);
  });

  it('세 번째 아웃의 마지막 카드가 용이면 양도 선택 후 라운드가 정산된다', () => {
    let state = startPlay(fillPostHands({ 0: [MAHJONG], 2: [DRAGON], 3: [DOG] }));
    state = playOutSeat(state, 0);
    state = playOutSeat(state, 1);
    expect(state.finishOrder).toEqual([0, 1]);
    expect(state.turnSeat).toBe(2);

    state = playOutSeat(state, 2);
    expect(state.phase).toBe('ROUND_END');
    expect(state.finishOrder).toEqual([0, 1, 2]);
    expect(state.captured[1]!.some((c) => c.id === DRAGON)).toBe(true);
    const result = state.roundResult!;
    expect(result.tailSeat).toBe(3);
    expect(result.capturedPoints[1]).toBe(cardsPoints(state.captured[1]!));
    expect(result.cardPoints[0] + result.cardPoints[1]).toBe(100);
  });

  it('더블 승리: 같은 팀 1·2등이면 즉시 종료 + 카드 점수 무시 200점 + 콜 보너스 적용', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG],
        1: [DOG, 'SUN-2'],
        2: ['SUN-3'],
      }),
      {
        grandCalls: [true, false, false, false],
        smallCalls: [false, false, true, false],
      },
    );
    state = playOutSeat(state, 0);
    expect(state.finishOrder).toEqual([0]);
    expect(state.turnSeat).toBe(1);

    // seat1이 SUN-2 리드 → seat2가 SUN-3으로 따서 리드권 획득
    state = playCards(state, 1, ['SUN-2']);
    state = playCards(state, 2, ['SUN-3']);
    state = pass(state, 3);
    state = pass(state, 1);
    expect(state.currentPlay).toBeNull();
    expect(state.turnSeat).toBe(2);
    expect(state.captured[2]!.map((c) => c.id).sort()).toEqual(['SUN-2', 'SUN-3']);

    state = playOutSeat(state, 2);
    expect(state.phase).toBe('ROUND_END');
    const result = state.roundResult!;
    expect(result.doubleVictory).toBe(true);
    expect(result.doubleVictoryTeam).toBe(0);
    expect(result.cardPoints).toEqual([200, 0]);
    expect(result.finishOrder).toEqual([0, 2]);
    expect(result.tailSeat).toBeNull();
    expect(result.callEvents).toEqual([
      { seat: 0, kind: 'GRAND', success: true, points: 200 },
      { seat: 2, kind: 'SMALL', success: false, points: -100 },
    ]);
    expect(result.callPoints).toEqual([100, 0]);
    expect(result.roundDelta).toEqual([300, 0]);
    expect(state.scores).toEqual([300, 0]);
    expect(state.matchWinner).toBeNull(); // 300 < 1000
  });

  it('목표 점수(1000)에 도달하면 MATCH_END, 동점이면 계속 진행, 종료 후 다음 라운드 시작 불가', () => {
    let state = startPlay(
      fillPostHands({
        0: [MAHJONG],
        1: [DOG, 'SUN-2'],
        2: ['SUN-3'],
      }),
      { targetScore: 150 },
    );
    state = playOutSeat(state, 0);
    state = playCards(state, 1, ['SUN-2']);
    state = playCards(state, 2, ['SUN-3']);
    state = pass(state, 3);
    state = pass(state, 1);
    state = playOutSeat(state, 2);
    expect(state.phase).toBe('MATCH_END');
    expect(state.matchWinner).toBe(0);
    expect(state.scores).toEqual([200, 0]);
    expectRuleError(() => beginNextRound(state, { seed: 1 }), 'INVALID_PHASE');
  });

  it('두 팀이 같은 라운드에 목표 점수에 도달했지만 동점이면 승자 없음(계속 진행)', () => {
    expect(determineMatchWinner([999, 999], 1000)).toBeNull();
    expect(determineMatchWinner([1000, 1000], 1000)).toBeNull();
    expect(determineMatchWinner([1050, 1020], 1000)).toBe(0);
    expect(determineMatchWinner([900, 1000], 1000)).toBe(1);
    expect(determineMatchWinner([1000, 900], 1000)).toBe(0);
    expect(determineMatchWinner([600, 400], 1000)).toBeNull();
  });
});

describe('예외 처리: 단계 위반 · 잘못된 입력', () => {
  it('단계에 맞지 않는 액션은 INVALID_PHASE', () => {
    const state = createMatch({ seed: 1 });
    expectRuleError(() => playCards(state, 0, ['SUN-2']), 'INVALID_PHASE');
    expectRuleError(() => pass(state, 0), 'INVALID_PHASE');
    expectRuleError(
      () => submitExchange(state, 0, { toNext: 'SUN-2', toPartner: 'SUN-3', toPrevious: 'SUN-4' }),
      'INVALID_PHASE',
    );
    expectRuleError(() => decideSmallCall(state, 0, false), 'INVALID_PHASE');
    expectRuleError(() => chooseDragonGift(state, 0, 1), 'INVALID_PHASE');
    expectRuleError(() => beginNextRound(state, { seed: 1 }), 'NO_ROUND_TO_START');
  });

  it('잘못된 좌석/덱/옵션은 거부한다', () => {
    expectRuleError(() => createMatch({ dealerSeat: 4 as unknown as Seat }), 'INVALID_SEAT');
    expectRuleError(() => createMatch({ targetScore: 0 }), 'INVALID_OPTIONS');
    expectRuleError(() => createMatch({ deck: [] }), 'INVALID_DECK');

    let state = createMatch({ seed: 1 });
    expectRuleError(() => decideGrandCall(state, 5 as unknown as Seat, true), 'INVALID_SEAT');
    for (const seat of SEATS) state = decideGrandCall(state, seat, false);
    expectRuleError(
      () => submitExchange(state, 5 as unknown as Seat, { toNext: 'a', toPartner: 'b', toPrevious: 'c' }),
      'INVALID_SEAT',
    );
    expect(getCardById('SUN-2')).toBeDefined();
    expect(C('SUN-2')[0]!.id).toBe('SUN-2');
  });

  it('손에 없는 카드/이미 낸 플레이어/차례 위반', () => {
    let state = startPlay(fillPostHands({ 0: [MAHJONG, 'SUN-5'] }));
    const handIds = new Set(state.hands[0]!.map((c) => c.id));
    const missingId = createDeck()
      .map((c) => c.id)
      .find((id) => !handIds.has(id))!;
    expectRuleError(() => playCards(state, 0, [missingId]), 'CARD_NOT_IN_HAND');
    expectRuleError(() => playCards(state, 0, []), 'EMPTY_PLAY');
    expectRuleError(() => playCards(state, 0, ['SUN-5', 'SUN-5']), 'DUPLICATE_CARD');
    expectRuleError(() => pass(state, 1), 'NOT_YOUR_TURN');
    state = playCards(state, 0, ['SUN-5']);
    expectRuleError(() => pass(state, 0), 'NOT_YOUR_TURN');
  });
});
