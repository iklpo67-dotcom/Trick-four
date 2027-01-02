/**
 * 기본 휴리스틱 AI 봇 (트릭포 / TrickFour)
 *
 * 서버의 빈 자리 충원, 연결 끊김/타임아웃 시 대리 플레이, 매칭 봇,
 * 그리고 전체 봇 매치 시뮬레이션 테스트에 쓰인다.
 *
 * 모든 결정은 합법 수(getLegalPlays) 안에서만 고르며, 최종 판정은 항상
 * 서버가 엔진 순수 함수(playCards 등)로 다시 검증한다.
 *
 * - 라지티츄(그랜드 콜): 카드 가치 합이 높은 매우 강한 8장 손패에서만 선언
 * - 교환: 파트너에게 가장 좋은 카드 1장, 상대 둘에게 지키기 가장 덜 중요한 카드 2장
 * - 스몰티츄(스몰 콜): 교환 후 14장 손패가 충분히 강하면 첫 패를 내기 전에 선언
 * - 리드: 낮고 점수 없는 조합 선호(마작 리드 시 소원 선언), 폭탄/용 리드 회피
 * - 추종: 파트너가 이기고 있으면 패스, 아니면 가장 싸게 이기는 수
 * - 폭탄: 상대가 콜했거나 트릭에 점수가 크거나 상대가 곧 아웃할 때만 사용
 * - 용 양도: 남은 카드가 많은 상대에게 양도
 */

import { type Card, cardPoints, cardsPoints } from './cards.js';
import { bombStrength, canFulfillWish, type Combo } from './combos.js';
import {
  type DealOptions,
  type ExchangePick,
  type GameState,
  beginNextRound,
  chooseDragonGift,
  decideGrandCall,
  decideSmallCall,
  pass,
  playCards,
  submitExchange,
} from './game.js';
import { getLegalPlays, type LegalPlay } from './legal.js';
import { SEATS, partnerOf, teamOf, type Seat } from './seats.js';

export type BotAction =
  | { type: 'decideGrandCall'; call: boolean }
  | { type: 'submitExchange'; pick: ExchangePick }
  | { type: 'decideSmallCall'; call: boolean }
  | { type: 'playCards'; cardIds: string[]; wish?: number }
  | { type: 'pass' }
  | { type: 'chooseDragonGift'; targetSeat: Seat }
  | { type: 'beginNextRound' };

export interface BotOptions {
  /** 라지티츄 선언 허용 (기본 true, 매우 보수적 기준) */
  callGrand?: boolean;
  /** 스몰티츄 선언 허용 (기본 true) */
  callSmall?: boolean;
  /** 차례가 아닐 때 오프턴 폭탄 사용 (기본 true, 상대 위협 시에만) */
  outOfTurnBomb?: boolean;
  /** ROUND_END에서 beginNextRound 액션을 반환할지 (서버 자동 진행용, 기본 false) */
  beginNextRound?: boolean;
}

export const BOT_GRAND_CALL_THRESHOLD = 2.0;
export const BOT_SMALL_CALL_THRESHOLD = 2.15;
export const BOT_DEFAULT_OPTIONS: Required<BotOptions> = {
  callGrand: true,
  callSmall: true,
  outOfTurnBomb: true,
  beginNextRound: false,
};

/** 카드를 "지키는" 가치 (콜 판단·교환·리드 비용에 공통 사용) */
export function cardKeepValue(card: Card): number {
  if (card.kind === 'special') {
    switch (card.special) {
      case 'DRAGON':
        return 1.1;
      case 'PHOENIX':
        return 0.8;
      case 'MAHJONG':
        return 0.4;
      case 'DOG':
        return 0.15;
    }
  }
  switch (card.rank) {
    case 14:
      return 0.45;
    case 13:
      return 0.2;
    case 12:
      return 0.1;
    case 11:
      return 0.05;
    case 10:
      return 0.05;
    case 5:
      return 0.05;
    default:
      return 0;
  }
}

/** 손패 강도 (콜 판단용). 특수 카드·상위 랭크·중복 랭크에 가점. */
export function handStrength(hand: readonly Card[]): number {
  let score = 0;
  const counts = new Map<number, number>();
  for (const card of hand) {
    score += cardKeepValue(card);
    if (card.kind === 'normal') counts.set(card.rank, (counts.get(card.rank) ?? 0) + 1);
  }
  for (const [rank, count] of counts) {
    if (count < 2) continue;
    score += (rank >= 10 ? 0.1 : 0.04) * (count - 1);
  }
  return score;
}

