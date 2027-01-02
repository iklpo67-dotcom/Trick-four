import {
  type Card,
  type ExchangePick,
  type GameState,
  type Seat,
  SEATS,
  cardsPoints,
  createDeck,
  createMatch,
  decideGrandCall,
  decideSmallCall,
  getCardById,
  isDog,
  submitExchange,
  teamOf,
  playCards,
  pass,
  chooseDragonGift,
} from '../src';

/** 카드 ID 목록을 Card 객체로 변환 */
export function C(...ids: string[]): Card[] {
  return ids.map((id) => {
    const card = getCardById(id);
    if (!card) throw new Error(`unknown card id: ${id}`);
    return card;
  });
}

export const MAHJONG = 'MAHJONG';
export const DOG = 'DOG';
export const PHOENIX = 'PHOENIX';
export const DRAGON = 'DRAGON';

/** 좌석별 카드 ID 목록(14장씩)을 실제 딜 순서(8장 라운드로빈 → 6장 라운드로빈)로 배열한 덱으로 변환 */
export function deckFromHands(hands: readonly string[][]): Card[] {
  if (hands.length !== 4) throw new Error('hands must have 4 seats');
  const resolved = hands.map((ids) => C(...ids));
  const seen = new Set<string>();
  for (const hand of resolved) {
    if (hand.length !== 14) throw new Error('each hand must have 14 cards');
    for (const card of hand) {
      if (seen.has(card.id)) throw new Error(`duplicate card in hands: ${card.id}`);
      seen.add(card.id);
    }
  }
  if (seen.size !== 56) throw new Error(`hands must cover all 56 cards (got ${seen.size})`);
  const deck: Card[] = [];
  for (let i = 0; i < 8; i += 1) for (const s of SEATS) deck.push(resolved[s]![i]!);
  for (let i = 8; i < 14; i += 1) for (const s of SEATS) deck.push(resolved[s]![i]!);
  return deck;
}

export interface PlayScenarioOptions {
  grandCalls?: [boolean, boolean, boolean, boolean];
  smallCalls?: [boolean, boolean, boolean, boolean];
  targetScore?: number;
}

/**
 * "교환 이후 손패(postHands: 좌석별 14장)"를 지정하면
 * 그 손패가 나오도록 교환 전 손패와 교환 선택을 역산해 PLAY 단계까지 진행한 상태를 돌려준다.
 * postHands는 덱 56장을 정확히 나눠 가져야 한다 (fillPostHands 헬퍼 사용 가능).
 */
export function startPlay(
  postHands: readonly string[][],
  options: PlayScenarioOptions = {},
): GameState {
  if (postHands.length !== 4) throw new Error('postHands must have 4 seats');
  const D = postHands.map((ids) => C(...ids));
  const seen = new Set<string>();
  for (const hand of D) {
    if (hand.length !== 14) throw new Error('each post hand must have 14 cards');
    for (const card of hand) {
      if (seen.has(card.id)) throw new Error(`duplicate card in postHands: ${card.id}`);
      seen.add(card.id);
    }
  }
  if (seen.size !== 56) throw new Error(`postHands must cover all 56 cards (got ${seen.size})`);

  // 각 좌석이 "받은 카드" 3장 = postHand의 마지막 3장
  const receivedIds = D.map((hand) => hand.slice(-3).map((card) => card.id));
  // 교환 채널: seat t → toNext: R[t+1][0], toPartner: R[t+2][1], toPrevious: R[t+3][2]
  const picks: ExchangePick[] = [];
  for (let t = 0; t < 4; t += 1) {
    picks.push({
      toNext: receivedIds[(t + 1) % 4]![0]!,
      toPartner: receivedIds[(t + 2) % 4]![1]!,
      toPrevious: receivedIds[(t + 3) % 4]![2]!,
    });
  }
  // 교환 전 손패 P[t] = (post에서 받은 3장 제외) + (t가 보낸 3장)
  const preIds: string[][] = [];
  for (let t = 0; t < 4; t += 1) {
    const kept = postHands[t]!.slice(0, 11);
    preIds.push([...kept, picks[t]!.toNext, picks[t]!.toPartner, picks[t]!.toPrevious]);
  }
  const preCheck = new Set(preIds.flat());
  if (preCheck.size !== 56) throw new Error('scenario pre-hands construction failed');

  let state = createMatch({ deck: deckFromHands(preIds), targetScore: options.targetScore ?? 1000 });
  const grand = options.grandCalls ?? [false, false, false, false];
  for (const seat of SEATS) state = decideGrandCall(state, seat, grand[seat]!);
  for (const seat of SEATS) state = submitExchange(state, seat, picks[seat]!);
  if (state.phase !== 'PLAY') throw new Error(`scenario did not reach PLAY (phase=${state.phase})`);
  // 교환 직후 바로 PLAY로 진입한다 — 스몰티츄는 PLAY에서 첫 패 전에 true로 선언한다.
  const small = options.smallCalls ?? [false, false, false, false];
  for (const seat of SEATS) if (small[seat]) state = decideSmallCall(state, seat, true);
  return state;
}

