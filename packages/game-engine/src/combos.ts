/**
 * 족보 판정·비교 로직 (트릭포 / TrickFour)
 *
 * 지원 족보:
 *  - SINGLE        : 단일 카드 (마작=1, 2..A, 봉황=직전+0.5/리드 1.5, 용=15)
 *  - DOG           : 개 — 리드 전용, 트릭 즉시 종료 후 파트너가 리드
 *  - PAIR          : 같은 랭크 2장 (일반 1장 + 봉황 허용)
 *  - TRIPLE        : 같은 랭크 3장 (일반 2장 + 봉황 허용)
 *  - FULL_HOUSE    : 트리플 + 페어 (트리플 랭크로 비교, 봉황 허용)
 *  - PAIR_SEQUENCE : 연속된 랭크의 페어 2개 이상(계단), 같은 길이끼리 최고 랭크 비교
 *  - STRAIGHT      : 5장 이상 연속 랭크 (마작=1 포함 가능, 봉황 와일드 허용, 같은 길이끼리 비교)
 *  - BOMB_FOUR     : 같은 랭크 4장 (봉황 불가)
 *  - BOMB_STRAIGHT_FLUSH : 같은 문양 5장 이상 연속 (봉황 불가)
 *
 * 폭탄 서열: 카드 수 우선, 같으면 랭크. strength = cardCount * 1000 + rank
 *  → 포카드(4장) < 5장 스티플 < 6장 스티플 … (어떤 스티플이든 포카드를 이긴다)
 */

import {
  type Card,
  type NormalCard,
  type NormalRank,
  type Suit,
  SUITS,
  RANK_A,
  RANK_DRAGON,
  RANK_MAHJONG,
  PHOENIX_LEAD_RANK,
  sortHand,
} from './cards.js';

export type ComboType =
  | 'SINGLE'
  | 'DOG'
  | 'PAIR'
  | 'TRIPLE'
  | 'FULL_HOUSE'
  | 'PAIR_SEQUENCE'
  | 'STRAIGHT'
  | 'BOMB_FOUR'
  | 'BOMB_STRAIGHT_FLUSH';

export interface Combo {
  type: ComboType;
  /** 정규화(정렬)된 실제 카드 목록 */
  cards: Card[];
  cardCount: number;
  /** 비교 기준 값: 단일 카드 값 / 페어·트리플 랭크 / 풀하우스 트리플 랭크 / 연속 조합의 최고 랭크 */
  rank: number;
  isBomb: boolean;
  /** FULL_HOUSE의 페어 랭크 */
  pairRank?: number;
  /** 봉황이 대신한 랭크(단일 카드일 때는 유효 값) */
  phoenixAs?: number;
  containsMahjong?: boolean;
  containsPhoenix?: boolean;
  containsDragon?: boolean;
  containsDog?: boolean;
}

export type ComboErrorCode =
  | 'EMPTY_PLAY'
  | 'DUPLICATE_CARD'
  | 'INVALID_COMBO'
  | 'DOG_IN_COMBO'
  | 'DRAGON_IN_COMBO'
  | 'MAHJONG_IN_COMBO'
  | 'PHOENIX_IN_BOMB';

export interface ComboSuccess {
  ok: true;
  combo: Combo;
}

export interface ComboFailure {
  ok: false;
  code: ComboErrorCode;
  message: string;
}

export type ComboResult = ComboSuccess | ComboFailure;

export type PlayErrorCode =
  | ComboErrorCode
  | 'DOG_REQUIRES_LEAD'
  | 'TYPE_MISMATCH'
  | 'LENGTH_MISMATCH'
  | 'BOMB_REQUIRED'
  | 'PHOENIX_CANNOT_BEAT_DRAGON'
  | 'DOES_NOT_BEAT';

export interface PlaySuccess {
  ok: true;
  combo: Combo;
}

export interface PlayFailure {
  ok: false;
  code: PlayErrorCode;
  message: string;
}

export type PlayResult = PlaySuccess | PlayFailure;

