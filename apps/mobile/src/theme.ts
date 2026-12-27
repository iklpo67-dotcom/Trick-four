/**
 * 트릭포(TrickFour) 모바일 디자인 토큰
 *
 * 원작의 문양 명칭·일러스트·카드 뒷면 디자인은 일절 사용하지 않는다.
 * 자체 4문양(해·달·별·구름)과 자체 특수패 표기(참새·개·봉황·용)를
 * 색상 + 도형(문자 기호) + 한국어 라벨의 삼중 구분으로 표현한다.
 */

import type { ComboType, SpecialKind, Suit } from '@trickfour/game-engine';
import { SUIT_LABELS_KO, cardPoints, rankLabel } from '@trickfour/game-engine';
import type { Card } from '@trickfour/game-engine';

export const BRAND = {
  ko: '트릭포',
  en: 'TrickFour',
  tagline: '4인 2:2 팀 카드게임',
  version: '1.0.0',
  ruleset: 'trickfour-classic-v1',
} as const;

export const colors = {
  /** 깊은 펠트 그린 배경 */
  bg: '#0A1F1A',
  bgDeep: '#06130F',
  felt: '#0E2B23',
  feltLight: '#143A30',
  surface: '#12312A',
  surfaceAlt: '#173D34',
  surfaceHigh: '#1F4C41',
  border: '#2A5A4E',
  borderSoft: '#1E463C',

  text: '#F5F1E6',
  textMuted: '#9BB6AC',
  textDim: '#6E8A81',

  gold: '#F2C14E',
  goldSoft: '#FBE3A1',
  goldDeep: '#8A6A1E',
  accent: '#3DBE8B',
  accentSoft: '#B7F3DC',
  danger: '#E4572E',
  dangerSoft: '#FFB8A3',
  info: '#60A5FA',
  warning: '#F59E0B',

  cardFace: '#F8F5EA',
  cardFaceEdge: '#D9D2BE',
  cardBack: '#173D34',
  cardBackEdge: '#2F6A5B',
  cardBackPattern: 'rgba(242, 193, 78, 0.28)',

  /** 상대 팀(적) / 우리 팀(팀원) */
  rival: '#FF8A65',
  rivalSurface: '#3A1F1A',
  ally: '#5CC8FF',
  allySurface: '#142F3D',
  self: '#F2C14E',
  selfSurface: '#3A2F12',

  overlay: 'rgba(3, 10, 8, 0.74)',
  transparent: 'transparent',
  white: '#FFFFFF',
  black: '#000000',
} as const;

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 6,
  md: 10,
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

export const font = {
  xxs: 10,
  xs: 11,
  sm: 13,
  md: 15,
  lg: 18,
  xl: 22,
  xxl: 28,
  huge: 36,
} as const;

export interface SuitTheme {
  label: string;
  symbol: string;
  color: string;
  tint: string;
}

/**
 * 자체 문양 4종 — 색 · 기호 · 라벨을 함께 사용.
 * 빠른 플레이 중에도 한눈에 구분되도록 색 대비를 강화했다(카드 면 #F8F5EA 기준 WCAG AA 4.5:1 이상).
 * - 해: 선명한 레드/코랄 · 달: 선명한 딥블루 · 별: 선명한 에메랄드 그린 · 구름: 다크 슬레이트
 */
export const SUIT_THEME: Readonly<Record<Suit, SuitTheme>> = {
  SUN: { label: SUIT_LABELS_KO.SUN, symbol: '☀', color: '#D62828', tint: '#FDE2E1' },
  MOON: { label: SUIT_LABELS_KO.MOON, symbol: '☾', color: '#1D4ED8', tint: '#DBEAFE' },
  STAR: { label: SUIT_LABELS_KO.STAR, symbol: '★', color: '#047857', tint: '#D1FAE5' },
  CLOUD: { label: SUIT_LABELS_KO.CLOUD, symbol: '☁', color: '#334155', tint: '#E2E8F0' },
};

export interface SpecialTheme {
  label: string;
  short: string;
  icon: string;
  color: string;
  tint: string;
  note: string;
}

/** 특수패 4종 — 참새(마작) · 개 · 봉황 · 용 */
export const SPECIAL_THEME: Readonly<Record<SpecialKind, SpecialTheme>> = {
  MAHJONG: {
    label: '참새(마작)',
    short: '참새',
    icon: '🐦',
    color: '#5EEAD4',
    tint: '#0F3D38',
    note: '소원 선언 · 스트레이트 1',
  },
  DOG: {
    label: '개',
    short: '개',
    icon: '🐕',
    color: '#CBD5E1',
    tint: '#1F2937',
    note: '리드 전용 · 0점',
  },
  PHOENIX: {
    label: '봉황',
    short: '봉황',
    icon: '🕊',
    color: '#F9A8D4',
    tint: '#4A1D3A',
    note: '와일드 · −25점',
  },
  DRAGON: {
    label: '용',
    short: '용',
    icon: '🐉',
    color: '#FCA5A5',
    tint: '#4C1414',
    note: '단일 최강 · +25점',
  },
};

export interface CardFaceStyle {
  isSpecial: boolean;
  /** 카드 상단/중앙에 크게 표시할 기호 */
  symbol: string;
  /** 상단 좌측 표시 문자열 (랭크 또는 특수패 이름) */
  corner: string;
  /** 카드 이름 (접근성 라벨용) */
  name: string;
  /** 문양/특수 색 */
  color: string;
  /** 배경 틴트 (특수패 배경) */
  tint: string;
  /** 카드 점수 (+5, +10, +25, -25, 0) */
  points: number;
  note: string | null;
}

/** 카드 1장의 표시용 스타일 (문양 색·기호·라벨·점수) 계산 */
export function cardFace(card: Card): CardFaceStyle {
  if (card.kind === 'normal') {
    const suit = SUIT_THEME[card.suit];
    const points = cardPoints(card);
    return {
      isSpecial: false,
      symbol: suit.symbol,
      corner: rankLabel(card.rank),
      name: `${suit.label} ${rankLabel(card.rank)}`,
      color: suit.color,
      tint: suit.tint,
      points,
      note: null,
    };
  }
  const special = SPECIAL_THEME[card.special];
  return {
    isSpecial: true,
    symbol: special.icon,
    corner: special.short,
    name: special.label,
    color: special.color,
    tint: special.tint,
    points: cardPoints(card),
    note: special.note,
  };
}

export const COMBO_LABELS: Readonly<Record<ComboType, string>> = {
  SINGLE: '싱글',
  DOG: '개',
  PAIR: '페어',
  TRIPLE: '트리플',
  FULL_HOUSE: '풀하우스',
  PAIR_SEQUENCE: '연속 페어',
  STRAIGHT: '스트레이트',
  BOMB_FOUR: '포카드 폭탄',
  BOMB_STRAIGHT_FLUSH: '스트레이트 플러시 폭탄',
};

export function comboLabel(type: ComboType): string {
  return COMBO_LABELS[type];
}

/** 카드 점수 표시 문자열 (0이면 null) */
export function pointsLabel(points: number): string | null {
  if (points === 0) return null;
  return points > 0 ? `+${points}` : `${points}`;
}
