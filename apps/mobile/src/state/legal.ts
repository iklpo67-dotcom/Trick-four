/**
 * 합법 수 힌트 — 서버가 준 `PlayerView`만으로 로컬 엔진(getLegalPlays)을 부분 상태에 적용해 계산한다.
 *
 * 서버의 `apps/server/test/helpers.ts`의 `decideFromView`와 같은 방식:
 * getLegalPlays는 phase · turnSeat · wish · currentPlay · (내) hands만 사용하므로
 * 나머지 필드를 빈 값으로 둔 부분 GameState로도 판정이 동일하다.
 */

import {
  getLegalPlays,
  type Card,
  type GameState,
  type LegalPlay,
  type PlayerView,
} from '@trickfour/game-engine';

/** PlayerView에서 합법 수 판정에 필요한 부분 GameState를 만든다 */
export function buildPartialStateFromView(view: PlayerView): GameState {
  const hands: Card[][] = [[], [], [], []];
  hands[view.you] = view.hand;
  return {
    phase: view.phase,
    turnSeat: view.turnSeat,
    wish: view.wish,
    currentPlay: view.currentPlay,
    hands,
  } as unknown as GameState;
}

/**
 * 현재 뷰에서 내가 낼 수 있는 모든 합법 수.
 * - 내 차례: 리드/추종 합법 수 (소원 이행 강제 반영)
 * - 다른 사람 차례: 오프턴 폭탄 합법 수 (트릭이 살아 있을 때만)
 */
export function getViewLegalPlays(view: PlayerView): LegalPlay[] {
  if (view.phase !== 'PLAY' || view.hand.length === 0) return [];
  return getLegalPlays(buildPartialStateFromView(view), view.you);
}

/** 합법 수에 한 번이라도 등장하는 카드 ID 집합 (손패 하이라이트용) */
export function playableCardIds(plays: readonly LegalPlay[]): Set<string> {
  const ids = new Set<string>();
  for (const play of plays) {
    for (const id of play.cardIds) ids.add(id);
  }
  return ids;
}

function idSetKey(ids: readonly string[]): string {
  return [...ids].sort().join(',');
}

/** 선택한 카드 집합과 정확히 일치하는 합법 수 찾기 (없으면 null) */
export function findMatchingPlay(plays: readonly LegalPlay[], selectedIds: readonly string[]): LegalPlay | null {
  if (selectedIds.length === 0) return null;
  const key = idSetKey(selectedIds);
  return plays.find((play) => idSetKey(play.cardIds) === key) ?? null;
}

/** 카드 선택 토글 (선택 순서 유지) */
export function toggleCardSelection(selectedIds: readonly string[], cardId: string): string[] {
  if (selectedIds.includes(cardId)) return selectedIds.filter((id) => id !== cardId);
  return [...selectedIds, cardId];
}

/**
 * 새 상태가 왔을 때 유지할 카드 선택을 계산한다.
 * - PLAY 단계에서는 내 손패에 아직 있는 카드만 남긴다
 *   (내가 내서 손패가 줄었거나 새 라운드·교환으로 손패가 바뀐 카드는 자연스럽게 정리된다).
 * - PLAY 단계가 아니면(라운드/매치 종료·콜·교환 등) 선택을 모두 비운다.
 *
 * 다른 사람이 패를 내거나 패스해 상태가 갱신돼도 내가 미리 골라 둔 선택이 유지되도록 하는 데 쓴다.
 */
export function retainSelectedInHand(
  selectedIds: readonly string[],
  view: Pick<PlayerView, 'phase' | 'hand'>,
): string[] {
  if (view.phase !== 'PLAY') return [];
  const handIds = new Set(view.hand.map((card) => card.id));
  return selectedIds.filter((id) => handIds.has(id));
}

export type ExchangeSlot = 'toNext' | 'toPartner' | 'toPrevious';

export type ExchangeSlots = Record<ExchangeSlot, string | null>;

export const EMPTY_EXCHANGE_SLOTS: ExchangeSlots = { toNext: null, toPartner: null, toPrevious: null };

// 패 교환 자동 진행 순서: 왼쪽 상대 → 오른쪽 상대 → 팀원(마지막)
export const EXCHANGE_SLOT_ORDER: readonly ExchangeSlot[] = ['toPrevious', 'toNext', 'toPartner'];

/**
 * 교환 슬롯에 카드 배정.
 * - 같은 슬롯에 같은 카드를 다시 넣으면 해제한다(토글).
 * - 이미 다른 슬롯에 있는 카드면 그 슬롯에서 빼고 현재 슬롯에 넣는다 (중복 배정 불가).
 * - 현재 슬롯에 다른 카드가 있으면 교체한다.
 */
export function assignExchangeCard(slots: ExchangeSlots, slot: ExchangeSlot, cardId: string): ExchangeSlots {
  if (slots[slot] === cardId) return { ...slots, [slot]: null };
  const next: ExchangeSlots = { ...slots };
  for (const key of EXCHANGE_SLOT_ORDER) {
    if (next[key] === cardId) next[key] = null;
  }
  next[slot] = cardId;
  return next;
}

/** 슬롯에서 카드 제거 */
export function clearExchangeSlot(slots: ExchangeSlots, slot: ExchangeSlot): ExchangeSlots {
  return { ...slots, [slot]: null };
}

/** 세 슬롯이 모두 서로 다른 카드로 채워졌는지 */
export function isExchangeComplete(slots: ExchangeSlots): boolean {
  const ids = [slots.toNext, slots.toPartner, slots.toPrevious];
  return ids.every((id): id is string => typeof id === 'string' && id.length > 0) && new Set(ids).size === 3;
}

/** 교환 슬롯에서 다음에 채울 빈 슬롯 (없으면 null) */
export function firstEmptySlot(slots: ExchangeSlots): ExchangeSlot | null {
  for (const key of EXCHANGE_SLOT_ORDER) {
    if (slots[key] === null) return key;
  }
  return null;
}

/** 카드 ID로 내 손패의 카드 찾기 */
export function findHandCard(view: PlayerView, cardId: string): Card | null {
  return view.hand.find((card) => card.id === cardId) ?? null;
}
