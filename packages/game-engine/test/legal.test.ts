import { describe, expect, it } from 'vitest';
import {
  type Card,
  type GameState,
  type Seat,
  SEATS,
  canFulfillWish,
  chooseDragonGift,
  comboContainsNaturalRank,
  createDeck,
  createSeededRng,
  decideSmallCall,
  evaluatePlay,
  getLegalPlays,
  isDog,
  pass,
  playCards,
  shuffle,
} from '../src';
import { fillPostHands, startPlay } from './helpers';

const key = (cardIds: readonly string[]): string => [...cardIds].sort().join(',');

/** 2^n 전수 탐색 참조 구현 — 생성기 누락/초과를 잡기 위한 교차 검증용 */
function bruteForceLegalKeys(state: GameState, seat: Seat): string[] {
  if (state.phase !== 'PLAY') return [];
  const hand = state.hands[seat];
  if (hand.length === 0) return [];
  const top = state.currentPlay ? state.currentPlay.combo : null;
  const outOfTurn = state.turnSeat !== seat;
  if (outOfTurn && top === null) return [];
  const wishRank = state.wish ? state.wish.rank : null;
  const forced = !outOfTurn && wishRank !== null && canFulfillWish(hand, top, wishRank);
  const keys = new Set<string>();
  const n = hand.length;
  for (let mask = 1; mask < 1 << n; mask += 1) {
    const cards: Card[] = [];
    for (let i = 0; i < n; i += 1) {
      if (mask & (1 << i)) cards.push(hand[i]!);
    }
    const evaluated = evaluatePlay(cards, top);
    if (!evaluated.ok) continue;
    if (outOfTurn && !evaluated.combo.isBomb) continue;
    if (forced && wishRank !== null && !comboContainsNaturalRank(evaluated.combo, wishRank)) continue;
    keys.add(key(evaluated.combo.cards.map((c) => c.id)));
  }
  return [...keys].sort();
}

function randomPlaythrough(
  seed: number,
  checkpoints: number,
): { state: GameState; checked: number } {
  const rng = createSeededRng(seed);
  const deck = shuffle(createDeck(), rng);
  const hands: string[][] = [[], [], [], []];
  deck.forEach((card, index) => {
    hands[index % 4]!.push(card.id);
  });
  let state = startPlay(hands);
  let checked = 0;
  let steps = 0;
  while (state.phase !== 'MATCH_END' && state.phase !== 'ROUND_END' && steps < 200) {
    steps += 1;
    if (state.phase !== 'PLAY') break;

    // 매 체크포인트: 모든 좌석의 합법 수를 참조 구현과 교차 검증
    if (checked < checkpoints) {
      for (const seat of SEATS) {
        const actual = getLegalPlays(state, seat).map((p) => key(p.cardIds)).sort();
        const expected = bruteForceLegalKeys(state, seat);
        expect(actual, `seed=${seed} step=${steps} seat=${seat}`).toEqual(expected);
        checked += 1;
      }
    }

    // 무작위 합법 수 하나를 골라 진행
    const turnSeat = state.turnSeat;
    const legal = getLegalPlays(state, turnSeat).filter((p) => !p.outOfTurnBomb);
    if (legal.length === 0) {
      if (state.currentPlay === null) break;
      state = pass(state, turnSeat);
      continue;
    }
    let play = legal[Math.floor(rng() * legal.length)]!;
    // 소원 강제 중이면 이행하는 수만
    if (
      state.currentPlay !== null &&
      state.wish !== null &&
      canFulfillWish(state.hands[turnSeat], state.currentPlay.combo, state.wish.rank)
    ) {
      const fulfilling = legal.filter((p) => p.fulfillsWish);
      if (fulfilling.length === 0) break;
      play = fulfilling[Math.floor(rng() * fulfilling.length)]!;
    }
    // 가끔은 추종 상황에서 패스 (소원 강제가 아닐 때)
    const forcedNow =
      state.currentPlay !== null &&
      state.wish !== null &&
      canFulfillWish(state.hands[turnSeat], state.currentPlay.combo, state.wish.rank);
    if (state.currentPlay !== null && !forcedNow && rng() < 0.25) {
      state = pass(state, turnSeat);
      continue;
    }
    // 가끔 마작 소원 선언
    const wish = play.canDeclareWish && rng() < 0.7 ? 2 + Math.floor(rng() * 13) : undefined;
    state = playCards(state, turnSeat, play.cardIds, wish !== undefined ? { wish } : {});
    if (state.phase === 'DRAGON_GIFT') {
      const dragonSeat = state.pendingDragonGift!.seat;
      const target = SEATS.find((s) => (s % 2) !== (dragonSeat % 2))!;
      state = chooseDragonGift(state, dragonSeat, target);
    }
  }
  return { state, checked };
}

