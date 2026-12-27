/**
 * 합법 수 열거 (legal moves)
 *
 * 서버의 봇/타임아웃 자동 진행, 클라이언트의 "낼 수 있는 카드" 힌트,
 * 그리고 액션 퍼징 테스트의 기준으로 쓰인다.
 *
 * - 엔진의 evaluatePlay()/canFulfillWish()와 완전히 같은 규칙으로 판정한다.
 * - 후보 조합은 족보 유형별 생성기로 만들어(2^14 전수 탐색 없이) 빠르게 열거한다.
 * - 반환 각 항목은 실제 playCards()에 그대로 넘길 수 있는 cardIds와 문맥 반영 Combo다.
 */

import { type Card, type NormalCard, type SpecialCard, sortHand } from './cards.js';
import { type Combo, canFulfillWish, comboContainsNaturalRank, evaluatePlay } from './combos.js';
import type { GameState } from './game.js';
import { isSeat, type Seat } from './seats.js';

export interface LegalPlay {
  /** playCards()에 넘길 카드 ID 목록 (정렬됨) */
  cardIds: string[];
  /** 문맥(봉황 단일 값 등) 반영 조합 */
  combo: Combo;
  /** 차례가 아닌 플레이어의 오프턴 폭탄인지 */
  outOfTurnBomb: boolean;
  /** 마작을 포함해 소원 선언이 가능한 수인지 */
  canDeclareWish: boolean;
  /** 현재 걸린 소원 랭크를 실제 카드로 이행하는 수인지 */
  fulfillsWish: boolean;
}

function combinations<T>(items: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (items.length < k) return [];
  const out: T[][] = [];
  const acc: T[] = [];
  const pick = (start: number): void => {
    if (acc.length === k) {
      out.push(acc.slice());
      return;
    }
    const remainingNeeded = k - acc.length;
    for (let i = start; i <= items.length - remainingNeeded; i += 1) {
      acc.push(items[i]!);
      pick(i + 1);
      acc.pop();
    }
  };
  pick(0);
  return out;
}

/** 각 그룹에서 하나의 선택지를 골라 이어붙인 모든 조합 */
function cartesianChoices(groups: readonly (readonly Card[])[][]): Card[][] {
  let acc: Card[][] = [[]];
  for (const options of groups) {
    const next: Card[][] = [];
    for (const prefix of acc) {
      for (const option of options) next.push([...prefix, ...option]);
    }
    acc = next;
  }
  return acc;
}

function keyOf(cards: readonly Card[]): string {
  return cards
    .map((card) => card.id)
    .sort()
    .join(',');
}

/**
 * 손패에서 족보가 될 수 있는 모든 카드 집합을 생성한다 (합법/비합법 필터 전).
 * evaluatePlay()로 걸러내기 전의 상위집합이므로 실제보다 조금 많을 수 있다.
 */
