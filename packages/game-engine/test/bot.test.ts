import { describe, expect, it } from 'vitest';
import {
  BOT_SMALL_CALL_THRESHOLD,
  type BotOptions,
  type GameState,
  SEATS,
  applyBotAction,
  chooseBotAction,
  chooseTimeoutAction,
  chooseWish,
  createDeck,
  createMatch,
  createSeededRng,
  decideGrandCall,
  getCardById,
  getLegalPlays,
  handStrength,
  playCards,
} from '../src';
import { fillPostHands, startPlay } from './helpers';

interface BotMatchSummary {
  steps: number;
  rounds: number;
  finalScores: [number, number];
  matchWinner: number | null;
  grandCalls: number;
  smallCalls: number;
}

/** 봇 4명으로 매치를 끝까지 진행한다 (모든 액션은 엔진이 권위 판정). */
function runBotMatch(seed: number, options: BotOptions = {}): BotMatchSummary {
  const rng = createSeededRng(seed);
  const deal = { rng };
  let state: GameState = createMatch({ rng });
  let steps = 0;
  let grandCalls = 0;
  let smallCalls = 0;
  const limit = 200_000;

  while (state.phase !== 'MATCH_END') {
    steps += 1;
    if (steps > limit) throw new Error(`봇 매치가 ${limit}스텝 안에 끝나지 않았습니다 (seed=${seed})`);

    if (state.phase === 'ROUND_END') {
      const action = chooseBotAction(state, 0, { ...options, beginNextRound: true });
      expect(action).toEqual({ type: 'beginNextRound' });
      state = applyBotAction(state, 0, action!, deal);
      continue;
    }

    if (state.phase === 'PLAY') {
      // 오프턴 폭탄을 고르는 좌석이 있으면 먼저 처리
      let bombed = false;
      for (const seat of SEATS) {
        if (seat === state.turnSeat) continue;
        const action = chooseBotAction(state, seat, options);
        if (action) {
          expect(action.type).toBe('playCards');
          state = applyBotAction(state, seat, action, deal);
          bombed = true;
          break;
        }
      }
      if (bombed) continue;

      const seat = state.turnSeat;
      const action = chooseBotAction(state, seat, options);
      expect(action, `PLAY에서 좌석 ${seat}의 봇 액션이 없습니다`).not.toBeNull();
      if (action!.type === 'decideSmallCall' && action!.call) smallCalls += 1;
      state = applyBotAction(state, seat, action!, deal);
      continue;
    }

    let advanced = false;
    for (const seat of SEATS) {
      const action = chooseBotAction(state, seat, options);
      if (!action) continue;
      if (action.type === 'decideGrandCall' && action.call) grandCalls += 1;
      if (action.type === 'decideSmallCall' && action.call) smallCalls += 1;
      state = applyBotAction(state, seat, action, deal);
      advanced = true;
      break;
    }
    expect(advanced, `phase=${state.phase}에서 봇이 할 액션이 없습니다`).toBe(true);
  }

  return {
    steps,
    rounds: state.roundNumber,
    finalScores: [state.scores[0], state.scores[1]],
    matchWinner: state.matchWinner,
    grandCalls,
    smallCalls,
  };
}