function fail(code: ComboErrorCode, message: string): ComboFailure {
  return { ok: false, code, message };
}

function countNormalRanks(hand: readonly Card[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const card of hand) {
    if (card.kind === 'normal') {
      counts.set(card.rank, (counts.get(card.rank) ?? 0) + 1);
    }
  }
  return counts;
}

/** 폭탄 서열 점수: 카드 수가 우선, 같으면 최고 랭크 */
export function bombStrength(combo: Pick<Combo, 'cardCount' | 'rank'>): number {
  return combo.cardCount * 1000 + combo.rank;
}

/**
 * 카드 집합을 하나의 족보로 판정한다 (테이블 위 조합과의 비교는 하지 않는다).
 * 봉황 단일 카드의 값은 리드 기준 1.5로 둔다. 직전 조합이 있을 때의 값(+0.5)은
 * evaluatePlay(cards, top) 가 계산한다.
 */
export function detectCombo(inputCards: readonly Card[]): ComboResult {
  if (!Array.isArray(inputCards) || inputCards.length === 0) {
    return fail('EMPTY_PLAY', '낼 카드를 선택하세요.');
  }
  const seen = new Set<string>();
  for (const card of inputCards) {
    if (seen.has(card.id)) {
      return fail('DUPLICATE_CARD', '같은 카드를 두 번 선택할 수 없습니다.');
    }
    seen.add(card.id);
  }
  const cards = sortHand(inputCards);
  const n = cards.length;

  // --- 단일 카드 ---
  if (n === 1) {
    const card = cards[0]!;
    if (card.kind === 'normal') {
      return { ok: true, combo: { type: 'SINGLE', cards, cardCount: 1, rank: card.rank, isBomb: false } };
    }
    switch (card.special) {
      case 'MAHJONG':
        return {
          ok: true,
          combo: { type: 'SINGLE', cards, cardCount: 1, rank: RANK_MAHJONG, isBomb: false, containsMahjong: true },
        };
      case 'DOG':
        return { ok: true, combo: { type: 'DOG', cards, cardCount: 1, rank: 0, isBomb: false, containsDog: true } };
      case 'PHOENIX':
        return {
          ok: true,
          combo: {
            type: 'SINGLE',
            cards,
            cardCount: 1,
            rank: PHOENIX_LEAD_RANK,
            isBomb: false,
            containsPhoenix: true,
            phoenixAs: PHOENIX_LEAD_RANK,
          },
        };
      case 'DRAGON':
        return {
          ok: true,
          combo: { type: 'SINGLE', cards, cardCount: 1, rank: RANK_DRAGON, isBomb: false, containsDragon: true },
        };
    }
  }

  // --- 2장 이상: 특수 카드 구성 분석 ---
  let mahjongCount = 0;
  let phoenixCount = 0;
  let hasDog = false;
  let hasDragon = false;
  const normalCards: NormalCard[] = [];
  const rankCounts = new Map<number, number>();

  for (const card of cards) {
    if (card.kind === 'normal') {
      normalCards.push(card);
      rankCounts.set(card.rank, (rankCounts.get(card.rank) ?? 0) + 1);
    } else if (card.special === 'MAHJONG') {
      mahjongCount += 1;
    } else if (card.special === 'PHOENIX') {
      phoenixCount += 1;
    } else if (card.special === 'DOG') {
      hasDog = true;
    } else if (card.special === 'DRAGON') {
      hasDragon = true;
    }
  }

  if (hasDog) {
    return fail('DOG_IN_COMBO', '개는 다른 카드와 조합할 수 없고, 리드할 때 단일 카드로만 낼 수 있습니다.');
  }
  if (hasDragon) {
    return fail('DRAGON_IN_COMBO', '용은 단일 카드로만 낼 수 있습니다.');
  }
  const hasPhoenix = phoenixCount === 1;

  // --- 포카드 폭탄 ---
  if (n === 4 && !hasPhoenix && mahjongCount === 0 && rankCounts.size === 1) {
    const rank = [...rankCounts.keys()][0] as NormalRank;
    return { ok: true, combo: { type: 'BOMB_FOUR', cards, cardCount: 4, rank, isBomb: true } };
  }
  // 봉황으로 폭탄을 만들려는 시도는 명시적으로 거부
  if (hasPhoenix && mahjongCount === 0 && rankCounts.size === 1) {
    const onlyCount = [...rankCounts.values()][0] ?? 0;
    if ((n === 4 && onlyCount === 3) || (n === 5 && onlyCount === 4)) {
      return fail('PHOENIX_IN_BOMB', '봉황은 폭탄(포카드)에 사용할 수 없습니다.');
    }
  }

  // --- 페어 ---
  if (n === 2) {
    if (mahjongCount > 0) {
      return fail('MAHJONG_IN_COMBO', '마작은 쌍·트리플·풀하우스·계단에 쓸 수 없습니다. (단일 카드 또는 스트레이트만 가능)');
    }
    const ranks = [...rankCounts.keys()];
    if (!hasPhoenix && ranks.length === 1 && rankCounts.get(ranks[0]!) === 2) {
      return { ok: true, combo: { type: 'PAIR', cards, cardCount: 2, rank: ranks[0]!, isBomb: false } };
    }
    if (hasPhoenix && normalCards.length === 1) {
      const rank = normalCards[0]!.rank;
      return {
        ok: true,
        combo: { type: 'PAIR', cards, cardCount: 2, rank, isBomb: false, containsPhoenix: true, phoenixAs: rank },
      };
    }
    return fail('INVALID_COMBO', '쌍이 되려면 같은 랭크 2장 또는 일반 카드 1장 + 봉황이어야 합니다.');
  }

  // --- 트리플 ---
  if (n === 3) {
    if (mahjongCount > 0) {
      return fail('MAHJONG_IN_COMBO', '마작은 쌍·트리플·풀하우스·계단에 쓸 수 없습니다. (단일 카드 또는 스트레이트만 가능)');
    }
    const ranks = [...rankCounts.keys()];
    if (!hasPhoenix && ranks.length === 1 && rankCounts.get(ranks[0]!) === 3) {
      return { ok: true, combo: { type: 'TRIPLE', cards, cardCount: 3, rank: ranks[0]!, isBomb: false } };
    }
    if (hasPhoenix && normalCards.length === 2 && ranks.length === 1) {
      const rank = ranks[0]!;
      return {
        ok: true,
        combo: { type: 'TRIPLE', cards, cardCount: 3, rank, isBomb: false, containsPhoenix: true, phoenixAs: rank },
      };
    }
    return fail('INVALID_COMBO', '트리플이 되려면 같은 랭크 3장 또는 같은 랭크 2장 + 봉황이어야 합니다.');
  }

  // --- 풀하우스 ---
  if (n === 5) {
    const fullHouse = classifyFullHouse(cards, rankCounts, mahjongCount, hasPhoenix);
    if (fullHouse) return { ok: true, combo: fullHouse };
  }

  // --- 연속 페어(계단) ---
  if (n >= 4 && n % 2 === 0) {
    const pairSequence = classifyPairSequence(cards, n, rankCounts, mahjongCount, hasPhoenix);
    if (pairSequence) return { ok: true, combo: pairSequence };
  }

  // --- 스트레이트 / 스트레이트 플러시 폭탄 ---
  if (n >= 5) {
    const straight = classifyStraight(cards, n, normalCards, rankCounts, mahjongCount, hasPhoenix);
    if (straight) return { ok: true, combo: straight };
  }

  return fail('INVALID_COMBO', '유효한 조합이 아닙니다.');
}