function chooseExchange(state: GameState, seat: Seat): ExchangePick {
  const hand = state.hands[seat];
  const sorted = [...hand].sort((a, b) => cardKeepValue(a) - cardKeepValue(b) || a.id.localeCompare(b.id));
  const toPartner = sorted[sorted.length - 1]!;
  const rest = sorted.slice(0, -1);
  // 점수 카드(5/10/K)를 상대에게 주는 것은 조금 꺼리고, 같은 가치면 낮은 랭크를 먼저 준다
  const giveCost = (card: Card): number =>
    cardKeepValue(card) +
    (cardPoints(card) > 0 ? 0.03 : 0) +
    (card.kind === 'normal' ? card.rank * 0.002 : 0);
  rest.sort((a, b) => giveCost(a) - giveCost(b) || a.id.localeCompare(b.id));
  const toNext = rest[0]!;
  const toPrevious = rest[1]!;
  return { toNext: toNext.id, toPartner: toPartner.id, toPrevious: toPrevious.id };
}

/** 마작을 낼 때 선언할 소원 랭크: 내 남은 손패에 없는 가장 높은 랭크를 노린다. */
export function chooseWish(remainingHand: readonly Card[]): number {
  const counts = new Map<number, number>();
  for (const card of remainingHand) {
    if (card.kind === 'normal') counts.set(card.rank, (counts.get(card.rank) ?? 0) + 1);
  }
  for (let rank = 14; rank >= 2; rank -= 1) {
    if (!counts.has(rank)) return rank;
  }
  let bestRank = 14;
  let bestCount = Number.POSITIVE_INFINITY;
  for (let rank = 14; rank >= 2; rank -= 1) {
    const count = counts.get(rank) ?? 0;
    if (count < bestCount) {
      bestCount = count;
      bestRank = rank;
    }
  }
  return bestRank;
}

function chooseMin(plays: readonly LegalPlay[], cost: (play: LegalPlay) => number): LegalPlay {
  let best = plays[0]!;
  let bestCost = cost(best);
  for (let i = 1; i < plays.length; i += 1) {
    const play = plays[i]!;
    const c = cost(play);
    if (c < bestCost || (c === bestCost && play.cardIds.join(',') < best.cardIds.join(','))) {
      best = play;
      bestCost = c;
    }
  }
  return best;
}

function playActionFor(play: LegalPlay, hand: readonly Card[]): BotAction {
  if (!play.canDeclareWish) {
    return { type: 'playCards', cardIds: play.cardIds.slice() };
  }
  const playedIds = new Set(play.cardIds);
  const remaining = hand.filter((card) => !playedIds.has(card.id));
  return { type: 'playCards', cardIds: play.cardIds.slice(), wish: chooseWish(remaining) };
}

function leadCost(play: LegalPlay): number {
  const combo = play.combo;
  let cost = combo.rank;
  switch (combo.type) {
    case 'SINGLE':
      break;
    case 'PAIR':
      cost -= 0.5;
      break;
    case 'TRIPLE':
      cost -= 1;
      break;
    case 'FULL_HOUSE':
      cost -= 2;
      break;
    case 'STRAIGHT':
    case 'PAIR_SEQUENCE':
      cost -= 3;
      break;
    case 'DOG':
      cost = 4;
      break;
    default:
      cost += 500; // 폭탄은 리드로 내지 않는다
  }
  cost += Math.max(0, cardsPoints(combo.cards)) * 0.4;
  for (const card of combo.cards) {
    if (card.kind !== 'special') continue;
    if (card.special === 'DRAGON') cost += 30;
    if (card.special === 'PHOENIX' && combo.type === 'SINGLE') cost += 8;
    if (card.special === 'MAHJONG' && combo.type === 'SINGLE') cost -= 1.5;
  }
  if (combo.isBomb) cost += 500;
  return cost;
}

function followCost(play: LegalPlay): number {
  const combo = play.combo;
  let cost = combo.rank - combo.cardCount * 0.2;
  cost += Math.max(0, cardsPoints(combo.cards)) * 0.25;
  for (const card of combo.cards) {
    if (card.kind !== 'special') continue;
    if (card.special === 'DRAGON') cost += 40;
    if (card.special === 'PHOENIX' && combo.type === 'SINGLE') cost += 8;
  }
  if (combo.isBomb) cost += 100;
  return cost;
}

function chooseGiftTarget(state: GameState, seat: Seat): Seat {
  const opponents = SEATS.filter((s) => teamOf(s) !== teamOf(seat));
  let best = opponents[0]!;
  let bestCount = -1;
  for (const s of opponents) {
    const count = state.hands[s].length;
    if (count > bestCount) {
      bestCount = count;
      best = s;
    }
  }
  return best;
}