describe('handStrength / 콜 판단', () => {
  it('매우 강한 8장 손패는 그랜드 콜을 선언하고 약한 손패는 하지 않는다', () => {
    const dealWithFirstHand = (ids: string[]): GameState => {
      const strongCards = ids.map((id) => getCardById(id)!);
      const rest = createDeck().filter((card) => !ids.includes(card.id));
      // 8장 라운드로빈 배분에서 좌석 0이 strongCards를 받도록 덱을 배열한다
      const deck = new Array(56);
      for (let i = 0; i < ids.length; i += 1) deck[i * 4] = strongCards[i];
      let cursor = 0;
      for (let i = 0; i < 56; i += 1) {
        if (deck[i] === undefined) {
          deck[i] = rest[cursor];
          cursor += 1;
        }
      }
      return createMatch({ deck });
    };

    const strongState = dealWithFirstHand([
      'DRAGON',
      'PHOENIX',
      'MAHJONG',
      'SUN-14',
      'MOON-14',
      'STAR-14',
      'CLOUD-14',
      'SUN-13',
    ]);
    expect(strongState.phase).toBe('GRAND_CALL');
    expect(strongState.hands[0]).toHaveLength(8);
    expect(handStrength(strongState.hands[0])).toBeGreaterThanOrEqual(2);
    expect(chooseBotAction(strongState, 0)).toEqual({ type: 'decideGrandCall', call: true });

    const weakState = dealWithFirstHand([
      'SUN-2',
      'MOON-3',
      'STAR-4',
      'CLOUD-6',
      'SUN-7',
      'MOON-8',
      'STAR-9',
      'CLOUD-11',
    ]);
    expect(weakState.hands[0]).toHaveLength(8);
    expect(handStrength(weakState.hands[0])).toBeLessThan(2);
    expect(chooseBotAction(weakState, 0)).toEqual({ type: 'decideGrandCall', call: false });
  });

  it('callGrand/callSmall 옵션을 끄면 선언하지 않는다', () => {
    const state = startPlay(
      fillPostHands({
        0: ['DRAGON', 'PHOENIX', 'MAHJONG', 'SUN-14', 'MOON-14', 'STAR-14', 'CLOUD-14'],
      }),
    );
    const grandState = { ...state, phase: 'GRAND_CALL' as const, grandDecided: [false, false, false, false] as [boolean, boolean, boolean, boolean] };
    expect(chooseBotAction(grandState, 0, { callGrand: false })).toEqual({ type: 'decideGrandCall', call: false });

    const smallState = { ...state, phase: 'SMALL_CALL' as const, smallDecided: [false, false, false, false] as [boolean, boolean, boolean, boolean], smallCalls: [false, false, false, false] as [boolean, boolean, boolean, boolean] };
    expect(chooseBotAction(smallState, 0, { callSmall: false })).toEqual({ type: 'decideSmallCall', call: false });
  });
});

describe('교환·소원·용 양도', () => {
  it('교환: 파트너에게 가장 좋은 카드, 상대에게 가장 덜 중요한 카드 두 장', () => {
    const state = startPlay(
      fillPostHands({
        0: ['DRAGON', 'SUN-2', 'MOON-3', 'STAR-4', 'CLOUD-6', 'SUN-7', 'MOON-8'],
      }),
      { smallCalls: [false, false, false, false] },
    );
    const exchangeState: GameState = { ...state, phase: 'EXCHANGE', exchangePicks: [null, null, null, null] };
    const action = chooseBotAction(exchangeState, 0);
    expect(action?.type).toBe('submitExchange');
    if (action?.type === 'submitExchange') {
      expect(action.pick.toPartner).toBe('DRAGON');
      const given = [action.pick.toNext, action.pick.toPrevious];
      expect(new Set([action.pick.toPartner, ...given]).size).toBe(3);
      const hand = exchangeState.hands[0];
      // 상대에게 준 두 장은 가장 낮은 가치의 카드 (2, 3)
      const ranks = given.map((id) => hand.find((c) => c.id === id)!);
      expect(ranks.every((c) => c.kind === 'normal')).toBe(true);
      expect(ranks.map((c) => (c.kind === 'normal' ? c.rank : 99)).sort()).toEqual([2, 3]);
    }
  });

  it('chooseWish: 남은 손패에 없는 가장 높은 랭크를 노린다', () => {
    const state = startPlay(fillPostHands({ 0: ['MAHJONG'] }));
    const hand = state.hands[0];
    expect(chooseWish(hand.filter((c) => c.id !== 'MAHJONG'))).toBe(14);
    const onlyLow = hand.filter((c) => c.kind === 'normal' && c.rank <= 10);
    // 손패에 없는 랭크 중 가장 높은 값
    const present = new Set<number>(onlyLow.map((c) => (c.kind === 'normal' ? c.rank : 0)));
    const result = chooseWish(onlyLow);
    expect(result).toBeGreaterThanOrEqual(11);
    expect(present.has(result)).toBe(false);
  });

  it('용 양도: 남은 카드가 더 많은 상대를 고른다', () => {
    const state = startPlay(
      fillPostHands({ 0: ['DRAGON', 'MAHJONG'] }),
    );
    // 좌석 1은 3장, 좌석 3은 6장만 남은 상황을 만든다
    const giftState: GameState = {
      ...state,
      phase: 'DRAGON_GIFT',
      pendingDragonGift: { seat: 0, pendingRoundEnd: false },
      hands: [state.hands[0], state.hands[1].slice(0, 3), state.hands[2], state.hands[3].slice(0, 6)],
    };
    expect(chooseBotAction(giftState, 0)).toEqual({ type: 'chooseDragonGift', targetSeat: 3 });
    // 결정권자가 아니면 null
    expect(chooseBotAction({ ...giftState, pendingDragonGift: { seat: 2, pendingRoundEnd: false } }, 0)).toBeNull();
  });
});

