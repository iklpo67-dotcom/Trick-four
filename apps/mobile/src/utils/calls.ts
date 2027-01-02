/**
 * 콜(스몰티츄 / 라지티츄) 표시 유틸.
 *
 * 엔진 내부 enum/프로토콜 키는 GRAND / SMALL 그대로 유지하고(호환성), 사용자에게 보이는
 * 명칭만 스몰티츄 · 라지티츄로 통일한다.
 */

import type { PlayerView, Seat } from '@trickfour/game-engine';

export type CallKind = 'GRAND' | 'SMALL';

export interface CallDeclaration {
  seat: Seat;
  kind: CallKind;
}

export interface CallVisual {
  kind: CallKind;
  /** 짧은 아이콘 */
  icon: string;
  /** 사용자 표시 명칭 */
  label: string;
  /** 아이콘 + 명칭 (예: '🔥 라지티츄') */
  badge: string;
  /** 좌석 카드 테두리 */
  border: string;
  /** 좌석 카드 배경 */
  surface: string;
  /** 배지 배경 */
  badgeBg: string;
  /** 배지 글자색 */
  badgeText: string;
  /** 강조 글로우 */
  glow: string;
  /** 팀 기여 점수 설명 */
  points: string;
}

export const CALL_VISUAL: Readonly<Record<CallKind, CallVisual>> = {
  GRAND: {
    kind: 'GRAND',
    icon: '🔥',
    label: '라지티츄',
    badge: '🔥 라지티츄',
    border: '#FFB020',
    surface: '#4A1E10',
    badgeBg: '#FFD24A',
    badgeText: '#3A1500',
    glow: '#FF6B35',
    points: '+200 / −200',
  },
  SMALL: {
    kind: 'SMALL',
    icon: '★',
    label: '스몰티츄',
    badge: '★ 스몰티츄',
    border: '#38BDF8',
    surface: '#0A3550',
    badgeBg: '#7DD3FC',
    badgeText: '#04263D',
    glow: '#38BDF8',
    points: '+100 / −100',
  },
};

export interface CallFeltTheme {
  /** 테이블 펠트 배경색 */
  backgroundColor: string;
  /** 테이블 펠트 테두리색 */
  borderColor: string;
}

/**
 * 활성 콜에 따라 바뀌는 테이블 펠트 색.
 * - 라지티츄: 짙은 버건디/앰버 — 흰 카드가 선명하게 돋보이고 기본 다크 그린과 확연히 구분된다.
 * - 스몰티츄: 짙은 네이비/스카이 — ★ 스몰티츄 시안 배지와 톤을 맞춘다.
 */
export const CALL_FELT: Readonly<Record<CallKind, CallFeltTheme>> = {
  GRAND: { backgroundColor: '#2B1410', borderColor: '#D97706' },
  SMALL: { backgroundColor: '#0D2538', borderColor: '#38BDF8' },
};

const SEAT_ORDER: readonly Seat[] = [0, 1, 2, 3];

/**
 * 현재 라운드의 활성 콜에 따른 테이블 펠트 테마.
 * - 선언 없음: null (기본 펠트 색 유지)
 * - 라지티츄가 1명 이상: 버건디/골드 (스몰티츄보다 우선)
 * - 스몰티츄만 1명 이상: 네이비/스카이
 */
export function callFeltTheme(view: PlayerView | null | undefined): CallFeltTheme | null {
  if (!view) return null;
  let smallDeclared = false;
  for (const seat of SEAT_ORDER) {
    if (view.grandCalls[seat]) return CALL_FELT.GRAND;
    if (view.smallCalls[seat]) smallDeclared = true;
  }
  return smallDeclared ? CALL_FELT.SMALL : null;
}

/** 좌석이 현재 라지티츄/스몰티츄를 선언했는지 (라지티츄 우선) */
export function callOfSeat(view: PlayerView, seat: Seat): CallKind | null {
  if (view.grandCalls[seat]) return 'GRAND';
  if (view.smallCalls[seat]) return 'SMALL';
  return null;
}

/** 현재 라운드에서 선언된 콜 목록 (좌석 순, 라지티츄 먼저 표시) */
export function activeCalls(view: PlayerView): CallDeclaration[] {
  const out: CallDeclaration[] = [];
  for (const seat of SEAT_ORDER) {
    const kind = callOfSeat(view, seat);
    if (kind) out.push({ seat, kind });
  }
  return out.sort((a, b) => (a.kind === b.kind ? a.seat - b.seat : a.kind === 'GRAND' ? -1 : 1));
}

/**
 * 이전 뷰와 새 뷰를 비교해 "이번 갱신에서 새로 선언된 콜"만 뽑는다.
 * 라운드가 바뀌거나 이전 뷰가 없으면(재접속·관전 합류) 알리지 않는다.
 */
export function newlyDeclaredCalls(
  previous: PlayerView | null | undefined,
  next: PlayerView | null | undefined,
): CallDeclaration[] {
  if (!previous || !next) return [];
  if (previous.roundNumber !== next.roundNumber) return [];
  const out: CallDeclaration[] = [];
  for (const seat of SEAT_ORDER) {
    if (!previous.grandCalls[seat] && next.grandCalls[seat]) out.push({ seat, kind: 'GRAND' });
    if (!previous.smallCalls[seat] && next.smallCalls[seat]) out.push({ seat, kind: 'SMALL' });
  }
  return out;
}

/**
 * 선언 알림 문구.
 * - 내가 선언: "🔥 내가 라지티츄를 선언했습니다! (+200 / −200)"
 * - 다른 사람: "★ AI 달(상대)님이 스몰티츄를 선언했습니다! (+100 / −100)"
 */
export function callNoticeText(
  declaration: CallDeclaration,
  you: Seat,
  nameOf: (seat: Seat) => string,
  relationOf: (seat: Seat) => string,
): string {
  const visual = CALL_VISUAL[declaration.kind];
  if (declaration.seat === you) {
    return `${visual.badge} 선언! 내가 ${visual.label}를 선언했습니다 (${visual.points})`;
  }
  return `${visual.badge} — ${nameOf(declaration.seat)}(${relationOf(declaration.seat)})님이 ${visual.label}를 선언했습니다! (${visual.points})`;
}

/** 활성 콜 현황 바에 넣을 짧은 표시 (예: "나", "AI 달(상대)") */
export function callerDisplay(seat: Seat, you: Seat, nameOf: (seat: Seat) => string, relationOf: (seat: Seat) => string): string {
  if (seat === you) return '나';
  return `${nameOf(seat)}(${relationOf(seat)})`;
}
