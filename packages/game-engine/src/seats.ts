/**
 * 좌석·팀 규약
 * - 좌석은 0..3, 진행(턴) 순서는 0 → 1 → 2 → 3 → 0 (시계 방향으로 가정).
 * - 팀은 마주보는 좌석끼리: 팀 0 = {0, 2}, 팀 1 = {1, 3}. (teamOf(seat) = seat % 2)
 * - 카드 교환에서 "다음(toNext)"은 (seat + 1) % 4, "파트너(toPartner)"는 (seat + 2) % 4,
 *   "이전(toPrevious)"은 (seat + 3) % 4.
 */
export type Seat = 0 | 1 | 2 | 3;
export type Team = 0 | 1;

export const SEATS: readonly Seat[] = [0, 1, 2, 3];
export const TEAMS: readonly Team[] = [0, 1];

export function isSeat(value: unknown): value is Seat {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function teamOf(seat: Seat): Team {
  return (seat % 2) as Team;
}

export function partnerOf(seat: Seat): Seat {
  return ((seat + 2) % 4) as Seat;
}

export function nextSeat(seat: Seat): Seat {
  return ((seat + 1) % 4) as Seat;
}

export function previousSeat(seat: Seat): Seat {
  return ((seat + 3) % 4) as Seat;
}

export function otherTeam(team: Team): Team {
  return team === 0 ? 1 : 0;
}
