import { describe, expect, it } from 'vitest';

import {
  LeagueError,
  addTeamMember,
  buildDraftOrder,
  buildLeagueDetail,
  buildRoundRobinSchedule,
  completeLeague,
  computeStandings,
  createLeagueState,
  draftPool,
  draftTeamIdAtPick,
  expireLeagueIfNeeded,
  isValidLeaguePeriod,
  isValidTeamCount,
  joinLeague,
  leaveLeague,
  normalizeClanInviteCode,
  normalizeClanTag,
  recordMatchResult,
  sanitizeClanName,
  setCaptains,
  startDraft,
  toggleCaptain,
  updateLeagueSettings,
  draftPick,
  type LeagueState,
} from '../src/clanLeague';

const NOW = '2026-12-27T09:00:00.000Z';

function makeLeague(overrides: Partial<Parameters<typeof createLeagueState>[0]> = {}): LeagueState {
  return createLeagueState({
    id: 'L1',
    clanId: 'C1',
    title: '수요일 내전 리그',
    startDate: '2026-12-20',
    endDate: '2027-01-10',
    teamCount: 2,
    draftMode: 'snake',
    createdBy: 'u1',
    now: NOW,
    ...overrides,
  });
}

function addParticipants(state: LeagueState, ids: string[]): void {
  ids.forEach((id, index) => {
    joinLeague(state, { userId: id, nickname: `선수${index + 1}`, mmr: 1200 + index * 10 }, NOW);
  });
}

/** 드래프트 시작 이후 — 현재 차례 조장이 남은 풀의 첫 선수를 직접 지명해 전원 배정까지 진행 */
function runDraft(state: LeagueState): void {
  let round = 0;
  while (state.status === 'DRAFTING') {
    const detail = buildLeagueDetail(state);
    const captainId = detail.draft.currentCaptainId!;
    const target = detail.draft.pool[0]!;
    draftPick(state, captainId, target.userId, NOW);
    round += 1;
    if (round > 200) throw new Error('draft runaway');
  }
}

function expectLeagueError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(LeagueError);
    expect((error as LeagueError).code).toBe(code);
    return;
  }
  throw new Error(`LeagueError(${code}) 가 발생하지 않았습니다`);
}

describe('클랜 입력 검증 유틸', () => {
  it('클랜 이름·태그·초대 코드를 정규화/검증한다', () => {
    expect(sanitizeClanName('  전기  실무 클랜 ')).toBe('전기 실무 클랜');
    expect(sanitizeClanName('a')).toBeNull();
    expect(sanitizeClanName('x'.repeat(25))).toBeNull();

    expect(normalizeClanTag(' t4 ')).toBe('T4');
    expect(normalizeClanTag('번개')).toBe('번개');
    expect(normalizeClanTag('A')).toBeNull();
    expect(normalizeClanTag('ABCDEF')).toBeNull();
    expect(normalizeClanTag('A!2')).toBeNull();

    expect(normalizeClanInviteCode('ab-12 34')).toBe('AB1234');
    expect(normalizeClanInviteCode('AB12')).toBeNull();
  });

  it('리그 기간·팀 수 검증 — 팀 수는 2 이상이면 상한이 없다', () => {
    expect(isValidLeaguePeriod('2026-12-01', '2026-12-31')).toBe(true);
    expect(isValidLeaguePeriod('2026-12-01', '2026-12-01')).toBe(true);
    expect(isValidLeaguePeriod('2026-12-31', '2026-12-01')).toBe(false);
    expect(isValidLeaguePeriod('2026-02-30', '2026-03-01')).toBe(false);

    expect(isValidTeamCount(2)).toBe(true);
    expect(isValidTeamCount(1)).toBe(false);
    expect(isValidTeamCount(2.5)).toBe(false);
    // 8팀 상한 없음
    expect(isValidTeamCount(9)).toBe(true);
    expect(isValidTeamCount(20)).toBe(true);
  });

  it('리그 생성 시 제목·기간·팀 수를 검증하고 allowMidLeagueJoin 기본값은 false', () => {
    const league = makeLeague();
    expect(league.status).toBe('RECRUITING');
    expect(league.allowMidLeagueJoin).toBe(false);
    expect(league.draftMode).toBe('snake');

    expectLeagueError(() => makeLeague({ title: 'a' }), 'INVALID_INPUT');
    expectLeagueError(() => makeLeague({ startDate: '2027-01-10', endDate: '2026-12-20' }), 'INVALID_INPUT');
    expectLeagueError(() => makeLeague({ teamCount: 1 }), 'INVALID_INPUT');
    expect(makeLeague({ teamCount: 12, allowMidLeagueJoin: true }).allowMidLeagueJoin).toBe(true);
  });
});

