import { describe, expect, it } from 'vitest';
import {
  SEATS,
  type Seat,
  createMatch,
  decideGrandCall,
  decideSmallCall,
  getPlayerView,
  pass,
  playCards,
  submitExchange,
} from '../src';
import { DOG, MAHJONG, fillPostHands, playOutSeat, startPlay } from './helpers';

function advanceToExchange(seed: number) {
  let state = createMatch({ seed });
  for (const seat of SEATS) state = decideGrandCall(state, seat, false);
  return state;
}

describe('getPlayerView — 비공개 정보 필터링', () => {
  it('교환 단계: 다른 플레이어의 교환 선택/손패/남은 덱은 뷰에 없다', () => {
    let state = advanceToExchange(101);
    const pick0 = {
      toNext: state.hands[0][0]!.id,
      toPartner: state.hands[0][1]!.id,
      toPrevious: state.hands[0][2]!.id,
    };
    state = submitExchange(state, 0, pick0);

    const view1 = getPlayerView(state, 1);
    expect(view1.you).toBe(1);
    expect(view1.phase).toBe('EXCHANGE');
    expect(view1.status).toBe('EXCHANGE_PICK');
    expect(view1.legal.mustSubmitExchange).toBe(true);
    expect(view1.exchangeSubmitted).toEqual([true, false, false, false]);
    expect(view1.yourExchangePick).toBeNull();
    expect(view1.hand).toHaveLength(14);

    const json1 = JSON.stringify(view1);
    expect(json1).not.toContain('"deckRemaining":');
    expect('deckRemaining' in view1).toBe(false);
    expect('hands' in view1).toBe(false);
    expect('exchangePicks' in view1).toBe(false);
    // seat0이 고른 카드(아직 seat0 손에 있음)와 seat0의 나머지 손패가 뷰에 없어야 한다
    for (const card of state.hands[0]) {
      expect(json1).not.toContain(`"${card.id}"`);
    }
    // 내가 고르지 않은 내 손패 외의 카드도 없어야 한다
    for (const card of state.hands[2].concat(state.hands[3])) {
      expect(json1).not.toContain(`"${card.id}"`);
    }
    // 남은 덱 카드들도 없어야 한다(이미 소진되어 빈 배열)
    expect(view1.deckRemainingCount).toBe(0);
  });

  it('교환 완료 후: 내 손패와 내가 받은 카드만 보이고, 다른 사람 손패는 보이지 않는다', () => {
    let state = advanceToExchange(202);
    const picks = state.hands.map((hand) => ({
      toNext: hand[0]!.id,
      toPartner: hand[1]!.id,
      toPrevious: hand[2]!.id,
    }));
    for (const seat of SEATS) state = submitExchange(state, seat, picks[seat]!);

    // 교환 직후 바로 PLAY — 참새 보유자가 리드(YOUR_LEAD), 나머지는 WAITING이지만 아직 첫 패 전이라 스몰티츄 가능
    const holder = SEATS.find((seat) => state.hands[seat].some((c) => c.id === MAHJONG))!;
    expect(state.phase).toBe('PLAY');
    for (const viewer of SEATS) {
      const view = getPlayerView(state, viewer);
      expect(view.phase).toBe('PLAY');
      expect(view.status).toBe(viewer === holder ? 'YOUR_LEAD' : 'WAITING');
      expect(view.hand.map((c) => c.id).sort()).toEqual(state.hands[viewer].map((c) => c.id).sort());
      expect(view.received).toHaveLength(3);
      expect(view.received.every((r) => r.card.id !== undefined && r.from !== viewer)).toBe(true);
      expect(view.exchangeSubmitted).toEqual([true, true, true, true]);
      expect(view.yourExchangePick).toEqual(picks[viewer]);
      expect(view.legal.canCallSmall).toBe(true);
      expect(view.legal.canCallGrand).toBe(false);

      const json = JSON.stringify(view);
      // 내가 교환으로 보내준 카드는 내 뷰(yourExchangePick)에 정당하게 포함된다
      const myGiven = new Set(Object.values(view.yourExchangePick ?? {}));
      for (const other of SEATS) {
        if (other === viewer) continue;
        for (const card of state.hands[other]) {
          if (myGiven.has(card.id)) continue;
          expect(json).not.toContain(`"${card.id}"`);
        }
      }
      // 내가 받은 카드는 내 손패 목록에 포함되어 공개된다
      for (const r of view.received) {
        expect(view.hand.some((c) => c.id === r.card.id)).toBe(true);
      }
    }

    // 교환 직후 PLAY에서 한 좌석이 스몰티츄를 선언하면 그 좌석만 canCallSmall=false
    const called = decideSmallCall(state, 0, true);
    expect(called.phase).toBe('PLAY');
    expect(getPlayerView(called, 0).legal.canCallSmall).toBe(false);
    expect(getPlayerView(called, 0).smallCalls[0]).toBe(true);
    expect(getPlayerView(called, 1).legal.canCallSmall).toBe(true);
  });
});