function classifyFullHouse(
  cards: Card[],
  rankCounts: Map<number, number>,
  mahjongCount: number,
  hasPhoenix: boolean,
): Combo | null {
  if (mahjongCount > 0) return null;
  if (rankCounts.size !== 2) return null;
  const entries = [...rankCounts.entries()].sort((a, b) => a[0] - b[0]);

  if (!hasPhoenix) {
    const triple = entries.find(([, count]) => count === 3);
    const pair = entries.find(([, count]) => count === 2);
    if (!triple || !pair) return null;
    return {
      type: 'FULL_HOUSE',
      cards,
      cardCount: 5,
      rank: triple[0],
      pairRank: pair[0],
      isBomb: false,
    };
  }

  // 봉황 1장 + 일반 카드 4장 (counts는 오름차순 정렬: [1,3] 또는 [2,2])
  const counts = entries.map(([, count]) => count).sort((a, b) => a - b);
  if (counts[0] === 1 && counts[1] === 3) {
    const tripleEntry = entries.find(([, count]) => count === 3)!;
    const singleEntry = entries.find(([, count]) => count === 1)!;
    return {
      type: 'FULL_HOUSE',
      cards,
      cardCount: 5,
      rank: tripleEntry[0],
      pairRank: singleEntry[0],
      isBomb: false,
      containsPhoenix: true,
      phoenixAs: singleEntry[0],
    };
  }
  if (counts[0] === 2 && counts[1] === 2) {
    // 2+2+봉황은 해석이 두 가지 → 더 강한 쪽(높은 랭크를 트리플)으로 확정한다.
    const tripleRank = entries[1]![0];
    const pairRank = entries[0]![0];
    return {
      type: 'FULL_HOUSE',
      cards,
      cardCount: 5,
      rank: tripleRank,
      pairRank,
      isBomb: false,
      containsPhoenix: true,
      phoenixAs: tripleRank,
    };
  }
  return null;
}