describe('스네이크 드래프트 순서', () => {
  it('2팀: 1-2 → 2-1 → 1-2 …', () => {
    const order = buildDraftOrder(['A', 'B'], 6, 'snake').map((slot) => slot.teamId);
    expect(order).toEqual(['A', 'B', 'B', 'A', 'A', 'B']);
    expect(buildDraftOrder(['A', 'B'], 6, 'snake').map((slot) => slot.round)).toEqual([1, 1, 2, 2, 3, 3]);
    expect(buildDraftOrder(['A', 'B'], 6, 'snake').map((slot) => slot.pickInRound)).toEqual([1, 2, 1, 2, 1, 2]);
  });

  it('3팀: 1-2-3 → 3-2-1 → 1-2-3 …', () => {
    const order = buildDraftOrder(['A', 'B', 'C'], 9, 'snake').map((slot) => slot.teamId);
    expect(order).toEqual(['A', 'B', 'C', 'C', 'B', 'A', 'A', 'B', 'C']);
    expect(draftTeamIdAtPick(['A', 'B', 'C'], 2, 'snake')).toBe('C');
    expect(draftTeamIdAtPick(['A', 'B', 'C'], 3, 'snake')).toBe('C');
    expect(draftTeamIdAtPick(['A', 'B', 'C'], 6, 'snake')).toBe('A');
  });

  it('4팀: 1-2-3-4 → 4-3-2-1 → 1-2-3-4 … / linear 는 매 라운드 1-2-3-4', () => {
    const snake = buildDraftOrder(['A', 'B', 'C', 'D'], 12, 'snake').map((slot) => slot.teamId);
    expect(snake).toEqual(['A', 'B', 'C', 'D', 'D', 'C', 'B', 'A', 'A', 'B', 'C', 'D']);
    const linear = buildDraftOrder(['A', 'B', 'C', 'D'], 8, 'linear').map((slot) => slot.teamId);
    expect(linear).toEqual(['A', 'B', 'C', 'D', 'A', 'B', 'C', 'D']);
  });

  it('남은 풀이 없으면 빈 순서를 돌려준다', () => {
    expect(buildDraftOrder(['A', 'B'], 0, 'snake')).toEqual([]);
    expect(buildDraftOrder([], 5, 'snake')).toEqual([]);
  });
});

describe('라운드 로빈 대진표', () => {
  it('2팀 → 1경기', () => {
    expect(buildRoundRobinSchedule(['A', 'B'])).toEqual([{ round: 1, teamAId: 'A', teamBId: 'B' }]);
  });

  it('3팀(홀수) → 3경기 · 모든 쌍이 한 번씩', () => {
    const schedule = buildRoundRobinSchedule(['A', 'B', 'C']);
    expect(schedule).toHaveLength(3);
    const pairs = schedule.map((slot) => [slot.teamAId, slot.teamBId].sort().join('-')).sort();
    expect(pairs).toEqual(['A-B', 'A-C', 'B-C']);
    expect(new Set(schedule.map((slot) => slot.round)).size).toBe(3);
  });

  it('4팀 → 6경기 · 3라운드, 각 라운드에 팀이 정확히 한 번씩', () => {
    const schedule = buildRoundRobinSchedule(['A', 'B', 'C', 'D']);
    expect(schedule).toHaveLength(6);
    for (let round = 1; round <= 3; round += 1) {
      const teams = schedule.filter((slot) => slot.round === round).flatMap((slot) => [slot.teamAId, slot.teamBId]);
      expect(teams.sort()).toEqual(['A', 'B', 'C', 'D']);
    }
    const pairs = schedule.map((slot) => [slot.teamAId, slot.teamBId].sort().join('-')).sort();
    expect(pairs).toEqual(['A-B', 'A-C', 'A-D', 'B-C', 'B-D', 'C-D']);
  });

  it('9팀(홀수, 8팀 초과 상한 없음) → 36경기(C(9,2)), 모든 쌍이 한 번씩', () => {
    const ids = Array.from({ length: 9 }, (_, i) => `T${i + 1}`);
    const schedule = buildRoundRobinSchedule(ids);
    expect(schedule).toHaveLength(36);
    expect(new Set(schedule.map((slot) => [slot.teamAId, slot.teamBId].sort().join('-'))).size).toBe(36);
    // 9팀은 9라운드 · 매 라운드 4경기 + 부전승 1팀
    expect(new Set(schedule.map((slot) => slot.round)).size).toBe(9);
    for (let round = 1; round <= 9; round += 1) {
      expect(schedule.filter((slot) => slot.round === round)).toHaveLength(4);
    }
  });
});