function choosePlay(state: GameState, seat: Seat, options: Required<BotOptions>): BotAction | null {
  const hand = state.hands[seat];
  const top = state.currentPlay;
  const isTurn = state.turnSeat === seat;

  if (!isTurn) {
    // 오프턴 폭탄: 상대가 콜했거나 곧 아웃할 위협이 있을 때만
    if (!top || !options.outOfTurnBomb) return null;
    const topSeat = top.seat;
    if (teamOf(topSeat) === teamOf(seat)) return null;
    const threat =
      state.hands[topSeat].length <= 2 || state.grandCalls[topSeat] || state.smallCalls[topSeat];
    if (!threat) return null;
    const bombs = getLegalPlays(state, seat).filter((play) => play.outOfTurnBomb && play.combo.isBomb);
    if (bombs.length === 0) return null;
    const best = chooseMin(bombs, (play) => bombStrength(play.combo));
    return playActionFor(best, hand);
  }

  const legal = getLegalPlays(state, seat).filter((play) => !play.outOfTurnBomb);
  if (legal.length === 0) {
    return top !== null ? { type: 'pass' } : null;
  }

  // 한 번에 손패를 다 털 수 있으면 최우선
  const finishing = legal.filter((play) => play.combo.cardCount === hand.length);
  if (finishing.length > 0) {
    const best = chooseMin(finishing, (play) => (play.combo.isBomb ? 100 : 0) + play.combo.rank);
    return playActionFor(best, hand);
  }

  if (top === null) {
    const nonBomb = legal.filter((play) => !play.combo.isBomb);
    const pool = nonBomb.length > 0 ? nonBomb : legal;
    return playActionFor(chooseMin(pool, leadCost), hand);
  }

  // 추종
  const topSeat = top.seat;
  const partnerWinning = teamOf(topSeat) === teamOf(seat);
  const topCombo: Combo = top.combo;
  const wishForced =
    state.wish !== null && canFulfillWish(hand, topCombo, state.wish.rank);
  const canPass = !wishForced;

  if (partnerWinning && canPass) return { type: 'pass' };

  const nonBomb = legal.filter((play) => !play.combo.isBomb);
  if (nonBomb.length > 0) {
    return playActionFor(chooseMin(nonBomb, followCost), hand);
  }

  // 폭탄만 있는 경우
  if (!canPass) {
    return playActionFor(chooseMin(legal, (play) => bombStrength(play.combo)), hand);
  }
  const opponentCalled = state.grandCalls[topSeat] || state.smallCalls[topSeat];
  const topPoints = cardsPoints(topCombo.cards);
  const opponentHand = state.hands[topSeat].length;
  const wantBomb = opponentCalled || opponentHand <= 3 || topPoints >= 15 || hand.length <= 4;
  if (wantBomb) {
    return playActionFor(chooseMin(legal, (play) => bombStrength(play.combo)), hand);
  }
  return { type: 'pass' };
}

/**
 * 현재 상태에서 해당 좌석(봇)이 해야 할 결정을 반환한다.
 * 결정할 것이 없으면(차례 대기, 이미 결정, MATCH_END 등) null.
 */
export function chooseBotAction(
  state: GameState,
  seat: Seat,
  options: BotOptions = {},
): BotAction | null {
  const opts: Required<BotOptions> = { ...BOT_DEFAULT_OPTIONS, ...options };
  switch (state.phase) {
    case 'GRAND_CALL': {
      if (state.grandDecided[seat]) return null;
      const call = opts.callGrand && handStrength(state.hands[seat]) >= BOT_GRAND_CALL_THRESHOLD;
      return { type: 'decideGrandCall', call };
    }
    case 'EXCHANGE': {
      if (state.exchangePicks[seat] !== null) return null;
      return { type: 'submitExchange', pick: chooseExchange(state, seat) };
    }
    case 'SMALL_CALL': {
      if (state.smallDecided[seat]) return null;
      const call =
        opts.callSmall &&
        !state.grandCalls[seat] &&
        handStrength(state.hands[seat]) >= BOT_SMALL_CALL_THRESHOLD;
      return { type: 'decideSmallCall', call };
    }
    case 'PLAY': {
      // 교환 직후 PLAY로 바로 진입하므로, 자기 차례가 왔는데 아직 첫 카드를 내지 않았고
      // 손패가 충분히 강하면 먼저 스몰티츄를 한 번 선언하고 카드를 낸다.
      // (smallCalls가 true가 되면 다시 선언하지 않으므로 반복·무한 루프는 없다)
      if (
        state.turnSeat === seat &&
        opts.callSmall &&
        !state.hasPlayed[seat] &&
        !state.smallCalls[seat] &&
        !state.grandCalls[seat] &&
        handStrength(state.hands[seat]) >= BOT_SMALL_CALL_THRESHOLD
      ) {
        return { type: 'decideSmallCall', call: true };
      }
      return choosePlay(state, seat, opts);
    }
    case 'DRAGON_GIFT': {
      if (state.pendingDragonGift === null || state.pendingDragonGift.seat !== seat) return null;
      return { type: 'chooseDragonGift', targetSeat: chooseGiftTarget(state, seat) };
    }
    case 'ROUND_END':
      return opts.beginNextRound ? { type: 'beginNextRound' } : null;
    case 'MATCH_END':
      return null;
  }
}