describe('getPlayerView — 단계별 합법 행동/상태 안내', () => {
  it('PLAY 시작: 마작 보유자가 YOUR_LEAD, 나머지는 WAITING', () => {
    const state = startPlay(fillPostHands({ 0: [MAHJONG, 'SUN-2'] }));
    const holder = SEATS.find((s) => state.hands[s].some((c) => c.id === MAHJONG))!;
    const viewHolder = getPlayerView(state, holder);
    expect(viewHolder.status).toBe('YOUR_LEAD');
    expect(viewHolder.legal.isYourTurn).toBe(true);
    expect(viewHolder.legal.canPass).toBe(false);
    expect(viewHolder.legal.mustFulfillWish).toBe(false);
    expect(viewHolder.legal.canCallSmall).toBe(true);
    expect(viewHolder.legal.canPlayOutOfTurnBomb).toBe(false);
    expect(viewHolder.handCounts).toEqual([14, 14, 14, 14]);
    expect(viewHolder.deckRemainingCount).toBe(0);

    const other = (holder + 1) % 4 as Seat;
    const viewOther = getPlayerView(state, other);
    expect(viewOther.status).toBe('WAITING');
    expect(viewOther.legal.isYourTurn).toBe(false);
    expect(viewOther.legal.canCallSmall).toBe(true);
  });

  it('소원이 걸리면 이행 가능한 플레이어에게 mustFulfillWish=true, canPass=false', () => {
    let state = startPlay(fillPostHands({ 0: [MAHJONG, 'SUN-2'], 1: ['MOON-9'] }));
    const holder = SEATS.find((s) => state.hands[s].some((c) => c.id === MAHJONG))!;
    expect(holder).toBe(0);
    state = playCards(state, 0, [MAHJONG], { wish: 9 });

    const view1 = getPlayerView(state, 1);
    expect(view1.status).toBe('YOUR_TURN');
    expect(view1.wish).toEqual({ rank: 9, bySeat: 0 });
    expect(view1.legal.isYourTurn).toBe(true);
    expect(view1.legal.mustFulfillWish).toBe(true);
    expect(view1.legal.canPass).toBe(false);
    expect(view1.legal.canPlayOutOfTurnBomb).toBe(false);

    const view2 = getPlayerView(state, 2);
    expect(view2.legal.mustFulfillWish).toBe(false);
    expect(view2.legal.isYourTurn).toBe(false);
    expect(view2.legal.canPlayOutOfTurnBomb).toBe(true); // 트릭이 살아 있으면 오프턴 폭탄 시도 가능

    const view0 = getPlayerView(state, 0);
    expect(view0.status).toBe('WAITING');
    expect(view0.legal.canCallSmall).toBe(false); // 이미 첫 카드를 냄
    expect(view0.trickPlays).toHaveLength(1);
    expect(view0.trickPlays[0]!.combo.cards.map((c) => c.id)).toEqual([MAHJONG]);
  });

  it('용 양도 단계: 용을 낸 플레이어만 DRAGON_GIFT_DECISION', () => {
    let state = startPlay(fillPostHands({ 0: [MAHJONG, 'DRAGON'] }));
    state = playCards(state, 0, ['DRAGON']);
    state = pass(state, 1);
    state = pass(state, 2);
    state = pass(state, 3);
    expect(state.phase).toBe('DRAGON_GIFT');

    const view0 = getPlayerView(state, 0);
    expect(view0.status).toBe('DRAGON_GIFT_DECISION');
    expect(view0.legal.mustChooseDragonGift).toBe(true);
    expect(view0.pendingDragonGift).toEqual({ seat: 0 });

    const view1 = getPlayerView(state, 1);
    expect(view1.status).toBe('DRAGON_GIFT_WAITING');
    expect(view1.legal.mustChooseDragonGift).toBe(false);
  });

  it('라운드 종료 시 모든 뷰에 결과가 공개되지만 꼴찌의 남은 손패는 노출되지 않는다', () => {
    let state = startPlay(fillPostHands({ 0: [MAHJONG], 3: [DOG] }));
    state = playOutSeat(state, 0);
    state = playOutSeat(state, 1);
    state = playOutSeat(state, 2);
    expect(state.phase).toBe('ROUND_END');

    for (const viewer of SEATS) {
      const view = getPlayerView(state, viewer);
      expect(view.status).toBe('ROUND_END');
      expect(view.roundResult).not.toBeNull();
      expect(view.roundResult!.scoresAfter).toEqual(state.scores);
      expect(view.roundResult!.finishOrder).toEqual([0, 1, 2]);
      expect(view.legal.isYourTurn).toBe(false);
      expect(view.legal.canCallSmall).toBe(false);
      if (viewer !== 3 && state.hands[3].length > 0) {
        const json = JSON.stringify(view);
        const myGiven = new Set(Object.values(view.yourExchangePick ?? {}));
        for (const card of state.hands[3]) {
          if (myGiven.has(card.id)) continue;
          expect(json).not.toContain(`"${card.id}"`);
        }
      }
    }
  });
});

describe('getPlayerView — 복사본 반환(뷰 조작이 상태에 영향 없음)', () => {
  it('뷰 배열/객체를 변경해도 GameState는 그대로다', () => {
    let state = createMatch({ seed: 55 });
    for (const seat of SEATS) state = decideGrandCall(state, seat, false);
    const picks = state.hands.map((hand) => ({
      toNext: hand[0]!.id,
      toPartner: hand[1]!.id,
      toPrevious: hand[2]!.id,
    }));
    for (const seat of SEATS) state = submitExchange(state, seat, picks[seat]!);
    expect(state.phase).toBe('PLAY');

    const before = JSON.stringify(state);
    const view = getPlayerView(state, 0);
    view.hand.pop();
    view.hand.push(view.hand[0]!);
    view.scores[0] = 99999;
    view.handCounts[0] = 123;
    if (view.currentPlay) view.currentPlay.combo.cards.pop();

    expect(JSON.stringify(state)).toBe(before);

    const view2 = getPlayerView(state, 0);
    expect(view2.hand).toHaveLength(14);
    expect(view2.scores[0]).toBe(0);
    expect(JSON.parse(JSON.stringify(view2))).toEqual(view2);
  });
});