describe('리그 상태 머신 — 참가·조장·드래프트', () => {
  it('참가 신청/취소, 조장 지정은 모집 중(RECRUITING)에만', () => {
    const league = makeLeague({ teamCount: 2 });
    addParticipants(league, ['u1', 'u2', 'u3']);
    expect(league.participants).toHaveLength(3);
    expectLeagueError(() => joinLeague(league, { userId: 'u1', nickname: '중복', mmr: 1200 }, NOW), 'ALREADY_JOINED');

    leaveLeague(league, 'u3', NOW);
    expect(league.participants.map((p) => p.userId)).toEqual(['u1', 'u2']);
    expectLeagueError(() => leaveLeague(league, 'u3', NOW), 'NOT_PARTICIPANT');

    expectLeagueError(() => toggleCaptain(league, 'u3', NOW), 'NOT_PARTICIPANT'); // 탈퇴한 참가자
    expect(toggleCaptain(league, 'u1', NOW)).toBe(true);
    expect(toggleCaptain(league, 'u2', NOW)).toBe(true);
    expect(toggleCaptain(league, 'u1', NOW)).toBe(false); // 토글 해제
    expect(league.captainIds).toEqual(['u2']);
  });

  it('조장은 팀 수를 넘겨 지정할 수 없고, 팀 수만큼 지정해야 드래프트를 시작할 수 있다', () => {
    const league = makeLeague({ teamCount: 2 });
    addParticipants(league, ['u1', 'u2', 'u3']);
    toggleCaptain(league, 'u1', NOW);
    toggleCaptain(league, 'u2', NOW);
    expectLeagueError(() => toggleCaptain(league, 'u3', NOW), 'CAPTAIN_LIMIT');

    // 팀 수(2)보다 조장이 적으면 시작 불가
    const league3 = makeLeague({ teamCount: 3 });
    addParticipants(league3, ['u1', 'u2', 'u3', 'u4']);
    setCaptains(league3, ['u1', 'u2'], NOW);
    expectLeagueError(() => startDraft(league3, NOW), 'CAPTAIN_COUNT_MISMATCH');
  });

  it('최소 시작 조건은 조장 지정 완료(팀당 1명 = 조장) — 남은 풀이 없으면 바로 ACTIVE + 대진표', () => {
    const league = makeLeague({ teamCount: 3 });
    addParticipants(league, ['u1', 'u2', 'u3']);
    setCaptains(league, ['u1', 'u2', 'u3'], NOW);
    startDraft(league, NOW);
    expect(league.status).toBe('ACTIVE');
    expect(league.teams).toHaveLength(3);
    expect(league.teams.every((team) => team.members.length === 1 && team.members[0]!.isCaptain)).toBe(true);
    expect(league.matches).toHaveLength(3);
    expect(league.activatedAt).not.toBeNull();
  });

  it('드래프트: 현재 차례 조장만 지명 · 비차례 조장/일반 멤버 차단 · 관리자 대리 지명 허용', () => {
    const league = makeLeague({ teamCount: 2 });
    addParticipants(league, ['c1', 'c2', 'p1', 'p2', 'p3', 'p4']);
    setCaptains(league, ['c1', 'c2'], NOW);
    startDraft(league, NOW);
    expect(league.status).toBe('DRAFTING');
    expect(league.teams.map((team) => team.name)).toEqual(['선수1 팀', '선수2 팀']);

    // 1번 픽은 1팀(c1) 차례
    const detail = buildLeagueDetail(league);
    expect(detail.draft.currentPickNumber).toBe(1);
    expect(detail.draft.currentTeamId).toBe(league.teams[0]!.id);
    expect(detail.draft.order.map((slot) => slot.teamId)).toEqual([
      league.teams[0]!.id,
      league.teams[1]!.id,
      league.teams[1]!.id,
      league.teams[0]!.id,
    ]);
    expect(detail.draft.pool.map((p) => p.userId)).toEqual(['p1', 'p2', 'p3', 'p4']);

    // 비차례 조장(c2) 차단
    expectLeagueError(() => draftPick(league, 'c2', 'p1', NOW), 'NOT_YOUR_PICK');
    // 일반 멤버(참가자지만 조장 아님) 차단
    expectLeagueError(() => draftPick(league, 'p2', 'p1', NOW), 'NOT_YOUR_PICK');
    // 풀에 없는 선수(조장/없는 사용자) 차단
    expectLeagueError(() => draftPick(league, 'c1', 'c2', NOW), 'NOT_IN_POOL');
    expectLeagueError(() => draftPick(league, 'c1', 'nobody', NOW), 'NOT_IN_POOL');

    // 차례 조장 c1 이 p1 지명
    draftPick(league, 'c1', 'p1', NOW);
    expect(draftPool(league).map((p) => p.userId)).toEqual(['p2', 'p3', 'p4']);

    // 2번 픽은 c2 차례 — c1 이 대리 없이 지명하면 거부
    expectLeagueError(() => draftPick(league, 'c1', 'p2', NOW), 'NOT_YOUR_PICK');
    // 관리자(클랜장/부클랜장) 대리 지명 허용
    draftPick(league, 'admin', 'p2', NOW, { allowProxy: true });
    expect(league.picks[1]).toMatchObject({ pickNumber: 2, userId: 'p2', pickedBy: 'admin', proxy: true });
    // 대리 지명의 주체도 일반 멤버면 관리자 권한으로 인정되지 않는다 (호출자가 allowProxy=false 로 전달)
    expectLeagueError(() => draftPick(league, 'admin', 'p3', NOW), 'NOT_YOUR_PICK');

    // 전원 배정까지
    draftPick(league, 'c2', 'p3', NOW);
    expect(league.status).toBe('DRAFTING');
    draftPick(league, 'c1', 'p4', NOW);
    // 전원 배정 완료 → 자동 ACTIVE + 라운드 로빈 대진표
    expect(league.status).toBe('ACTIVE');
    expect(draftPool(league)).toEqual([]);
    expect(league.matches).toHaveLength(1);
    const sizes = league.teams.map((team) => team.members.length);
    expect(sizes).toEqual([3, 3]);
    expect(detail.draft.order.length).toBe(4);
  });

  it('팀당 인원 상한 없음 — 인원이 고르지 않아도 전원 배정된다 (5:3, 3팀 등)', () => {
    // 3팀 · 참가자 8명 · 조장 3명 → 남은 풀 5명: 스네이크 3팀은 1-2-3 → 3-2-1 → 1-2…
    const league = makeLeague({ teamCount: 3 });
    const ids = ['c1', 'c2', 'c3', 'p1', 'p2', 'p3', 'p4', 'p5'];
    addParticipants(league, ids);
    setCaptains(league, ['c1', 'c2', 'c3'], NOW);
    startDraft(league, NOW);
    const order = buildLeagueDetail(league).draft.order.map((slot) => slot.teamId);
    expect(order).toEqual([
      league.teams[0]!.id,
      league.teams[1]!.id,
      league.teams[2]!.id,
      league.teams[2]!.id,
      league.teams[1]!.id,
    ]);
    runDraft(league);
    expect(league.status).toBe('ACTIVE');
    const sizes = league.teams.map((team) => team.members.length);
    expect(sizes).toEqual([2, 3, 3]); // 2:3:3 — 인원이 달라도 모두 배정
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(8);
    expect(league.matches).toHaveLength(3);

    // 팀 4개 · 참가자 14명 → 팀당 3~4명 (상한 없음)
    const big = makeLeague({ id: 'L2', clanId: 'C2', teamCount: 4 });
    const bigIds = Array.from({ length: 14 }, (_, i) => `m${i + 1}`);
    addParticipants(big, bigIds);
    setCaptains(big, ['m1', 'm2', 'm3', 'm4'], NOW);
    startDraft(big, NOW);
    runDraft(big);
    expect(big.status).toBe('ACTIVE');
    const bigSizes = big.teams.map((team) => team.members.length);
    expect(bigSizes.reduce((a, b) => a + b, 0)).toBe(14);
    expect(Math.max(...bigSizes)).toBeGreaterThanOrEqual(4);
    expect(big.matches).toHaveLength(6);
  });

  it('팀 수 상한 없음 — 10팀 리그도 생성·드래프트·대진표(45경기)가 동작한다', () => {
    const league = makeLeague({ teamCount: 10 });
    const ids = Array.from({ length: 20 }, (_, i) => `u${i + 1}`);
    addParticipants(league, ids);
    setCaptains(league, ids.slice(0, 10), NOW);
    startDraft(league, NOW);
    runDraft(league);
    expect(league.status).toBe('ACTIVE');
    expect(league.teams).toHaveLength(10);
    expect(league.teams.every((team) => team.members.length === 2)).toBe(true);
    expect(league.matches).toHaveLength(45);
  });
});