export function enumerateCandidateCombos(hand: readonly Card[]): Card[][] {
  const results: Card[][] = [];
  const push = (cards: Card[]): void => {
    results.push(cards);
  };
  const normals = hand.filter((card): card is NormalCard => card.kind === 'normal');
  const specials = hand.filter((card): card is SpecialCard => card.kind === 'special');
  const phoenix = specials.find((card) => card.special === 'PHOENIX') ?? null;
  const mahjong = specials.find((card) => card.special === 'MAHJONG') ?? null;

  // 1) 단일 카드 — 일반/마작/개/봉황/용
  for (const card of hand) push([card]);

  const byRank = new Map<number, NormalCard[]>();
  for (const card of normals) {
    const arr = byRank.get(card.rank);
    if (arr) arr.push(card);
    else byRank.set(card.rank, [card]);
  }
  const ranks = [...byRank.keys()].sort((a, b) => a - b);

  // 2) 같은 랭크 그룹 — 페어/트리플/포카드(폭탄), 봉황 와일드 포함
  for (const rank of ranks) {
    const cards = byRank.get(rank)!;
    for (let k = 2; k <= Math.min(4, cards.length); k += 1) {
      for (const sub of combinations(cards, k)) push(sub);
    }
    if (phoenix) {
      if (cards.length >= 1) {
        for (const card of cards) push([card, phoenix]); // 페어
      }
      if (cards.length >= 2) {
        for (const sub of combinations(cards, 2)) push([...sub, phoenix]); // 트리플
      }
    }
  }

  // 3) 풀하우스 — 순수 트리플+페어, 봉황 포함(3+1+봉황 / 2+2+봉황)
  for (const tripleRank of ranks) {
    const tripleCards = byRank.get(tripleRank)!;
    for (const pairRank of ranks) {
      if (pairRank === tripleRank) continue;
      const pairCards = byRank.get(pairRank)!;
      if (tripleCards.length >= 3 && pairCards.length >= 2) {
        for (const tri of combinations(tripleCards, 3)) {
          for (const pair of combinations(pairCards, 2)) push([...tri, ...pair]);
        }
      }
      if (phoenix) {
        if (tripleCards.length >= 3 && pairCards.length >= 1) {
          for (const tri of combinations(tripleCards, 3)) {
            for (const one of pairCards) push([...tri, one, phoenix]);
          }
        }
        if (tripleCards.length >= 2 && pairCards.length >= 2) {
          for (const two of combinations(tripleCards, 2)) {
            for (const pair of combinations(pairCards, 2)) push([...two, ...pair, phoenix]);
          }
        }
      }
    }
  }

  // 4) 스트레이트 / 스트레이트 플러시 폭탄 (마작=1, 봉황은 빈 랭크 1개 대체)
  //    봉황은 손에 같은 랭크가 있어도 그 랭크를 대신해 쓸 수 있으므로,
  //    각 창(window)에 대해 "봉황 없이" + "랭크 r 하나를 봉황으로 대체"를 모두 만든다.
  const maxStraight = Math.min(14, hand.length);
  const straightGroups = (start: number, end: number, substitute: number | null): Card[][][] | null => {
    const groups: Card[][][] = [];
    for (let rank = start; rank <= end; rank += 1) {
      if (rank === 1) {
        if (!mahjong || substitute === 1) return null;
        groups.push([[mahjong]]);
        continue;
      }
      if (rank === substitute) {
        if (!phoenix) return null;
        groups.push([[phoenix]]);
        continue;
      }
      const cards = byRank.get(rank) ?? [];
      if (cards.length === 0) return null;
      groups.push(cards.map((card) => [card]));
    }
    return groups;
  };
  for (let len = 5; len <= maxStraight; len += 1) {
    for (let start = 1; start + len - 1 <= 14; start += 1) {
      const end = start + len - 1;
      const pure = straightGroups(start, end, null);
      if (pure) {
        for (const cards of cartesianChoices(pure)) push(cards);
      }
      if (phoenix) {
        for (let sub = Math.max(2, start); sub <= end; sub += 1) {
          const withPhoenix = straightGroups(start, end, sub);
          if (!withPhoenix) continue;
          for (const cards of cartesianChoices(withPhoenix)) push(cards);
        }
      }
    }
  }

  // 5) 연속 페어(계단) — 봉황은 한 랭크를 2장 대신 1장+봉황으로 채울 수 있다
  const maxPairs = Math.min(7, Math.floor(hand.length / 2));
  for (let pairs = 2; pairs <= maxPairs; pairs += 1) {
    for (let start = 2; start + pairs - 1 <= 14; start += 1) {
      const end = start + pairs - 1;
      const pairGroups = (phoenixRank: number | null): Card[][][] | null => {
        const groups: Card[][][] = [];
        for (let rank = start; rank <= end; rank += 1) {
          const cards = byRank.get(rank) ?? [];
          if (rank === phoenixRank) {
            if (!phoenix || cards.length === 0) return null;
            groups.push(cards.map((card) => [card, phoenix]));
          } else {
            if (cards.length < 2) return null;
            groups.push(combinations(cards, 2));
          }
        }
        return groups;
      };
      const pure = pairGroups(null);
      if (pure) {
        for (const cards of cartesianChoices(pure)) push(cards);
      }
      if (phoenix) {
        for (let rank = start; rank <= end; rank += 1) {
          const withPhoenix = pairGroups(rank);
          if (!withPhoenix) continue;
          for (const cards of cartesianChoices(withPhoenix)) push(cards);
        }
      }
    }
  }

  // 중복 제거
  const seen = new Set<string>();
  const unique: Card[][] = [];
  for (const cards of results) {
    const sorted = sortHand(cards);
    const key = keyOf(sorted);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(sorted);
  }
  return unique;
}

/**
 * 현재 상태에서 해당 좌석이 합법적으로 낼 수 있는 모든 플레이를 열거한다.
 * - PLAY 페이즈가 아니거나 손패가 비었으면 빈 배열.
 * - 차례인 플레이어: 리드/추종 합법 수 + 소원 이행 강제 반영.
 * - 차례가 아닌 플레이어: 현재 트릭을 이기는 오프턴 폭탄만.
 */
export function getLegalPlays(state: GameState, seat: Seat): LegalPlay[] {
  if (!isSeat(seat)) return [];
  if (state.phase !== 'PLAY') return [];
  const hand = state.hands[seat];
  if (!hand || hand.length === 0) return [];

  const top = state.currentPlay ? state.currentPlay.combo : null;
  const outOfTurn = state.turnSeat !== seat;
  if (outOfTurn && top === null) return [];

  const wishRank = state.wish ? state.wish.rank : null;
  const forcedWish =
    !outOfTurn && wishRank !== null && canFulfillWish(hand, top, wishRank);

  const legal: LegalPlay[] = [];
  for (const cards of enumerateCandidateCombos(hand)) {
    const evaluated = evaluatePlay(cards, top);
    if (!evaluated.ok) continue;
    const combo = evaluated.combo;
    if (outOfTurn && !combo.isBomb) continue;
    const fulfillsWish = wishRank !== null && comboContainsNaturalRank(combo, wishRank);
    if (forcedWish && !fulfillsWish) continue;
    legal.push({
      cardIds: combo.cards.map((card) => card.id),
      combo,
      outOfTurnBomb: outOfTurn,
      canDeclareWish: combo.cards.some((card) => card.kind === 'special' && card.special === 'MAHJONG'),
      fulfillsWish,
    });
  }
  legal.sort((a, b) => a.cardIds.join(',').localeCompare(b.cardIds.join(',')));
  return legal;
}
