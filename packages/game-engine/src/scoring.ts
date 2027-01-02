/**
 * 라운드 점수 정산 (트릭포 / TrickFour)
 *
 * 카드 점수: 5 = +5, 10 = +10, K = +10, 용 = +25, 봉황 = -25 → 덱 전체 100점.
 *
 * 일반 라운드(3명이 아웃):
 *  - 최후의 플레이어(꼴찌)의 남은 손패 → 상대 팀 점수
 *  - 꼴찌가 모은 트릭 → 첫 번째로 아웃한 플레이어의 팀 점수
 *  - 나머지 플레이어가 모은 트릭은 각자 팀에 귀속
 *
 * 더블 승리(같은 팀이 1·2등으로 아웃):
 *  - 즉시 라운드 종료, 카드 점수는 계산하지 않고 승리 팀에 200점 고정.
 *
 * 콜 보너스(카드 점수와 별개로 가감):
 *  - 라지티츄(그랜드 콜): 첫 아웃이면 +200, 아니면 -200
 *  - 스몰티츄(스몰 콜): 첫 아웃이면 +100, 아니면 -100
 */

import { type Card, cardsPoints } from './cards.js';
import { type Seat, type Team, SEATS, teamOf, otherTeam } from './seats.js';

export const CARD_POINT_TOTAL = 100;
export const DOUBLE_VICTORY_POINTS = 200;
export const GRAND_CALL_POINTS = 200;
export const SMALL_CALL_POINTS = 100;
export const DEFAULT_TARGET_SCORE = 1000;

export type CallKind = 'GRAND' | 'SMALL';

export interface CallEvent {
  seat: Seat;
  kind: CallKind;
  success: boolean;
  /** 팀 점수에 반영된 가감점 (+200/-200, +100/-100) */
  points: number;
}

export interface RoundScoreInput {
  /** 좌석별로 모은 트릭 카드 (4개) */
  captured: readonly (readonly Card[])[];
  /** 좌석별 남은 손패 (꼴찌 외에는 빈 배열이어야 한다) */
  remainingHands: readonly (readonly Card[])[];
  /** 아웃한 순서 (일반: 3명, 더블 승리: 2명) */
  finishOrder: readonly Seat[];
  grandCalls: readonly boolean[];
  smallCalls: readonly boolean[];
}

export interface RoundScoreResult {
  doubleVictory: boolean;
  doubleVictoryTeam: Team | null;
  /** 카드/더블 승리로 팀에 귀속된 점수 [팀0, 팀1] */
  cardPoints: [number, number];
  /** 콜 보너스로 팀에 귀속된 점수 [팀0, 팀1] */
  callPoints: [number, number];
  callEvents: CallEvent[];
  /** 이번 라운드 팀 점수 변동 [팀0, 팀1] */
  roundDelta: [number, number];
  /** 좌석별로 모은 트릭의 카드 점수 (이관 전) */
  capturedPoints: [number, number, number, number];
  tailSeat: Seat | null;
  /** 꼴찌 손패에서 상대 팀으로 간 점수 */
  tailHandPoints: number;
  /** 꼴찌 트릭에서 첫 아웃 플레이어 팀으로 간 점수 */
  tailTrickPoints: number;
  firstOutSeat: Seat | null;
}

function toTuple4(values: readonly number[]): [number, number, number, number] {
  return [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0, values[3] ?? 0];
}

export function calculateRoundScore(input: RoundScoreInput): RoundScoreResult {
  const { captured, remainingHands, finishOrder, grandCalls, smallCalls } = input;
  if (finishOrder.length < 2) {
    throw new Error('finishOrder에는 최소 2명의 아웃한 플레이어가 필요합니다.');
  }
  if (captured.length !== 4 || remainingHands.length !== 4) {
    throw new Error('captured와 remainingHands는 좌석 4개 분이어야 합니다.');
  }

  const capturedPoints = toTuple4(SEATS.map((seat) => cardsPoints(captured[seat] ?? [])));
  const firstOutSeat = finishOrder[0]!;
  const doubleVictory = teamOf(finishOrder[0]!) === teamOf(finishOrder[1]!);

  const cardPoints: [number, number] = [0, 0];
  let tailSeat: Seat | null = null;
  let tailHandPoints = 0;
  let tailTrickPoints = 0;

  if (doubleVictory) {
    const winnerTeam = teamOf(finishOrder[0]!);
    cardPoints[winnerTeam] = DOUBLE_VICTORY_POINTS;
    // 카드 점수는 계산하지 않는다.
  } else {
    // 꼴찌: 아웃하지 않은 좌석
    const stillIn = SEATS.filter((seat) => !finishOrder.includes(seat));
    tailSeat = stillIn.length > 0 ? stillIn[0]! : null;
    if (tailSeat !== null) {
      tailHandPoints = cardsPoints(remainingHands[tailSeat] ?? []);
      tailTrickPoints = capturedPoints[tailSeat];
    }
    for (const seat of SEATS) {
      if (seat === tailSeat) continue;
      cardPoints[teamOf(seat)] += capturedPoints[seat];
    }
    if (tailSeat !== null) {
      // 꼴찌 손패 → 상대 팀
      cardPoints[otherTeam(teamOf(tailSeat))] += tailHandPoints;
      // 꼴찌 트릭 → 첫 아웃 플레이어의 팀
      cardPoints[teamOf(firstOutSeat)] += tailTrickPoints;
    }
  }

  const callPoints: [number, number] = [0, 0];
  const callEvents: CallEvent[] = [];
  for (const seat of SEATS) {
    const grand = grandCalls[seat] === true;
    const small = !grand && smallCalls[seat] === true; // 라지티츄를 한 플레이어는 스몰티츄를 따로 적용하지 않는다
    if (!grand && !small) continue;
    const kind: CallKind = grand ? 'GRAND' : 'SMALL';
    const success = seat === firstOutSeat;
    const base = grand ? GRAND_CALL_POINTS : SMALL_CALL_POINTS;
    const points = success ? base : -base;
    callPoints[teamOf(seat)] += points;
    callEvents.push({ seat, kind, success, points });
  }

  const roundDelta: [number, number] = [
    cardPoints[0] + callPoints[0],
    cardPoints[1] + callPoints[1],
  ];

  return {
    doubleVictory,
    doubleVictoryTeam: doubleVictory ? teamOf(finishOrder[0]!) : null,
    cardPoints,
    callPoints,
    callEvents,
    roundDelta,
    capturedPoints,
    tailSeat,
    tailHandPoints,
    tailTrickPoints,
    firstOutSeat,
  };
}