describe('경기 결과 · 순위표 · 종료', () => {
  function activeLeague(teamCount = 2): LeagueState {
    const league = makeLeague({ teamCount });
    const ids = Array.from({ length: teamCount * 2 }, (_, i) => `u${i + 1}`);
    addParticipants(league, ids);
    setCaptains(league, ids.slice(0, teamCount), NOW);
    startDraft(league, NOW);
    runDraft(league);
    return league;
  }

  it('승 3·무 1·패 0, 득실차·승률·순위를 정확히 계산하고 전 경기 완료 시 자동 종료된다', () => {
    const league = activeLeague(3);
    const [t1, t2, t3] = league.teams.map((team) => team.id);
    const m12 = league.matches.find(
      (m) => (m.teamAId === t1 && m.teamBId === t2) || (m.teamAId === t2 && m.teamBId === t1),
    )!;
    const m23 = league.matches.find(
      (m) => (m.teamAId === t2 && m.teamBId === t3) || (m.teamAId === t3 && m.teamBId === t2),
    )!;
    const m13 = league.matches.find(
      (m) => (m.teamAId === t1 && m.teamBId === t3) || (m.teamAId === t3 && m.teamBId === t1),
    )!;

    // T1 100:80 T2 → T1 승 (2경기만 기록 → 아직 ACTIVE)
    recordMatchResult(league, m12.id, m12.teamAId === t1 ? 100 : 80, m12.teamAId === t1 ? 80 : 100, 'admin', NOW);
    // T2 90:90 T3 → 무
    recordMatchResult(league, m23.id, 90, 90, 'admin', NOW);
    expect(league.status).toBe('ACTIVE');

    const standings = computeStandings(league);
    expect(standings.map((row) => row.teamId)).toEqual([t1, t3, t2]);
    const byId = Object.fromEntries(standings.map((row) => [row.teamId, row]));
    expect(byId[t1]).toMatchObject({ played: 1, wins: 1, draws: 0, losses: 0, points: 3, scoreFor: 100, scoreAgainst: 80, diff: 20, rank: 1 });
    expect(byId[t3]).toMatchObject({ played: 1, wins: 0, draws: 1, losses: 0, points: 1, scoreFor: 90, scoreAgainst: 90, diff: 0, rank: 2 });
    expect(byId[t2]).toMatchObject({ played: 2, wins: 0, draws: 1, losses: 1, points: 1, scoreFor: 170, scoreAgainst: 190, diff: -20, rank: 3 });
    expect(byId[t1]!.winRate).toBe(1);
    expect(byId[t2]!.winRate).toBe(0);

    // 마지막 경기: T1 70:110 T3 → T3 승 → 전 경기 완료 → 자동 COMPLETED + T3 우승
    recordMatchResult(league, m13.id, m13.teamAId === t1 ? 70 : 110, m13.teamAId === t1 ? 110 : 70, 'admin', NOW);
    expect(league.status).toBe('COMPLETED');
    expect(league.championTeamId).toBe(t3);
    const finalStandings = computeStandings(league);
    expect(finalStandings.map((row) => row.teamId)).toEqual([t3, t1, t2]);
    const finalById = Object.fromEntries(finalStandings.map((row) => [row.teamId, row]));
    expect(finalById[t3]).toMatchObject({ played: 2, wins: 1, draws: 1, losses: 0, points: 4, scoreFor: 200, scoreAgainst: 160, diff: 40, rank: 1, isChampion: true });
    expect(finalById[t1]).toMatchObject({ played: 2, wins: 1, draws: 0, losses: 1, points: 3, scoreFor: 170, scoreAgainst: 190, diff: -20, rank: 2 });
    expect(finalById[t1]!.winRate).toBeCloseTo(0.5);
    expect(finalById[t2]).toMatchObject({ points: 1, rank: 3, isChampion: false });
    expect(finalStandings.filter((row) => row.isChampion)).toHaveLength(1);

    // 종료된 리그는 결과 수정 불가
    expectLeagueError(() => recordMatchResult(league, m13.id, 1, 1, 'admin', NOW), 'MATCH_LOCKED');
  });

  it('진행 중(ACTIVE) 경기 결과를 수정하면 순위표가 다시 계산된다', () => {
    const league = activeLeague(4);
    expect(league.matches).toHaveLength(6);
    const [t1, t2] = league.teams.map((team) => team.id);
    const m12 = league.matches.find(
      (m) => (m.teamAId === t1 && m.teamBId === t2) || (m.teamAId === t2 && m.teamBId === t1),
    )!;
    const set = (match: (typeof league.matches)[number], scoreA: number, scoreB: number) =>
      recordMatchResult(league, match.id, scoreA, scoreB, 'admin', NOW);
    // T1 이기던 경기를 다시 입력해 T2 승리로 수정 (나머지 5경기는 미입력 → ACTIVE 유지)
    set(m12, m12.teamAId === t1 ? 100 : 50, m12.teamAId === t1 ? 50 : 100);
    let rows = computeStandings(league);
    let row1 = rows.find((row) => row.teamId === t1)!;
    let row2 = rows.find((row) => row.teamId === t2)!;
    expect(row1).toMatchObject({ wins: 1, losses: 0, points: 3, diff: 50 });
    expect(row2).toMatchObject({ wins: 0, losses: 1, points: 0, diff: -50 });

    expect(league.status).toBe('ACTIVE');
    set(m12, m12.teamAId === t1 ? 40 : 120, m12.teamAId === t1 ? 120 : 40);
    rows = computeStandings(league);
    row1 = rows.find((row) => row.teamId === t1)!;
    row2 = rows.find((row) => row.teamId === t2)!;
    expect(row1).toMatchObject({ wins: 0, losses: 1, points: 0, scoreFor: 40, scoreAgainst: 120, diff: -80 });
    expect(row2).toMatchObject({ wins: 1, losses: 0, points: 3, scoreFor: 120, scoreAgainst: 40, diff: 80 });
    expect(rows[0]!.teamId).toBe(t2);
  });

  it('동률 타이브레이크: 승점·득실차·득점이 같으면 상대 전적(미니리그) → 슬롯 순', () => {
    // 조장 순서: B(슬롯0), A(슬롯1), C(슬롯2)
    const league = makeLeague({ teamCount: 3 });
    addParticipants(league, ['B', 'A', 'C', 'x1', 'x2', 'x3']);
    setCaptains(league, ['B', 'A', 'C'], NOW);
    startDraft(league, NOW);
    runDraft(league);
    const teamOf = (captainId: string) => league.teams.find((team) => team.captainId === captainId)!.id;
    const [tB, tA, tC] = ['B', 'A', 'C'].map(teamOf);
    const find = (x: string, y: string) =>
      league.matches.find((m) => (m.teamAId === x && m.teamBId === y) || (m.teamAId === y && m.teamBId === x))!;
    const record = (x: string, y: string, scoreX: number, scoreY: number) => {
      const m = find(x, y);
      if (m.teamAId === x) recordMatchResult(league, m.id, scoreX, scoreY, 'admin', NOW);
      else recordMatchResult(league, m.id, scoreY, scoreX, 'admin', NOW);
    };
    // A 가 B 를 이김 · B 가 C 를 이김 · C 가 A 를 이김 → 세 팀 모두 3점
    record(tA, tB, 100, 90);
    record(tB, tC, 120, 110);
    record(tC, tA, 120, 110);
    // A: 210득점 210실점 diff 0 / B: 210득점 210실점 diff 0 / C: 230득점 220실점 diff +10
    const standings = computeStandings(league);
    expect(standings[0]!.teamId).toBe(tC); // 득실차 우위
    // A·B 는 승점(3)·득실차(0)·득점(210) 모두 동률 → 상대 전적에서 A 가 B 를 이겼으므로 A 가 먼저 (슬롯 순서는 B 가 앞이지만 밀린다)
    expect(league.teams.find((t) => t.id === tB)!.slot).toBeLessThan(league.teams.find((t) => t.id === tA)!.slot);
    expect(standings.map((row) => row.teamId)).toEqual([tC, tA, tB]);
  });

  it('조기 종료(completeLeague)는 완료 경기 기준 우승 팀을 정하고, 기간이 지나면 자동 종료된다', () => {
    const league = activeLeague(2);
    const match = league.matches[0]!;
    expectLeagueError(() => completeLeague(makeLeague(), NOW), 'INVALID_STATUS');

    // 경기가 하나도 없으면 우승 팀 없음
    completeLeague(league, NOW);
    expect(league.status).toBe('COMPLETED');
    expect(league.championTeamId).toBeNull();
    void match;

    const league2 = activeLeague(2);
    recordMatchResult(league2, league2.matches[0]!.id, 100, 50, 'admin', NOW);
    // 전 경기 완료로 이미 COMPLETED + 우승 팀
    expect(league2.status).toBe('COMPLETED');
    expect(league2.championTeamId).toBe(league2.teams[0]!.id);

    // 기간 만료 자동 종료
    const league3 = activeLeague(2);
    expect(expireLeagueIfNeeded(league3, Date.parse('2027-01-10T23:59:59.000Z'))).toBe(false);
    expect(expireLeagueIfNeeded(league3, Date.parse('2027-01-11T00:00:01.000Z'))).toBe(true);
    expect(league3.status).toBe('COMPLETED');
  });

  it('경기 점수 검증: 음수·소수·비숫자 거부', () => {
    const league = activeLeague(2);
    const matchId = league.matches[0]!.id;
    expectLeagueError(() => recordMatchResult(league, matchId, -1, 10, 'admin', NOW), 'INVALID_INPUT');
    expectLeagueError(() => recordMatchResult(league, matchId, 1.5, 10, 'admin', NOW), 'INVALID_INPUT');
    expectLeagueError(() => recordMatchResult(league, matchId, '10', 10, 'admin', NOW), 'INVALID_INPUT');
    expectLeagueError(() => recordMatchResult(league, 'nope', 10, 10, 'admin', NOW), 'MATCH_NOT_FOUND');
  });
});

