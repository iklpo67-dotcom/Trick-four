/**
 * 플레이어별 뷰 필터링 (치트 방지)
 *
 * 서버는 GameState 전체를 보관하지만 클라이언트에는 getPlayerView(state, seat) 결과만 보낸다.
 * - 다른 플레이어의 손패, 남은 덱, 다른 플레이어의 교환 선택은 절대 포함되지 않는다.
 * - 공개 정보(낸 카드, 트릭 더미 점수, 콜 선언, 소원, 아웃 순서, 결과)만 포함한다.
 */

import { type Card, cardsPoints, sortHand } from './cards.js';
import { type Combo, canFulfillWish } from './combos.js';
import type {
  ExchangePick,
  GamePhase,
  GameState,
  ReceivedCard,
  RoundResult,
  TrickPlay,
} from './game.js';
import { SEATS, type Seat, type Team } from './seats.js';

export type PlayerStatus =
  | 'GRAND_DECISION'
  | 'GRAND_WAITING'
  | 'EXCHANGE_PICK'
  | 'EXCHANGE_WAITING'
  | 'SMALL_DECISION'
  | 'SMALL_WAITING'
  | 'YOUR_LEAD'
  | 'YOUR_TURN'
  | 'WAITING'
  | 'OUT'
  | 'DRAGON_GIFT_DECISION'
  | 'DRAGON_GIFT_WAITING'
  | 'ROUND_END'
  | 'MATCH_END';

export interface LegalActionsView {
  isYourTurn: boolean;
  canPass: boolean;
  mustFulfillWish: boolean;
  mustChooseDragonGift: boolean;
  canCallGrand: boolean;
  mustSubmitExchange: boolean;
  canCallSmall: boolean;
  canPlayOutOfTurnBomb: boolean;
}

export interface PlayerView {
  rulesetVersion: string;
  targetScore: number;
  roundNumber: number;
  dealerSeat: Seat;
  you: Seat;
  phase: GamePhase;
  status: PlayerStatus;
  scores: [number, number];
  matchWinner: Team | null;

  /** 내 손패 (정렬됨) */
  hand: Card[];
  /** 좌석별 남은 카드 수 (공개) */
  handCounts: [number, number, number, number];
  /** 좌석별로 모은 트릭의 카드 점수 (공개) */
  capturedPoints: [number, number, number, number];
  capturedCardCounts: [number, number, number, number];

  grandCalls: [boolean, boolean, boolean, boolean];
  grandDecided: [boolean, boolean, boolean, boolean];

  /** 각 좌석이 교환을 제출했는지 (공개) */
  exchangeSubmitted: [boolean, boolean, boolean, boolean];
  /** 내가 제출한 교환 선택 (본인 것만) */
  yourExchangePick: ExchangePick | null;
  /** 내가 받은 카드 (본인 것만) */
  received: ReceivedCard[];
  /** 내가 교환으로 보낸 카드 (본인 것만 — 교환 완료 후 누구에게 어떤 카드를 보냈는지 표시용) */
  yourSent: { to: Seat; card: Card }[];

  smallCalls: [boolean, boolean, boolean, boolean];
  smallDecided: [boolean, boolean, boolean, boolean];

  trickNumber: number;
  trickLeader: Seat | null;
  turnSeat: Seat;
  trickPlays: TrickPlay[];
  currentPlay: TrickPlay | null;
  passesInARow: number;
  wish: { rank: number; bySeat: Seat } | null;
  pendingDragonGift: { seat: Seat } | null;
  finishOrder: Seat[];
  roundResult: RoundResult | null;
  /** 남은 덱 장수만 공개 (내용 비공개) */
  deckRemainingCount: number;

  legal: LegalActionsView;
}

function cloneCombo(combo: Combo): Combo {
  return { ...combo, cards: combo.cards.slice() };
}

function cloneTrickPlay(play: TrickPlay): TrickPlay {
  return { seat: play.seat, combo: cloneCombo(play.combo) };
}

function cloneRoundResult(result: RoundResult): RoundResult {
  return {
    ...result,
    cardPoints: [result.cardPoints[0], result.cardPoints[1]],
    callPoints: [result.callPoints[0], result.callPoints[1]],
    callEvents: result.callEvents.map((event) => ({ ...event })),
    roundDelta: [result.roundDelta[0], result.roundDelta[1]],
    capturedPoints: [
      result.capturedPoints[0],
      result.capturedPoints[1],
      result.capturedPoints[2],
      result.capturedPoints[3],
    ],
    finishOrder: result.finishOrder.slice(),
    scoresAfter: [result.scoresAfter[0], result.scoresAfter[1]],
  };
}

