import { describe, expect, it } from 'vitest';
import {
  SUITS,
  NORMAL_RANKS,
  TOTAL_DECK_POINTS,
  cardPoints,
  cardsPoints,
  createDeck,
  createSeededRng,
  getCardById,
  isDog,
  isDragon,
  isMahjong,
  isPhoenix,
  shuffle,
  sortHand,
  type Card,
} from '../src';

describe('덱 구성 (56장)', () => {
  const deck = createDeck();

  it('일반 카드 52장 + 특수 카드 4장으로 총 56장이다', () => {
    expect(deck).toHaveLength(56);
    expect(new Set(deck.map((c) => c.id)).size).toBe(56);
    const normals = deck.filter((c) => c.kind === 'normal');
    const specials = deck.filter((c) => c.kind === 'special');
    expect(normals).toHaveLength(52);
    expect(specials).toHaveLength(4);
    expect(specials.map((c) => (c.kind === 'special' ? c.special : null)).sort()).toEqual([
      'DOG',
      'DRAGON',
      'MAHJONG',
      'PHOENIX',
    ]);
  });

  it('4개 문양마다 2부터 A(14)까지 13장씩 있다', () => {
    expect(SUITS).toEqual(['SUN', 'MOON', 'STAR', 'CLOUD']);
    expect(NORMAL_RANKS).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    for (const suit of SUITS) {
      const ranks = deck
        .filter((c) => c.kind === 'normal' && c.suit === suit)
        .map((c) => (c.kind === 'normal' ? c.rank : 0))
        .sort((a, b) => a - b);
      expect(ranks).toEqual([...NORMAL_RANKS]);
    }
  });

  it('특수 카드 헬퍼가 올바르게 동작한다', () => {
    expect(isMahjong(getCardById('MAHJONG')!)).toBe(true);
    expect(isDog(getCardById('DOG')!)).toBe(true);
    expect(isPhoenix(getCardById('PHOENIX')!)).toBe(true);
    expect(isDragon(getCardById('DRAGON')!)).toBe(true);
    expect(isPhoenix(getCardById('SUN-2')!)).toBe(false);
    expect(getCardById('NOPE')).toBeUndefined();
  });

  it('카드 점수 규칙: 5=+5, 10/K=+10, 용=+25, 봉황=-25, 덱 전체 합계 100점', () => {
    expect(cardPoints(getCardById('SUN-5')!)).toBe(5);
    expect(cardPoints(getCardById('MOON-10')!)).toBe(10);
    expect(cardPoints(getCardById('STAR-13')!)).toBe(10);
    expect(cardPoints(getCardById('CLOUD-7')!)).toBe(0);
    expect(cardPoints(getCardById('DRAGON')!)).toBe(25);
    expect(cardPoints(getCardById('PHOENIX')!)).toBe(-25);
    expect(cardPoints(getCardById('MAHJONG')!)).toBe(0);
    expect(cardPoints(getCardById('DOG')!)).toBe(0);
    expect(cardsPoints(deck)).toBe(TOTAL_DECK_POINTS);
    expect(TOTAL_DECK_POINTS).toBe(100);
  });

  it('손패 정렬은 랭크 오름차순으로 특수 카드(개, 마작, 봉황, …, 용)를 배치한다', () => {
    const cards: Card[] = [
      getCardById('DRAGON')!,
      getCardById('SUN-14')!,
      getCardById('DOG')!,
      getCardById('PHOENIX')!,
      getCardById('MOON-2')!,
      getCardById('MAHJONG')!,
      getCardById('STAR-11')!,
      getCardById('CLOUD-5')!,
    ];
    expect(sortHand(cards).map((c) => c.id)).toEqual([
      'DOG',
      'MAHJONG',
      'PHOENIX',
      'MOON-2',
      'CLOUD-5',
      'STAR-11',
      'SUN-14',
      'DRAGON',
    ]);
  });
});

describe('셔플/시드 RNG', () => {
  it('같은 시드 → 같은 셔플, 다른 시드 → 다른 셔플', () => {
    const a = shuffle(createDeck(), createSeededRng(42));
    const b = shuffle(createDeck(), createSeededRng(42));
    const c = shuffle(createDeck(), createSeededRng(43));
    expect(a.map((x) => x.id)).toEqual(b.map((x) => x.id));
    expect(a.map((x) => x.id)).not.toEqual(c.map((x) => x.id));
  });

  it('셔플은 원본 덱을 변경하지 않고 56장을 보존한다', () => {
    const original = createDeck();
    const originalIds = original.map((c) => c.id);
    const shuffled = shuffle(original, createSeededRng(7));
    expect(original.map((c) => c.id)).toEqual(originalIds);
    expect(shuffled).toHaveLength(56);
    expect(new Set(shuffled.map((c) => c.id)).size).toBe(56);
  });
});