describe('진행 중 새 클랜원 팀 추가 — allowMidLeagueJoin 토글', () => {
  function activeLeague(allowMidLeagueJoin: boolean): LeagueState {
    const league = makeLeague({ teamCount: 2, allowMidLeagueJoin });
    addParticipants(league, ['c1', 'c2', 'p1', 'p2']);
    setCaptains(league, ['c1', 'c2'], NOW);
    startDraft(league, NOW);
    runDraft(league);
    expect(league.status).toBe('ACTIVE');
    return league;
  }

  it('기본값(false)에서는 409 급 거부(MID_LEAGUE_JOIN_DISABLED)', () => {
    const league = activeLeague(false);
    expect(league.allowMidLeagueJoin).toBe(false);
    const teamId = league.teams[0]!.id;
    expectLeagueError(
      () => addTeamMember(league, teamId, { userId: 'late1', nickname: '늦참1', mmr: 1300 }, NOW),
      'MID_LEAGUE_JOIN_DISABLED',
    );
    expect(league.participants.some((p) => p.userId === 'late1')).toBe(false);
  });

  it('설정에서 켜면 인원 제한 없이 원하는 팀에 추가 배정할 수 있다', () => {
    const league = activeLeague(false);
    updateLeagueSettings(league, { allowMidLeagueJoin: true }, NOW);
    expect(league.allowMidLeagueJoin).toBe(true);
    const teamA = league.teams[0]!;
    const teamB = league.teams[1]!;
    addTeamMember(league, teamA.id, { userId: 'late1', nickname: '늦참1', mmr: 1300 }, NOW);
    addTeamMember(league, teamA.id, { userId: 'late2', nickname: '늦참2', mmr: 1350 }, NOW);
    addTeamMember(league, teamA.id, { userId: 'late3', nickname: '늦참3', mmr: 1400 }, NOW);
    addTeamMember(league, teamB.id, { userId: 'late4', nickname: '늦참4', mmr: 1250 }, NOW);
    expect(league.teams[0]!.members.map((m) => m.userId)).toEqual(['c1', 'p1', 'late1', 'late2', 'late3']);
    expect(league.teams[1]!.members.map((m) => m.userId)).toEqual(['c2', 'p2', 'late4']);
    expect(league.participants.map((p) => p.userId)).toEqual(['c1', 'c2', 'p1', 'p2', 'late1', 'late2', 'late3', 'late4']);
    // 이미 다른 팀에 배정된 클랜원은 중복 배정 불가
    expectLeagueError(
      () => addTeamMember(league, teamB.id, { userId: 'late1', nickname: '늦참1', mmr: 1300 }, NOW),
      'ALREADY_ASSIGNED',
    );
    // 대진표는 유지되고 순위표에도 새 팀원이 반영된 로스터가 보인다
    expect(league.matches).toHaveLength(1);
    const detail = buildLeagueDetail(league);
    expect(detail.teams[0]!.memberCount).toBe(5);
    expect(detail.teams[1]!.memberCount).toBe(3);

    // 다시 끄면 거부
    updateLeagueSettings(league, { allowMidLeagueJoin: false }, NOW);
    expectLeagueError(
      () => addTeamMember(league, teamB.id, { userId: 'late5', nickname: '늦참5', mmr: 1200 }, NOW),
      'MID_LEAGUE_JOIN_DISABLED',
    );
  });

  it('ACTIVE 전(모집 중·드래프트 중)에는 팀 추가 배정 불가', () => {
    const recruiting = makeLeague();
    expectLeagueError(
      () => addTeamMember(recruiting, 'any', { userId: 'x', nickname: 'x', mmr: 1200 }, NOW),
      'INVALID_STATUS',
    );
    const active = activeLeague(false);
    expectLeagueError(
      () => addTeamMember(active, 'no-team', { userId: 'x', nickname: 'x', mmr: 1200 }, NOW),
      'MID_LEAGUE_JOIN_DISABLED',
    );
    updateLeagueSettings(active, { allowMidLeagueJoin: true }, NOW);
    expectLeagueError(
      () => addTeamMember(active, 'no-team', { userId: 'x', nickname: 'x', mmr: 1200 }, NOW),
      'TEAM_NOT_FOUND',
    );
  });
});