function classifyPairSequence(
  cards: Card[],
  n: number,
  rankCounts: Map<number, number>,
  mahjongCount: number,
  hasPhoenix: boolean,
): Combo | null {
  if (mahjongCount > 0) return null;
  const pairs = n / 2;
  if (pairs < 2) return null;
  if (rankCounts.size !== pairs) return null;

  const ranks = [...rankCounts.keys()].sort((a, b) => a - b);
  const min = ranks[0]!;
  const max = ranks[pairs - 1]!;
  if (min < 2 || max > RANK_A) return null;
  if (max - min !== pairs - 1) return null;

  let deficit = 0;
  for (const rank of ranks) {
    const count = rankCounts.get(rank)!;
    if (count === 2) continue;
    if (count === 1) {
      deficit += 1;
      continue;
    }
    return null;
  }

  if (!hasPhoenix) {
    if (deficit !== 0) return null;
    return { type: 'PAIR_SEQUENCE', cards, cardCount: n, rank: max, isBomb: false };
  }
  if (deficit !== 1) return null;
  const phoenixAs = ranks.find((rank) => rankCounts.get(rank) === 1);
  return {
    type: 'PAIR_SEQUENCE',
    cards,
    cardCount: n,
    rank: max,
    isBomb: false,
    containsPhoenix: true,
    phoenixAs,
  };
}

