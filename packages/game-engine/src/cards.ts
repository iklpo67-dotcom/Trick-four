/**
 * 트릭포(TrickFour) 카드 정의
 *
 * 56장 = 일반 카드 52장(4문양 × 2~A) + 특수 카드 4장(마작, 개, 봉황, 용).
 * 문양은 원작의 문양 명칭/일러스트를 쓰지 않고 자체 문양(SUN/MOON/STAR/CLOUD)을 사용한다.
 *
 * 랭크 수치 규약:
 *  - 마작 = 1 (스트레이트에서만 1로 사용, 단일 카드로는 가장 낮은 카드)
 *  - 일반 카드 = 2..10, J = 11, Q = 12, K = 13, A = 14
 *  - 용 = 15 (단일 카드 최강, 폭탄으로만 이길 수 있음)
 *  - 봉황 = 단일로 낼 때 "직전 카드 + 0.5" (리드 시 1.5). 조합에서는 와일드(2..A 대체).
 *  - 개 = 단일 리드 전용, 트릭 획득력 없음(랭크 0으로 표현).
 */

export type Suit = 'SUN' | 'MOON' | 'STAR' | 'CLOUD';
export const SUITS: readonly Suit[] = ['SUN', 'MOON', 'STAR', 'CLOUD'];
export const SUIT_LABELS_KO: Readonly<Record<Suit, string>> = {
  SUN: '해',
  MOON: '달',
  STAR: '별',
  CLOUD: '구름',
};

export type NormalRank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
export const NORMAL_RANKS: readonly NormalRank[] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

export type SpecialKind = 'MAHJONG' | 'DOG' | 'PHOENIX' | 'DRAGON';
export const SPECIAL_KINDS: readonly SpecialKind[] = ['MAHJONG', 'DOG', 'PHOENIX', 'DRAGON'];

export const RANK_MAHJONG = 1;
export const RANK_J = 11;
export const RANK_Q = 12;
export const RANK_K = 13;
export const RANK_A = 14;
export const RANK_DRAGON = 15;
/** 봉황을 단일 카드로 리드할 때의 값 */
export const PHOENIX_LEAD_RANK = 1.5;

export const SPECIAL_IDS: Readonly<Record<SpecialKind, string>> = {
  MAHJONG: 'MAHJONG',
  DOG: 'DOG',
  PHOENIX: 'PHOENIX',
  DRAGON: 'DRAGON',
};

export interface NormalCard {
  readonly id: string;
  readonly kind: 'normal';
  readonly suit: Suit;
  readonly rank: NormalRank;
}

export interface SpecialCard {
  readonly id: string;
  readonly kind: 'special';
  readonly special: SpecialKind;
}

export type Card = NormalCard | SpecialCard;

export function normalCardId(suit: Suit, rank: NormalRank): string {
  return `${suit}-${rank}`;
}

export function makeNormalCard(suit: Suit, rank: NormalRank): NormalCard {
  return { id: normalCardId(suit, rank), kind: 'normal', suit, rank };
}

export function makeSpecialCard(special: SpecialKind): SpecialCard {
  return { id: SPECIAL_IDS[special], kind: 'special', special };
}

/** 56장 전체 덱 생성 (항상 같은 순서 — 셔플은 shuffle()에서) */
export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of NORMAL_RANKS) {
      deck.push(makeNormalCard(suit, rank));
    }
  }
  for (const special of SPECIAL_KINDS) {
    deck.push(makeSpecialCard(special));
  }
  return deck;
}

let deckIndex: Map<string, Card> | null = null;

function getDeckIndex(): Map<string, Card> {
  if (!deckIndex) {
    deckIndex = new Map(createDeck().map((c) => [c.id, c]));
  }
  return deckIndex;
}

/** 카드 ID로 카드 객체 조회 (없으면 undefined) */
export function getCardById(id: string): Card | undefined {
  return getDeckIndex().get(id);
}

export function isNormalCard(card: Card): card is NormalCard {
  return card.kind === 'normal';
}

export function isSpecialCard(card: Card): card is SpecialCard {
  return card.kind === 'special';
}

export function isSpecial(card: Card, special: SpecialKind): boolean {
  return card.kind === 'special' && card.special === special;
}

export function isMahjong(card: Card): boolean {
  return isSpecial(card, 'MAHJONG');
}

export function isDog(card: Card): boolean {
  return isSpecial(card, 'DOG');
}

export function isPhoenix(card: Card): boolean {
  return isSpecial(card, 'PHOENIX');
}

export function isDragon(card: Card): boolean {
  return isSpecial(card, 'DRAGON');
}

/**
 * 카드 점수: 5 = +5, 10 = +10, K = +10, 용 = +25, 봉황 = -25, 나머지 = 0.
 * 덱 전체 합계는 항상 100점이다.
 */
export function cardPoints(card: Card): number {
  if (card.kind === 'normal') {
    if (card.rank === 5) return 5;
    if (card.rank === 10 || card.rank === RANK_K) return 10;
    return 0;
  }
  if (card.special === 'DRAGON') return 25;
  if (card.special === 'PHOENIX') return -25;
  return 0;
}

export function cardsPoints(cards: readonly Card[]): number {
  let total = 0;
  for (const card of cards) total += cardPoints(card);
  return total;
}

export const TOTAL_DECK_POINTS = 100;

/** 랭크 표시 문자열 (2..10, J, Q, K, A) */
export function rankLabel(rank: number): string {
  switch (rank) {
    case 1:
      return '마작';
    case 11:
      return 'J';
    case 12:
      return 'Q';
    case 13:
      return 'K';
    case 14:
      return 'A';
    case RANK_DRAGON:
      return '용';
    default:
      return String(rank);
  }
}

export function specialLabel(special: SpecialKind): string {
  switch (special) {
    case 'MAHJONG':
      return '마작(참새)';
    case 'DOG':
      return '개';
    case 'PHOENIX':
      return '봉황';
    case 'DRAGON':
      return '용';
  }
}

export function cardLabel(card: Card): string {
  if (card.kind === 'normal') {
    return `${SUIT_LABELS_KO[card.suit]} ${rankLabel(card.rank)}`;
  }
  return specialLabel(card.special);
}

/** 카드 정렬용 키: 특수 카드는 랭크 순서(마작 1, 봉황 1.5, 용 15, 개 0)에 맞춰 배치 */
export function cardSortKey(card: Card): number {
  if (card.kind === 'normal') return card.rank;
  switch (card.special) {
    case 'DOG':
      return 0;
    case 'MAHJONG':
      return 1;
    case 'PHOENIX':
      return 1.5;
    case 'DRAGON':
      return 15;
  }
}

const SUIT_ORDER: Record<Suit, number> = { SUN: 0, MOON: 1, STAR: 2, CLOUD: 3 };

/** 손패 표시용 정렬 (랭크 오름차순 → 문양 → 특수) */
export function sortHand(cards: readonly Card[]): Card[] {
  return [...cards].sort((a, b) => {
    const ka = cardSortKey(a);
    const kb = cardSortKey(b);
    if (ka !== kb) return ka - kb;
    if (a.kind === 'normal' && b.kind === 'normal') {
      return SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit];
    }
    return a.id.localeCompare(b.id);
  });
}