function computeStatus(state: GameState, viewer: Seat): PlayerStatus {
  switch (state.phase) {
    case 'GRAND_CALL':
      return state.grandDecided[viewer] ? 'GRAND_WAITING' : 'GRAND_DECISION';
    case 'EXCHANGE':
      return state.exchangePicks[viewer] ? 'EXCHANGE_WAITING' : 'EXCHANGE_PICK';
    case 'SMALL_CALL':
      return state.smallDecided[viewer] ? 'SMALL_WAITING' : 'SMALL_DECISION';
    case 'PLAY':
      if (state.hands[viewer].length === 0) return 'OUT';
      if (state.turnSeat === viewer) return state.currentPlay === null ? 'YOUR_LEAD' : 'YOUR_TURN';
      return 'WAITING';
    case 'DRAGON_GIFT':
      return state.pendingDragonGift?.seat === viewer ? 'DRAGON_GIFT_DECISION' : 'DRAGON_GIFT_WAITING';
    case 'ROUND_END':
      return 'ROUND_END';
    case 'MATCH_END':
      return 'MATCH_END';
  }
}

export function getPlayerView(state: GameState, viewer: Seat): PlayerView {
  const yourHand = state.hands[viewer];
  const top = state.currentPlay ? state.currentPlay.combo : null;
  const yourTurn = state.phase === 'PLAY' && state.turnSeat === viewer && yourHand.length > 0;
  const mustFulfillWish =
    yourTurn && state.wish !== null && canFulfillWish(yourHand, top, state.wish.rank);
  const canPass = yourTurn && top !== null && !mustFulfillWish;
  const canCallSmall =
    (state.phase === 'SMALL_CALL' && !state.smallDecided[viewer] && !state.grandCalls[viewer]) ||
    (state.phase === 'PLAY' &&
      !state.hasPlayed[viewer] &&
      !state.smallCalls[viewer] &&
      !state.grandCalls[viewer]);

  const legal: LegalActionsView = {
    isYourTurn: yourTurn,
    canPass,
    mustFulfillWish,
    mustChooseDragonGift: state.phase === 'DRAGON_GIFT' && state.pendingDragonGift?.seat === viewer,
    canCallGrand: state.phase === 'GRAND_CALL' && !state.grandDecided[viewer],
    mustSubmitExchange: state.phase === 'EXCHANGE' && state.exchangePicks[viewer] === null,
    canCallSmall,
    canPlayOutOfTurnBomb:
      state.phase === 'PLAY' && top !== null && yourHand.length > 0 && state.turnSeat !== viewer,
  };

  const yourPick = state.exchangePicks[viewer];
  const yourSent: { to: Seat; card: Card }[] = [];
  for (const seat of SEATS) {
    for (const item of state.received[seat]) {
      if (item.from === viewer) yourSent.push({ to: seat, card: item.card });
    }
  }

  return {
    rulesetVersion: state.rulesetVersion,
    targetScore: state.targetScore,
    roundNumber: state.roundNumber,
    dealerSeat: state.dealerSeat,
    you: viewer,
    phase: state.phase,
    status: computeStatus(state, viewer),
    scores: [state.scores[0], state.scores[1]],
    matchWinner: state.matchWinner,
    hand: sortHand(yourHand),
    handCounts: [
      state.hands[0].length,
      state.hands[1].length,
      state.hands[2].length,
      state.hands[3].length,
    ],
    capturedPoints: [
      cardsPoints(state.captured[0]),
      cardsPoints(state.captured[1]),
      cardsPoints(state.captured[2]),
      cardsPoints(state.captured[3]),
    ],
    capturedCardCounts: [
      state.captured[0].length,
      state.captured[1].length,
      state.captured[2].length,
      state.captured[3].length,
    ],
    grandCalls: [...state.grandCalls] as [boolean, boolean, boolean, boolean],
    grandDecided: [...state.grandDecided] as [boolean, boolean, boolean, boolean],
    exchangeSubmitted: [
      state.exchangePicks[0] !== null,
      state.exchangePicks[1] !== null,
      state.exchangePicks[2] !== null,
      state.exchangePicks[3] !== null,
    ],
    yourExchangePick: yourPick
      ? { toNext: yourPick.toNext, toPartner: yourPick.toPartner, toPrevious: yourPick.toPrevious }
      : null,
    received: state.received[viewer].map((item) => ({ from: item.from, card: item.card })),
    yourSent,
    smallCalls: [...state.smallCalls] as [boolean, boolean, boolean, boolean],
    smallDecided: [...state.smallDecided] as [boolean, boolean, boolean, boolean],
    trickNumber: state.trickNumber,
    trickLeader: state.trickLeader,
    turnSeat: state.turnSeat,
    trickPlays: state.trickPlays.map(cloneTrickPlay),
    currentPlay: state.currentPlay ? cloneTrickPlay(state.currentPlay) : null,
    passesInARow: state.passesInARow,
    wish: state.wish ? { rank: state.wish.rank, bySeat: state.wish.bySeat } : null,
    pendingDragonGift: state.pendingDragonGift ? { seat: state.pendingDragonGift.seat } : null,
    finishOrder: state.finishOrder.slice(),
    roundResult: state.roundResult ? cloneRoundResult(state.roundResult) : null,
    deckRemainingCount: state.deckRemaining.length,
    legal,
  };
}