function classifyStraight(
  cards: Card[],
  n: number,
  normalCards: NormalCard[],
  rankCounts: Map<number, number>,
  mahjongCount: number,
  hasPhoenix: boolean,
): Combo | null {
  // 같은 랭크가 두 장 이상이면 스트레이트 불가
  for (const count of rankCounts.values()) {
    if (count > 1) return null;
  }
  const present = new Set<number>(rankCounts.keys());
  if (mahjongCount === 1) present.add(RANK_MAHJONG);
  if (present.size + (hasPhoenix ? 1 : 0) !== n) return null;

  if (!hasPhoenix) {
    const sorted = [...present].sort((a, b) => a - b);
    const min = sorted[0]!;
    const max = sorted[n - 1]!;
    if (min < RANK_MAHJONG || max > RANK_A) return null;
    if (max - min !== n - 1) return null;
    // 같은 문양 5장 이상 연속(마작·봉황 없음)은 스트레이트가 아니라 스티플 폭탄이다.
    const suits = new Set<Suit>(normalCards.map((card) => card.suit));
    if (mahjongCount === 0 && suits.size === 1) {
      return { type: 'BOMB_STRAIGHT_FLUSH', cards, cardCount: n, rank: max, isBomb: true };
    }
    return {
      type: 'STRAIGHT',
      cards,
      cardCount: n,
      rank: max,
      isBomb: false,
      ...(mahjongCount === 1 ? { containsMahjong: true } : {}),
    };
  }

  // 봉황 포함: 가능한 창(window) 중 가장 높은 것 선택
  let best: { top: number; missing: number } | null = null;
  for (let start = RANK_MAHJONG; start + n - 1 <= RANK_A; start += 1) {
    const top = start + n - 1;
    let allInside = true;
    for (const rank of present) {
      if (rank < start || rank > top) {
        allInside = false;
        break;
      }
    }
    if (!allInside) continue;
    const missing: number[] = [];
    for (let rank = start; rank <= top; rank += 1) {
      if (!present.has(rank)) missing.push(rank);
    }
    if (missing.length !== 1) continue;
    const missingRank = missing[0]!;
    if (missingRank < 2 || missingRank > RANK_A) continue; // 봉황은 마작(1)을 대신할 수 없다
    if (!best || top > best.top) best = { top, missing: missingRank };
  }
  if (!best) return null;
  return {
    type: 'STRAIGHT',
    cards,
    cardCount: n,
    rank: best.top,
    isBomb: false,
    containsPhoenix: true,
    phoenixAs: best.missing,
    ...(mahjongCount === 1 ? { containsMahjong: true } : {}),
  };
}

/** 후보 조합이 테이블 위 top 조합을 이기는지 판정한다. top=null이면 리드. */
export function canBeat(top: Combo | null, candidate: Combo): boolean {
  if (top === null) return true;
  if (candidate.type === 'DOG') return false;
  if (candidate.isBomb) {
    if (top.isBomb) return bombStrength(candidate) > bombStrength(top);
    return top.type !== 'DOG';
  }
  if (top.isBomb) return false;
  if (top.type === 'DOG') return false;
  if (candidate.type !== top.type) return false;
  if (candidate.type === 'SINGLE' && candidate.containsPhoenix && top.containsDragon) {
    return false; // 봉황은 용을 이길 수 없다
  }
  if (candidate.type === 'STRAIGHT' || candidate.type === 'PAIR_SEQUENCE') {
    return candidate.cardCount === top.cardCount && candidate.rank > top.rank;
  }
  return candidate.rank > top.rank;
}

function explainCannotBeat(top: Combo, candidate: Combo): { code: PlayErrorCode; message: string } {
  if (candidate.isBomb && top.isBomb) {
    return { code: 'DOES_NOT_BEAT', message: '폭탄끼리는 더 강한 폭탄만 이길 수 있습니다.' };
  }
  if (top.isBomb) {
    return { code: 'BOMB_REQUIRED', message: '폭탄은 더 강한 폭탄으로만 이길 수 있습니다.' };
  }
  if (candidate.type === 'SINGLE' && candidate.containsPhoenix && top.containsDragon) {
    return { code: 'PHOENIX_CANNOT_BEAT_DRAGON', message: '봉황은 용을 이길 수 없습니다.' };
  }
  if (candidate.type !== top.type) {
    return { code: 'TYPE_MISMATCH', message: '테이블 위와 같은 종류의 조합으로만 이길 수 있습니다.' };
  }
  if ((candidate.type === 'STRAIGHT' || candidate.type === 'PAIR_SEQUENCE') && candidate.cardCount !== top.cardCount) {
    return { code: 'LENGTH_MISMATCH', message: '연속 조합은 같은 길이(카드 수)여야 이길 수 있습니다.' };
  }
  return { code: 'DOES_NOT_BEAT', message: '더 높은 조합이어야 이길 수 있습니다.' };
}