/** BotAction을 엔진 함수로 적용해 새 상태를 돌려준다 (테스트·시뮬레이션용). */
export function applyBotAction(
  state: GameState,
  seat: Seat,
  action: BotAction,
  dealOptions: DealOptions = {},
): GameState {
  switch (action.type) {
    case 'decideGrandCall':
      return decideGrandCall(state, seat, action.call);
    case 'submitExchange':
      return submitExchange(state, seat, action.pick);
    case 'decideSmallCall':
      return decideSmallCall(state, seat, action.call);
    case 'playCards':
      return playCards(
        state,
        seat,
        action.cardIds,
        action.wish !== undefined ? { wish: action.wish } : {},
      );
    case 'pass':
      return pass(state, seat);
    case 'chooseDragonGift':
      return chooseDragonGift(state, seat, action.targetSeat);
    case 'beginNextRound':
      return beginNextRound(state, dealOptions);
  }
}

/**
 * 타임아웃 1회 때의 단순 기본 동작 (봇 휴리스틱보다 단순·보수적).
 * - 라지티츄/스몰티츄: 선언 안 함
 * - 교환: 가장 낮은 카드 3장
 * - 리드: 가장 낮은 비폭탄 합법 수 (없으면 가장 약한 폭탄)
 * - 추종: 패스 가능하면 패스, 아니면 가장 싼 합법 수
 * - 용 양도: 첫 번째 상대 좌석
 */
export function chooseTimeoutAction(state: GameState, seat: Seat): BotAction | null {
  switch (state.phase) {
    case 'GRAND_CALL':
      return state.grandDecided[seat] ? null : { type: 'decideGrandCall', call: false };
    case 'SMALL_CALL':
      return state.smallDecided[seat] ? null : { type: 'decideSmallCall', call: false };
    case 'EXCHANGE': {
      if (state.exchangePicks[seat] !== null) return null;
      const sorted = [...state.hands[seat]].sort(
        (a, b) => cardKeepValue(a) - cardKeepValue(b) || a.id.localeCompare(b.id),
      );
      return {
        type: 'submitExchange',
        pick: {
          toNext: sorted[0]!.id,
          toPartner: sorted[2]!.id,
          toPrevious: sorted[1]!.id,
        },
      };
    }
    case 'PLAY': {
      if (state.turnSeat !== seat) return null;
      const hand = state.hands[seat];
      const legal = getLegalPlays(state, seat).filter((play) => !play.outOfTurnBomb);
      if (legal.length === 0) {
        return state.currentPlay !== null ? { type: 'pass' } : null;
      }
      if (state.currentPlay !== null) {
        const forced =
          state.wish !== null && canFulfillWish(hand, state.currentPlay.combo, state.wish.rank);
        if (!forced) return { type: 'pass' };
      }
      const nonBomb = legal.filter((play) => !play.combo.isBomb);
      const pool = nonBomb.length > 0 ? nonBomb : legal;
      const best = chooseMin(pool, (play) =>
        play.combo.isBomb ? 1000 + bombStrength(play.combo) : play.combo.rank,
      );
      if (best.canDeclareWish) {
        const playedIds = new Set(best.cardIds);
        const remaining = hand.filter((card) => !playedIds.has(card.id));
        return { type: 'playCards', cardIds: best.cardIds.slice(), wish: chooseWish(remaining) };
      }
      return { type: 'playCards', cardIds: best.cardIds.slice() };
    }
    case 'DRAGON_GIFT': {
      if (state.pendingDragonGift === null || state.pendingDragonGift.seat !== seat) return null;
      const opponents = SEATS.filter((s) => teamOf(s) !== teamOf(seat));
      return { type: 'chooseDragonGift', targetSeat: opponents[0]! };
    }
    case 'ROUND_END':
    case 'MATCH_END':
      return null;
  }
}

/** 상대 팀 좌석 목록 (편의) */
export function opponentSeats(seat: Seat): Seat[] {
  const partner = partnerOf(seat);
  return SEATS.filter((s) => s !== seat && s !== partner);
}
