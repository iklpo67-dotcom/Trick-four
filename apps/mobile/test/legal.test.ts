import { describe, expect, it } from 'vitest';

import { chooseBotAction, getLegalPlays } from '@trickfour/game-engine';

import type { ClientAction } from '../src/net/protocol';
import {
  EMPTY_EXCHANGE_SLOTS,
  assignExchangeCard,
  clearExchangeSlot,
  findMatchingPlay,
  firstEmptySlot,
  getViewLegalPlays,
  isExchangeComplete,
  playableCardIds,
  toggleCardSelection,
} from '../src/state/legal';
import { OfflineMatch } from '../src/state/offlineMatch';

describe('뷰 기반 합법 수 힌트 (getViewLegalPlays)', () => {
  it('전체 매치 진행 중 사람 차례마다 뷰로 계산한 합법 수가 엔진 원본과 완전히 같다', () => {
    const match = new OfflineMatch({ seed: 1234, targetScore: 1000 });
    let compared = 0;
    let steps = 0;

    const compareIfHumanPlayTurn = () => {
      if (match.phase === 'PLAY' && match.needsHumanAction()) {
        const view = match.view;
        const fromView = getViewLegalPlays(view)
          .map((play) => play.cardIds.join(','))
          .sort();
        const fromState = getLegalPlays(match.peekState(), match.you)
          .map((play) => play.cardIds.join(','))
          .sort();
        expect(fromView).toEqual(fromState);
        compared += 1;
      }
    };

    while (match.phase !== 'MATCH_END' && steps < 20_000) {
      steps += 1;
      compareIfHumanPlayTurn();
      if (match.phase === 'ROUND_END') {
        expect(match.beginNextRound(500 + steps).ok).toBe(true);
        continue;
      }
      if (match.stepBot()) continue;
      if (match.needsHumanAction()) {
        const action = chooseBotAction(match.peekState(), match.you) as ClientAction | null;
        expect(action).not.toBeNull();
        expect(match.applyHumanAction(action!).ok).toBe(true);
        continue;
      }
      throw new Error(`stuck: ${match.phase}`);
    }

    expect(match.phase).toBe('MATCH_END');
    expect(compared).toBeGreaterThan(20);
  });

  it('PLAY가 아니면 합법 수가 비어 있다 (GRAND_CALL 뷰)', () => {
    const match = new OfflineMatch({ seed: 4 });
    expect(getViewLegalPlays(match.view)).toEqual([]);
  });

  it('findMatchingPlay는 선택 카드 순서와 무관하게 일치하는 합법 수를 찾는다', () => {
    const match = new OfflineMatch({ seed: 8 });
    // EXCHANGE → SMALL_CALL → PLAY로 보낸 뒤 사람 차례까지 진행
    match.advanceBots();
    match.applyHumanAction({ type: 'decideGrandCall', call: false });
    match.advanceBots();
    const hand = match.view.hand;
    match.applyHumanAction({
      type: 'submitExchange',
      pick: { toNext: hand[0]!.id, toPartner: hand[1]!.id, toPrevious: hand[2]!.id },
    });
    match.advanceBots();
    match.applyHumanAction({ type: 'decideSmallCall', call: false });
    let guard = 0;
    while (match.view.phase === 'PLAY' && match.view.turnSeat !== 0 && guard < 100) {
      guard += 1;
      if (!match.stepBot()) break;
    }
    expect(match.phase).toBe('PLAY');
    if (match.view.turnSeat !== 0) return; // 사람이 아웃했을 수 있음 — 시드상 보통 도달하지만 방어

    const legal = getViewLegalPlays(match.view);
    expect(legal.length).toBeGreaterThan(0);
    const play = legal[0]!;
    expect(findMatchingPlay(legal, play.cardIds)).not.toBeNull();
    expect(findMatchingPlay(legal, [...play.cardIds].reverse())?.cardIds).toEqual(play.cardIds);
    expect(findMatchingPlay(legal, [])).toBeNull();
    // 합법 수에 없는 카드 조합(모든 손패 카드)은 보통 일치하지 않는다
    const allCards = match.view.hand.map((card) => card.id);
    if (allCards.length > play.cardIds.length || !legal.some((p) => p.cardIds.length === allCards.length)) {
      expect(findMatchingPlay(legal, allCards)).toBeNull();
    }
    const playable = playableCardIds(legal);
    for (const id of play.cardIds) expect(playable.has(id)).toBe(true);
  });

  it('toggleCardSelection은 선택/해제를 토글한다', () => {
    expect(toggleCardSelection([], 'SUN-5')).toEqual(['SUN-5']);
    expect(toggleCardSelection(['SUN-5'], 'MOON-7')).toEqual(['SUN-5', 'MOON-7']);
    expect(toggleCardSelection(['SUN-5', 'MOON-7'], 'SUN-5')).toEqual(['MOON-7']);
  });
});

describe('교환 슬롯 헬퍼', () => {
  it('세 슬롯에 서로 다른 카드 3장이 채워져야 완료된다', () => {
    let slots = { ...EMPTY_EXCHANGE_SLOTS };
    expect(isExchangeComplete(slots)).toBe(false);
    expect(firstEmptySlot(slots)).toBe('toPrevious');

    slots = assignExchangeCard(slots, 'toPrevious', 'SUN-5');
    expect(firstEmptySlot(slots)).toBe('toPartner');
    slots = assignExchangeCard(slots, 'toPartner', 'MOON-7');
    slots = assignExchangeCard(slots, 'toNext', 'STAR-9');
    expect(slots).toEqual({ toNext: 'STAR-9', toPartner: 'MOON-7', toPrevious: 'SUN-5' });
    expect(isExchangeComplete(slots)).toBe(true);
    expect(firstEmptySlot(slots)).toBeNull();

    // 같은 카드를 다른 슬롯에 배정하면 원래 슬롯에서 빠진다 (중복 불가)
    slots = assignExchangeCard(slots, 'toNext', 'SUN-5');
    expect(slots.toPrevious).toBeNull();
    expect(slots.toNext).toBe('SUN-5');
    expect(isExchangeComplete(slots)).toBe(false);

    // 같은 슬롯에 같은 카드를 다시 넣으면 해제
    slots = assignExchangeCard(slots, 'toNext', 'SUN-5');
    expect(slots.toNext).toBeNull();

    slots = clearExchangeSlot(slots, 'toPartner');
    expect(slots.toPartner).toBeNull();
  });
});