/**
 * 테이블 위 top 조합에 대한 플레이를 검증하고, 문맥(봉황 단일 값 등)을 반영한 Combo를 돌려준다.
 * - top === null이면 리드: 유효한 조합이면 모두 합법(개 포함).
 * - 개는 리드로만 낼 수 있다.
 * - 폭탄은 어떤 비폭탄 조합도 이기며, 폭탄끼리는 서열을 따른다.
 */
export function evaluatePlay(inputCards: readonly Card[], top: Combo | null): PlayResult {
  const detected = detectCombo(inputCards);
  if (!detected.ok) return detected;
  let combo = detected.combo;

  // 봉황 단일 카드: 직전 단일 카드 + 0.5 (리드 시 1.5, 용은 이길 수 없음)
  if (combo.type === 'SINGLE' && combo.containsPhoenix) {
    if (top === null) {
      combo = { ...combo, rank: PHOENIX_LEAD_RANK, phoenixAs: PHOENIX_LEAD_RANK };
    } else if (top.type === 'SINGLE' && !top.containsDragon) {
      const value = top.rank + 0.5;
      combo = { ...combo, rank: value, phoenixAs: value };
    }
  }

  if (top === null) {
    return { ok: true, combo };
  }
  if (combo.type === 'DOG') {
    return { ok: false, code: 'DOG_REQUIRES_LEAD', message: '개는 리드(트릭의 첫 수)로만 낼 수 있습니다.' };
  }
  if (!canBeat(top, combo)) {
    const reason = explainCannotBeat(top, combo);
    return { ok: false, code: reason.code, message: reason.message };
  }
  return { ok: true, combo };
}

/** 조합 안에 해당 랭크의 '실제(일반)' 카드가 포함됐는지 (봉황 대체는 인정하지 않음) */
export function comboContainsNaturalRank(combo: Combo, rank: number): boolean {
  return combo.cards.some((card) => card.kind === 'normal' && card.rank === rank);
}

/** 손패에 해당 랭크의 실제(일반) 카드가 있는지 */
export function handContainsNaturalRank(hand: readonly Card[], rank: number): boolean {
  return hand.some((card) => card.kind === 'normal' && card.rank === rank);
}

function bombBeatsTop(top: Combo, cardCount: number, rank: number): boolean {
  if (!top.isBomb) return top.type !== 'DOG';
  return cardCount * 1000 + rank > bombStrength(top);
}

/** 소원 랭크를 포함하면서 top을 이기는 폭탄(포카드/스티플)이 손패에 있는지 */
function hasBeatingBombWithRank(hand: readonly Card[], top: Combo, wishRank: number): boolean {
  const counts = countNormalRanks(hand);
  if ((counts.get(wishRank) ?? 0) === 4 && bombBeatsTop(top, 4, wishRank)) {
    return true;
  }
  for (const suit of SUITS) {
    const ranksInSuit = new Set<number>();
    for (const card of hand) {
      if (card.kind === 'normal' && card.suit === suit) ranksInSuit.add(card.rank);
    }
    for (let len = 5; len <= 13; len += 1) {
      for (let start = 2; start + len - 1 <= RANK_A; start += 1) {
        const end = start + len - 1;
        if (wishRank < start || wishRank > end) continue;
        let complete = true;
        for (let rank = start; rank <= end; rank += 1) {
          if (!ranksInSuit.has(rank)) {
            complete = false;
            break;
          }
        }
        if (complete && bombBeatsTop(top, len, end)) return true;
      }
    }
  }
  return false;
}

function hasFullHouseFulfillingWish(
  counts: Map<number, number>,
  hasPhoenix: boolean,
  topRank: number,
  wishRank: number,
): boolean {
  const count = (rank: number): number => counts.get(rank) ?? 0;
  for (let triple = 2; triple <= RANK_A; triple += 1) {
    if (triple <= topRank) continue;
    const ct = count(triple);
    if (ct < 2) continue;
    for (let pair = 2; pair <= RANK_A; pair += 1) {
      if (pair === triple) continue;
      const cp = count(pair);
      if (cp < 1) continue;
      let phoenixNeeded = 0;
      if (ct < 3) phoenixNeeded += 1;
      if (cp < 2) phoenixNeeded += 1;
      if (phoenixNeeded > (hasPhoenix ? 1 : 0)) continue;
      if (triple === wishRank || pair === wishRank) return true;
    }
  }
  return false;
}