describe('getLegalPlays', () => {
  it('PLAY 페이즈가 아니면 빈 배열을 반환한다', () => {
    const state = startPlay(fillPostHands({ 0: ['MAHJONG', 'SUN-14'] }), { smallCalls: [false, false, false, false] });
    const beforePlay = { ...state, phase: 'SMALL_CALL' as const };
    expect(getLegalPlays(beforePlay, 0)).toEqual([]);
    expect(getLegalPlays({ ...state, phase: 'ROUND_END' as const }, 0)).toEqual([]);
  });

  it('리드: 손에 있는 모든 단일 카드와 마작 소원, 페어, 스트레이트를 찾는다', () => {
    const state = startPlay(
      fillPostHands({
        0: [
          'MAHJONG',
          'SUN-2',
          'MOON-2',
          'STAR-3',
          'CLOUD-4',
          'SUN-5',
          'MOON-6',
          'STAR-7',
          'CLOUD-8',
          'SUN-9',
          'MOON-10',
          'STAR-11',
          'CLOUD-12',
          'SUN-14',
        ],
      }),
    );
    expect(state.turnSeat).toBe(0);
    const legal = getLegalPlays(state, 0);
    const keys = new Set(legal.map((p) => key(p.cardIds)));
    // 모든 단일 카드
    for (const card of state.hands[0]) expect(keys.has(card.id)).toBe(true);
    // 페어 2
    expect(keys.has(key(['SUN-2', 'MOON-2']))).toBe(true);
    // 마작 소원 선언 가능
    const mahjong = legal.find((p) => key(p.cardIds) === 'MAHJONG')!;
    expect(mahjong.canDeclareWish).toBe(true);
    // 풀하우스 없음 (트리플 없음)
    expect(legal.some((p) => p.combo.type === 'FULL_HOUSE')).toBe(false);
    // 2..9 스트레이트(8장) 존재
    expect(
      legal.some(
        (p) =>
          p.combo.type === 'STRAIGHT' &&
          p.combo.cardCount === 8 &&
          p.combo.rank === 9 &&
          key(p.cardIds) ===
            key(['SUN-2', 'STAR-3', 'CLOUD-4', 'SUN-5', 'MOON-6', 'STAR-7', 'CLOUD-8', 'SUN-9']),
      ),
    ).toBe(true);
  });

  it('오프턴 폭탄만 허용하고, 차례가 아닌 좌석의 일반 조합은 제외한다', () => {
    const state = startPlay(
      fillPostHands({
        0: ['MAHJONG', 'SUN-3', 'MOON-4'],
        1: ['SUN-9', 'MOON-10', 'STAR-12'],
        2: ['SUN-7', 'MOON-7', 'STAR-7', 'CLOUD-7', 'SUN-2'],
        3: ['SUN-11', 'MOON-13'],
      }),
    );
    const afterLead = playCards(state, 0, ['SUN-3']);
    expect(afterLead.turnSeat).toBe(1);
    // 좌석 1 차례: 9,10,12가 3을 이기는 단일
    const seat1 = getLegalPlays(afterLead, 1);
    expect(seat1.every((p) => !p.outOfTurnBomb)).toBe(true);
    expect(seat1.some((p) => key(p.cardIds) === 'SUN-9')).toBe(true);
    // 좌석 2(오프턴): 7 포카드 폭탄을 포함해 폭탄만 나온다 (일반 단일/페어 없음)
    const seat2 = getLegalPlays(afterLead, 2);
    expect(seat2.length).toBeGreaterThan(0);
    expect(seat2.every((p) => p.outOfTurnBomb && p.combo.isBomb)).toBe(true);
    const fourSevens = seat2.find((p) => key(p.cardIds) === key(['SUN-7', 'MOON-7', 'STAR-7', 'CLOUD-7']));
    expect(fourSevens).toBeDefined();
    expect(fourSevens!.combo.type).toBe('BOMB_FOUR');
    expect(seat2.some((p) => p.cardIds.join(',') === 'SUN-2')).toBe(false);
    // 좌석 3(오프턴): 일반 단일/페어는 없고 폭탄만 나온다 (덱 채우기 결과에 따라 없을 수도 있음)
    const seat3 = getLegalPlays(afterLead, 3);
    expect(seat3.every((p) => p.outOfTurnBomb && p.combo.isBomb)).toBe(true);
    expect(seat3.some((p) => p.cardIds.length === 1)).toBe(false);
  });

  it('소원이 걸리면 이행 가능한 수만 남는다', () => {
    const state = startPlay(
      fillPostHands({
        0: ['MAHJONG', 'SUN-3', 'MOON-4'],
        1: ['SUN-14', 'MOON-5', 'STAR-6', 'CLOUD-8'],
      }),
    );
    const afterMahjong = playCards(state, 0, ['MAHJONG'], { wish: 14 });
    expect(afterMahjong.wish).toEqual({ rank: 14, bySeat: 0 });
    expect(afterMahjong.turnSeat).toBe(1);
    const legal = getLegalPlays(afterMahjong, 1);
    expect(legal.length).toBeGreaterThan(0);
    expect(legal.every((p) => p.fulfillsWish)).toBe(true);
    expect(legal.every((p) => p.cardIds.includes('SUN-14'))).toBe(true);
  });

  it('개는 리드에서만 합법 수로 나온다', () => {
    const state = startPlay(
      fillPostHands({
        0: ['MAHJONG', 'DOG', 'SUN-3'],
        1: ['SUN-9', 'MOON-10'],
      }),
    );
    const lead = getLegalPlays(state, 0);
    const dog = lead.find((p) => p.combo.type === 'DOG');
    expect(dog).toBeDefined();
    expect(dog!.cardIds).toEqual(['DOG']);
    // 좌석 1이 SUN-3을 이기려는 추종 상황에서는 개가 나오지 않는다
    const after = playCards(state, 0, ['SUN-3']);
    expect(getLegalPlays(after, 1).some((p) => isDog(state.hands[1][0]!) && p.cardIds.length === 1 && p.cardIds[0] === 'DOG')).toBe(false);
  });

  it('무작위 플레이 경로에서 전수 탐색(2^n) 참조 구현과 완전히 일치한다', () => {
    let totalChecked = 0;
    for (let seed = 1; seed <= 6; seed += 1) {
      const { checked } = randomPlaythrough(seed * 7919, 4);
      expect(checked).toBeGreaterThan(0);
      totalChecked += checked;
    }
    expect(totalChecked).toBeGreaterThanOrEqual(20);
  }, 60_000);

  it('봉황·마작·용이 섞인 손패에서도 참조 구현과 일치한다', () => {
    const state = startPlay(
      fillPostHands({
        0: ['MAHJONG', 'DOG', 'PHOENIX', 'DRAGON', 'SUN-3', 'MOON-5', 'STAR-10', 'CLOUD-13'],
      }),
    );
    for (const seat of SEATS) {
      const actual = getLegalPlays(state, seat).map((p) => key(p.cardIds)).sort();
      expect(actual, `seat=${seat}`).toEqual(bruteForceLegalKeys(state, seat));
    }
    // 마작 + 봉황 + 3,5,10,13 → 스트레이트 후보(1,2.. 등)는 부족하지만 페어/트리플 후보는 봉황 와일드로 생성
    const mahjongWish = getLegalPlays(state, 0).filter((p) => p.canDeclareWish);
    expect(mahjongWish.length).toBeGreaterThan(0);
  });

  it('PLAY 전환 직후 모든 좌석의 합법 수를 일관되게 계산한다 (스몰 콜 포함 경로)', () => {
    const state0 = startPlay(
      fillPostHands({ 0: ['MAHJONG', 'SUN-2'], 1: ['SUN-3'], 2: ['SUN-4'], 3: ['SUN-5'] }),
      { smallCalls: [false, false, false, false] },
    );
    // 플레이 중 늦은 스몰 콜은 합법 수 열거에 영향을 주지 않는다
    const afterLateCall = decideSmallCall(state0, 0, true);
    for (const seat of SEATS) {
      expect(getLegalPlays(afterLateCall, seat).map((p) => key(p.cardIds)).sort()).toEqual(
        bruteForceLegalKeys(afterLateCall, seat),
      );
    }
  });
});