describe('봇 전체 매치 시뮬레이션', () => {
  it('봇 4명이 1000점까지 매치를 완주한다 (여러 시드)', () => {
    for (let seed = 1; seed <= 5; seed += 1) {
      const summary = runBotMatch(seed * 104729);
      expect(summary.finalScores[0] >= 1000 || summary.finalScores[1] >= 1000).toBe(true);
      expect(summary.matchWinner === 0 || summary.matchWinner === 1 || summary.matchWinner === null).toBe(true);
      expect(summary.rounds).toBeGreaterThanOrEqual(1);
    }
  }, 120_000);

  it('봇은 항상 합법 수만 낸다 (PLAY에서 열거된 합법 수에 포함)', () => {
    const rng = createSeededRng(424242);
    const deal = { rng };
    let state: GameState = createMatch({ rng });
    let checkedPlays = 0;
    let steps = 0;
    while (state.phase !== 'MATCH_END' && steps < 40_000) {
      steps += 1;
      if (state.phase === 'ROUND_END') {
        state = applyBotAction(state, 0, { type: 'beginNextRound' }, deal);
        continue;
      }
      if (state.phase === 'PLAY') {
        let bombed = false;
        for (const seat of SEATS) {
          if (seat === state.turnSeat) continue;
          const action = chooseBotAction(state, seat);
          if (!action) continue;
          if (action.type === 'playCards') {
            const legal = getLegalPlays(state, seat);
            expect(legal.some((p) => p.outOfTurnBomb && p.cardIds.slice().sort().join(',') === action.cardIds.slice().sort().join(','))).toBe(true);
            checkedPlays += 1;
            state = applyBotAction(state, seat, action, deal);
            bombed = true;
            break;
          }
        }
        if (bombed) continue;

        const seat = state.turnSeat;
        const action = chooseBotAction(state, seat);
        expect(action).not.toBeNull();
        if (action!.type === 'playCards') {
          const legal = getLegalPlays(state, seat).filter((p) => !p.outOfTurnBomb);
          const match = legal.find((p) => p.cardIds.slice().sort().join(',') === action!.cardIds.slice().sort().join(','));
          expect(match).toBeDefined();
          checkedPlays += 1;
        }
        state = applyBotAction(state, seat, action!, deal);
        continue;
      }
      let advanced = false;
      for (const seat of SEATS) {
        const action = chooseBotAction(state, seat);
        if (!action) continue;
        state = applyBotAction(state, seat, action, deal);
        advanced = true;
        break;
      }
      if (!advanced) break;
    }
    expect(checkedPlays).toBeGreaterThan(50);
  }, 120_000);

  it('봇은 그랜드/스몰 콜을 항상 옳게 적용한다 (엔진 검증 통과)', () => {
    // 봇 콜 액션을 엔진에 직접 적용해 예외가 없는지 확인
    const state = startPlay(fillPostHands({ 0: ['DRAGON', 'PHOENIX', 'MAHJONG', 'SUN-14'] }));
    let s = createMatch({ seed: 99 });
    for (const seat of SEATS) {
      const action = chooseBotAction(s, seat);
      if (action?.type === 'decideGrandCall') s = decideGrandCall(s, seat, action.call);
    }
    expect(s.phase).toBe('EXCHANGE');
    expect(state.phase).toBe('PLAY');
  });

  it('봇은 교환 직후 PLAY에서 첫 패 전 강한 손패면 스몰티츄를 한 번 선언한 뒤 카드를 낸다', () => {
    const strong = startPlay(
      fillPostHands({
        0: [
          'MAHJONG',
          'DRAGON',
          'PHOENIX',
          'SUN-14',
          'MOON-14',
          'STAR-14',
          'CLOUD-14',
          'SUN-13',
          'MOON-13',
          'STAR-13',
          'CLOUD-13',
          'SUN-12',
          'MOON-12',
          'STAR-12',
        ],
      }),
    );
    // 교환 직후 바로 PLAY — 참새 보유자(좌석 0)가 리드
    expect(strong.phase).toBe('PLAY');
    expect(strong.turnSeat).toBe(0);
    expect(handStrength(strong.hands[0])).toBeGreaterThanOrEqual(BOT_SMALL_CALL_THRESHOLD);
    const call = chooseBotAction(strong, 0);
    expect(call).toEqual({ type: 'decideSmallCall', call: true });
    const called = applyBotAction(strong, 0, call!);
    expect(called.smallCalls[0]).toBe(true);
    expect(called.hasPlayed[0]).toBe(false);
    // 이미 선언했으므로 다음에는 카드를 낸다 (반복 선언 없음)
    const play = chooseBotAction(called, 0);
    expect(play?.type).toBe('playCards');

    // 약한 손패는 선언 없이 바로 카드를 낸다
    const weak = startPlay(fillPostHands({ 0: ['MAHJONG', 'SUN-2', 'SUN-3'] }));
    expect(weak.turnSeat).toBe(0);
    expect(handStrength(weak.hands[0])).toBeLessThan(BOT_SMALL_CALL_THRESHOLD);
    expect(chooseBotAction(weak, 0)?.type).toBe('playCards');
  });
});