function hasStraightFulfillingWish(
  counts: Map<number, number>,
  hasPhoenix: boolean,
  hasMahjong: boolean,
  n: number,
  topRank: number,
  wishRank: number,
): boolean {
  for (let start = 1; start + n - 1 <= RANK_A; start += 1) {
    const end = start + n - 1;
    if (end <= topRank) continue;
    if (wishRank < start || wishRank > end) continue;
    let missing = 0;
    let possible = true;
    for (let rank = start; rank <= end; rank += 1) {
      if (rank === RANK_MAHJONG) {
        if (!hasMahjong) {
          possible = false;
          break;
        }
        continue;
      }
      if ((counts.get(rank) ?? 0) > 0) continue;
      missing += 1;
    }
    if (!possible) continue;
    if (missing === 0) return true;
    if (missing === 1 && hasPhoenix) return true;
  }
  return false;
}

function hasPairSequenceFulfillingWish(
  counts: Map<number, number>,
  hasPhoenix: boolean,
  n: number,
  topRank: number,
  wishRank: number,
): boolean {
  const pairs = n / 2;
  for (let start = 2; start + pairs - 1 <= RANK_A; start += 1) {
    const end = start + pairs - 1;
    if (end <= topRank) continue;
    if (wishRank < start || wishRank > end) continue;
    let deficit = 0;
    let possible = true;
    for (let rank = start; rank <= end; rank += 1) {
      const count = counts.get(rank) ?? 0;
      if (count === 0) {
        possible = false;
        break;
      }
      if (count === 1) deficit += 1;
    }
    if (!possible) continue;
    if (deficit <= (hasPhoenix ? 1 : 0)) return true;
  }
  return false;
}

/**
 * 마작 소원 강제 여부 판정.
 * - 손패에 소원 랭크의 '실제' 카드가 없으면 강제되지 않는다(봉황만 있어도 해당 없음).
 * - 그 카드를 포함해 합법적으로 낼 수 있는 조합(리드/같은 종류로 이기는 조합/폭탄)이 있으면 true.
 *   → true인 플레이어는 소원 랭크를 포함한 조합으로 내야 하며, 패스할 수 없다.
 */
export function canFulfillWish(hand: readonly Card[], top: Combo | null, wishRank: number): boolean {
  if (!handContainsNaturalRank(hand, wishRank)) return false;
  if (top === null) return true; // 해당 랭크 단일 카드로 리드 가능

  if (hasBeatingBombWithRank(hand, top, wishRank)) return true;
  if (top.isBomb) return false;

  const counts = countNormalRanks(hand);
  const hasPhoenix = hand.some((card) => card.kind === 'special' && card.special === 'PHOENIX');
  const hasMahjong = hand.some((card) => card.kind === 'special' && card.special === 'MAHJONG');
  const count = (rank: number): number => counts.get(rank) ?? 0;

  switch (top.type) {
    case 'SINGLE':
      return wishRank > top.rank;
    case 'PAIR':
      return wishRank > top.rank && (count(wishRank) >= 2 || hasPhoenix);
    case 'TRIPLE':
      return wishRank > top.rank && (count(wishRank) >= 3 || (count(wishRank) >= 2 && hasPhoenix));
    case 'FULL_HOUSE':
      return hasFullHouseFulfillingWish(counts, hasPhoenix, top.rank, wishRank);
    case 'STRAIGHT':
      return hasStraightFulfillingWish(counts, hasPhoenix, hasMahjong, top.cardCount, top.rank, wishRank);
    case 'PAIR_SEQUENCE':
      return hasPairSequenceFulfillingWish(counts, hasPhoenix, top.cardCount, top.rank, wishRank);
    default:
      return false;
  }
}