describe('리그 뷰 모델', () => {
  it('진행 중 리그 상세: 참가자·조장·팀 로스터·드래프트 순서·남은 풀·대진표·순위표를 만든다', () => {
    const league = makeLeague({ teamCount: 2, allowMidLeagueJoin: true });
    addParticipants(league, ['u1', 'u2', 'u3', 'u4']);
    setCaptains(league, ['u1', 'u2'], NOW);
    startDraft(league, NOW);
    expect(league.status).toBe('DRAFTING');
    const detail = buildLeagueDetail(league, { viewerId: 'u1', viewerRole: 'leader' });
    expect(detail.canManage).toBe(true);
    expect(detail.myRole).toBe('leader');
    expect(detail.status).toBe('DRAFTING');
    expect(detail.draft.order).toHaveLength(2);
    expect(detail.draft.pool.map((p) => p.userId)).toEqual(['u3', 'u4']);
    expect(detail.draft.currentPickNumber).toBe(1);
    expect(detail.draft.currentCaptainId).toBe('u1');
    expect(detail.participants.find((p) => p.userId === 'u1')).toMatchObject({ isCaptain: true, teamId: detail.teams[0]!.id });
    expect(detail.teams.map((team) => team.members.length)).toEqual([1, 1]);
    expect(detail.matches).toEqual([]);

    draftPick(league, 'u1', 'u3', NOW);
    draftPick(league, 'u2', 'u4', NOW);
    const active = buildLeagueDetail(league, { viewerId: 'member-x', viewerRole: 'member' });
    expect(active.status).toBe('ACTIVE');
    expect(active.canManage).toBe(false);
    expect(active.draft.isComplete).toBe(true);
    expect(active.matches).toHaveLength(1);
    expect(active.matches[0]).toMatchObject({ status: 'scheduled', teamAName: '선수1 팀', teamBName: '선수2 팀' });
    expect(active.standings).toHaveLength(2);
    expect(active.standings.every((row) => row.played === 0 && row.points === 0)).toBe(true);
    expect(active.myTeamId).toBeNull();
  });
});