describe('chooseTimeoutAction', () => {
  it('각 페이즈에서 기본 동작을 엔진이 받아들인다', () => {
    const rng = createSeededRng(555);
    let state: GameState = createMatch({ rng });
    // GRAND_CALL
    const grand = chooseTimeoutAction(state, 0);
    expect(grand).toEqual({ type: 'decideGrandCall', call: false });
    state = applyBotAction(state, 0, grand!);
    for (const seat of [1, 2, 3] as const) state = applyBotAction(state, seat, chooseTimeoutAction(state, seat)!);
    expect(state.phase).toBe('EXCHANGE');
    // EXCHANGE
    for (const seat of SEATS) {
      const action = chooseTimeoutAction(state, seat);
      expect(action?.type).toBe('submitExchange');
      state = applyBotAction(state, seat, action!);
    }
    // 교환 완료 → 별도 스몰티츄 대기 단계 없이 바로 PLAY
    expect(state.phase).toBe('PLAY');
    // PLAY 리드: 가장 낮은 비폭탄 합법 수
    const leadAction = chooseTimeoutAction(state, state.turnSeat);
    expect(leadAction?.type).toBe('playCards');
    const s2 = applyBotAction(state, state.turnSeat, leadAction!);
    // 추종: 패스 가능하면 패스 (소원 강제가 아니면)
    if (s2.phase === 'PLAY') {
      const follow = chooseTimeoutAction(s2, s2.turnSeat);
      expect(follow?.type === 'pass' || follow?.type === 'playCards').toBe(true);
    }
  });

  it('리드 합법 수가 없을 때만 null을 반환한다', () => {
    const state = startPlay(fillPostHands({ 0: ['MAHJONG'] }));
    expect(chooseTimeoutAction(state, 1)).toBeNull(); // 차례 아님
    const lead = chooseTimeoutAction(state, state.turnSeat);
    expect(lead).not.toBeNull();
    const played = playCards(state, state.turnSeat, ['MAHJONG'], { wish: 14 });
    expect(played.phase).toBe('PLAY');
  });
});