/**
 * 일부 좌석의 카드만 지정하면 나머지 카드를 덱 순서대로 채워 4좌석 × 14장을 완성한다.
 * 지정한 좌석의 카드는 postHand의 앞쪽부터 배치된다.
 */
export function fillPostHands(spec: Partial<Record<Seat, string[]>>): string[][] {
  const used = new Set<string>();
  for (const seat of SEATS) {
    for (const id of spec[seat] ?? []) {
      if (used.has(id)) throw new Error(`duplicate card in spec: ${id}`);
      if (!getCardById(id)) throw new Error(`unknown card in spec: ${id}`);
      used.add(id);
    }
  }
  const rest = createDeck()
    .map((card) => card.id)
    .filter((id) => !used.has(id));
  const hands: string[][] = [[], [], [], []];
  for (const seat of SEATS) {
    hands[seat] = [...(spec[seat] ?? [])];
    if (hands[seat]!.length > 14) throw new Error(`seat ${seat} has more than 14 cards`);
  }
  for (const seat of SEATS) {
    while (hands[seat]!.length < 14) hands[seat]!.push(rest.shift()!);
  }
  if (rest.length !== 0) throw new Error('fillPostHands overflow');
  return hands;
}

/** 리더가 카드를 내고, 다른 활성 플레이어 전원이 패스하게 해 트릭을 정리한다. */
export function leadAndPassAll(state: GameState, leader: Seat, cardIds: readonly string[]): GameState {
  let s = playCards(state, leader, cardIds);
  if (s.phase === 'PLAY' && s.currentPlay !== null && s.currentPlay.seat === leader) {
    const need = SEATS.filter((x) => s.hands[x].length > 0 && x !== leader).length;
    for (let i = 0; i < need; i += 1) {
      if (s.phase !== 'PLAY') break;
      s = pass(s, s.turnSeat);
    }
  }
  if (s.phase === 'DRAGON_GIFT') {
    const dragonSeat = s.pendingDragonGift!.seat;
    const target = SEATS.find((x) => teamOf(x) !== teamOf(dragonSeat))!;
    s = chooseDragonGift(s, dragonSeat, target);
  }
  return s;
}

/**
 * 해당 좌석이 리드한 상태에서, 카드를 하나씩 내고 모두 패스하게 해 손패를 모두 털어낸다.
 * (개는 리드로 내지 않는다 — 마지막 카드라면 남은 채로 멈춘다.)
 */
export function playOutSeat(state: GameState, seat: Seat): GameState {
  let s = state;
  let guard = 0;
  while (s.phase === 'PLAY' && s.hands[seat].length > 0) {
    if (s.turnSeat !== seat || s.currentPlay !== null) {
      throw new Error(`playOutSeat: seat ${seat} is not leading (turn=${s.turnSeat}, phase=${s.phase})`);
    }
    const card = s.hands[seat].find((c) => !isDog(c));
    if (!card) throw new Error('playOutSeat: only the dog is left');
    s = leadAndPassAll(s, seat, [card.id]);
    guard += 1;
    if (guard > 20) throw new Error('playOutSeat loop guard hit');
  }
  return s;
}

export { cardsPoints };
