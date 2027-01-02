import { describe, expect, it } from 'vitest';

import { chooseBotAction, getLegalPlays } from '@trickfour/game-engine';

import type { ClientAction } from '../src/net/protocol';
import {
  EMPTY_EXCHANGE_SLOTS,
  EXCHANGE_SLOT_ORDER,
  assignExchangeCard,
  clearExchangeSlot,
  findMatchingPlay,
  firstEmptySlot,
  getViewLegalPlays,
  isExchangeComplete,
  playableCardIds,
  retainSelectedInHand,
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
    // EXCHANGE → 바로 PLAY로 보낸 뒤 사람 차례까지 진행
    match.advanceBots();
    match.applyHumanAction({ type: 'decideGrandCall', call: false });
    match.advanceBots();
    const hand = match.view.hand;
    match.applyHumanAction({
      type: 'submitExchange',
      pick: { toNext: hand[0]!.id, toPartner: hand[1]!.id, toPrevious: hand[2]!.id },
    });
    match.advanceBots();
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

describe('대기 중 카드 미리 선택 유지 (retainSelectedInHand)', () => {
  it('다른 사람이 패를 내/pass해 상태가 갱신돼도 손패에 남아 있는 선택은 그대로 유지한다', () => {
    const match = new OfflineMatch({ seed: 2027, targetScore: 1000 });
    // 사람 차례의 PLAY 뷰까지 진행
    let guard = 0;
    while (guard < 500) {
      guard += 1;
      if (match.phase === 'PLAY' && match.needsHumanAction()) break;
      if (match.phase === 'ROUND_END') {
        expect(match.beginNextRound(900 + guard).ok).toBe(true);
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
    expect(match.phase).toBe('PLAY');

    const handBefore = match.view.hand;
    expect(handBefore.length).toBeGreaterThan(1);
    const picked = [handBefore[0]!.id, handBefore[handBefore.length - 1]!.id];

    // 내가 낼 수 있는 한 조합을 내고, 다음 사람 차례(대기) 뷰가 됐을 때
    const action = chooseBotAction(match.peekState(), match.you) as ClientAction | null;
    expect(action).not.toBeNull();
    expect(match.applyHumanAction(action!).ok).toBe(true);
    // 봇들이 지나가 내 차례가 다시 돌아올 때까지 미리 골라 둔 선택이 유지되는지
    let steps = 0;
    while (steps < 20 && !match.needsHumanAction()) {
      steps += 1;
      if (!match.stepBot()) break;
    }
    const after = retainSelectedInHand(picked, match.view);
    // 손패에 아직 남아 있는 선택만 유지된다 (낸 카드는 자동으로 빠진다)
    for (const id of after) {
      expect(match.view.hand.some((card) => card.id === id)).toBe(true);
    }
    const expected = picked.filter((id) => match.view.hand.some((card) => card.id === id));
    expect(after).toEqual(expected);
  });

  it('PLAY 단계가 아니면(콜·교환·라운드 종료) 선택을 모두 비운다', () => {
    const view = new OfflineMatch({ seed: 7 }).view;
    expect(view.phase).toBe('GRAND_CALL');
    const ids = view.hand.slice(0, 2).map((card) => card.id);
    expect(retainSelectedInHand(ids, view)).toEqual([]);
    expect(retainSelectedInHand(ids, { ...view, phase: 'EXCHANGE' })).toEqual([]);
    expect(retainSelectedInHand(ids, { ...view, phase: 'ROUND_END' })).toEqual([]);
    expect(retainSelectedInHand(ids, { ...view, phase: 'PLAY' })).toEqual(ids);
    // 손패에 없는 카드 ID는 제거된다
    expect(retainSelectedInHand([...ids, 'GHOST-CARD'], { ...view, phase: 'PLAY' })).toEqual(ids);
  });
});

describe('교환 슬롯 헬퍼', () => {
  it('세 슬롯에 서로 다른 카드 3장이 채워져야 완료된다', () => {
    // 자동 진행 순서는 상대 2명 먼저(왼쪽 → 오른쪽), 팀원 마지막
    expect(EXCHANGE_SLOT_ORDER).toEqual(['toPrevious', 'toNext', 'toPartner']);

    let slots = { ...EMPTY_EXCHANGE_SLOTS };
    expect(isExchangeComplete(slots)).toBe(false);
    expect(firstEmptySlot(slots)).toBe('toPrevious');

    slots = assignExchangeCard(slots, 'toPrevious', 'SUN-5');
    expect(firstEmptySlot(slots)).toBe('toNext');
    slots = assignExchangeCard(slots, 'toNext', 'STAR-9');
    expect(firstEmptySlot(slots)).toBe('toPartner');
    slots = assignExchangeCard(slots, 'toPartner', 'MOON-7');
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
