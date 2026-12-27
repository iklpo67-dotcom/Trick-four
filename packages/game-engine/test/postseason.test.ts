/**
 * 7단계 — 포스트시즌 조장 엔트리(라인업) 선별 · 세트/에결 시리즈 · 최소 판수 자격 ·
 * 지각(5분 -100 / 15분 탈주패) · 순위별 베네핏/패널티 테스트
 */

import { describe, expect, it } from 'vitest';

import {
  LeagueError,
  applyPostseasonModifiers,
  buildLeagueDetail,
  buildPostseasonView,
  createLeagueState,
  draftPick,
  joinLeague,
  recordMatchResult,
  recordPostseasonSetResult,
  resolveLeagueMatch,
  resolvePostseasonFormat,
  startAutoLeagueMatch,
  startDraft,
  startPostseason,
  submitPostseasonLineup,
  toggleCaptain,
  type LeagueRules,
  type LeagueState,
  type LeagueTeam,
} from '../src/clanLeague';
import { createSeededRng } from '../src/rng';

const NOW = '2026-12-27T09:00:00.000Z';

function makeLeague(
  teamCount: number,
  playersPerTeam: number,
  options: { id?: string; rules?: Partial<LeagueRules> } = {},
): LeagueState {
  const state = createLeagueState({
    id: options.id ?? 'L1',
    clanId: 'C1',
    title: '포스트시즌 리그',
    startDate: '2026-12-01',
    endDate: '2026-12-26',
    teamCount,
    draftMode: 'linear',
    createdBy: 'admin',
    now: NOW,
    ...(options.rules ? { rules: options.rules } : {}),
  });
  const total = teamCount * playersPerTeam;
  const ids = Array.from({ length: total }, (_, index) => `p${index + 1}`);
  ids.forEach((id, index) => {
    joinLeague(state, { userId: id, nickname: `선수${index + 1}`, mmr: 1200 }, NOW);
  });
  for (let t = 0; t < teamCount; t += 1) {
    toggleCaptain(state, ids[t * playersPerTeam]!, NOW);
  }
  startDraft(state, NOW);
  let guard = 0;
  while (state.status === 'DRAFTING') {
    const detail = buildLeagueDetail(state);
    const captainId = detail.draft.currentCaptainId!;
    const target = detail.draft.pool[0]!;
    draftPick(state, captainId, target.userId, NOW);
    guard += 1;
    if (guard > 400) throw new Error('draft runaway');
  }
  return state;
}

/** 라운드 로빈 일정을 전부 치러 상위 슬롯(순위) 팀이 이기도록 순위를 확정한다 (모든 경기 완료 → 리그 COMPLETED) */
function finishSchedule(state: LeagueState): void {
  const slotOf = new Map(state.teams.map((team) => [team.id, team.slot]));
  for (const match of state.matches) {
    if (match.status === 'completed') continue;
    const aWins = (slotOf.get(match.teamAId) ?? 0) < (slotOf.get(match.teamBId) ?? 0);
    recordMatchResult(state, match.id, aWins ? 100 : 60, aWins ? 60 : 100, 'admin', NOW);
  }
}

function playAutoGame(
  state: LeagueState,
  teamA: LeagueTeam,
  teamB: LeagueTeam,
  idsA: [string, string],
  idsB: [string, string],
  scoreA = 100,
  scoreB = 60,
): void {
  const match = startAutoLeagueMatch(
    state,
    { teamAId: teamA.id, teamBId: teamB.id, teamAPlayerIds: idsA, teamBPlayerIds: idsB },
    NOW,
  );
  resolveLeagueMatch(state, match.id, { type: 'normal', scoreA, scoreB }, 'admin', NOW);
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

describe('7단계 — 포스트시즌 시작 · 자동 포맷 · 대진', () => {
  it('리그가 COMPLETED 되기 전에는 시작할 수 없고, 완료 후 정규 순위로 준결승 대진을 만든다', () => {
    const active = makeLeague(2, 4);
    expect(active.status).toBe('ACTIVE');
    expectLeagueError(() => startPostseason(active, 'admin', NOW), 'INVALID_STATUS');

    const state = makeLeague(4, 2);
    finishSchedule(state);
    expect(state.status).toBe('COMPLETED');
    const ps = startPostseason(state, 'admin', NOW, { rng: createSeededRng(7) });

    expect(ps).toMatchObject({
      leagueId: state.id,
      status: 'ACTIVE',
      formatKey: 'custom',
      formatLabel: '커스텀 5판 3선',
      maxSets: 5,
      winsRequired: 3,
      hasAceMatch: false,
      regularSets: 5,
      minGamesForPostseason: 7,
      allowIneligiblePlayers: false,
      allowDuplicateSetPlayers: false,
      voiceChatRequired: true,
      championTeamId: null,
    });
    expect(ps.series).toHaveLength(2);
    const [semi1, semi2] = ps.series;
    expect(semi1).toMatchObject({
      round: 1,
      totalRounds: 2,
      stage: 'semifinal',
      teamARank: 1,
      teamBRank: 4,
      teamAId: state.teams[0]!.id,
      teamBId: state.teams[3]!.id,
      status: 'SCHEDULED',
      voiceChatRequired: true,
      winsA: 0,
      winsB: 0,
    });
    expect(semi2).toMatchObject({
      stage: 'semifinal',
      teamARank: 2,
      teamBRank: 3,
      teamAId: state.teams[1]!.id,
      teamBId: state.teams[2]!.id,
    });
    expect(semi1!.sets).toHaveLength(5);
    expect(semi1!.sets.every((set) => !set.isAceMatch && set.status === 'scheduled')).toBe(true);
    expect(ps.modifiers).not.toBeNull();
    expect(ps.modifiers!.applied).toBe(false);
    expect(ps.modifiers!.teams).toHaveLength(4);
  });

  it('인원별 자동 포맷: 13~14 7판4선+에결, 15~16 7판4선, 17~18 9판5선+에결, 19+ 9판5선, 13명 미만 커스텀 5판3선', () => {
    const base = makeLeague(2, 2);
    finishSchedule(base);
    const withParticipants = (count: number): LeagueState => ({
      ...base,
      participants: Array.from({ length: count }, (_, index) => ({
        userId: `u${index + 1}`,
        nickname: `참가${index + 1}`,
        mmr: 1200,
        joinedAt: NOW,
      })),
    });
    expect(resolvePostseasonFormat(withParticipants(12))).toMatchObject({
      maxSets: 5,
      winsRequired: 3,
      hasAceMatch: false,
      regularSets: 5,
      label: '커스텀 5판 3선',
      custom: true,
    });
    expect(resolvePostseasonFormat(withParticipants(13))).toMatchObject({
      maxSets: 7,
      winsRequired: 4,
      hasAceMatch: true,
      regularSets: 6,
      label: '7판 4선 + 에결 O',
    });
    expect(resolvePostseasonFormat(withParticipants(14)).label).toBe('7판 4선 + 에결 O');
    expect(resolvePostseasonFormat(withParticipants(15))).toMatchObject({
      maxSets: 7,
      winsRequired: 4,
      hasAceMatch: false,
      label: '7판 4선',
    });
    expect(resolvePostseasonFormat(withParticipants(17))).toMatchObject({
      maxSets: 9,
      winsRequired: 5,
      hasAceMatch: true,
      regularSets: 8,
      label: '9판 5선 + 에결 O',
    });
    expect(resolvePostseasonFormat(withParticipants(19))).toMatchObject({
      maxSets: 9,
      winsRequired: 5,
      hasAceMatch: false,
      label: '9판 5선',
    });
    expect(resolvePostseasonFormat(withParticipants(12), { maxSets: 7, winsRequired: 4, hasAceMatch: true }).label).toBe(
      '커스텀 7판 4선 + 에결 O',
    );
    expect(() => resolvePostseasonFormat(withParticipants(12), { maxSets: 4, winsRequired: 4, hasAceMatch: true })).toThrow();
    expect(() => resolvePostseasonFormat(withParticipants(12), { maxSets: 0 })).toThrow();
  });

  it('14명 참가 리그는 자동으로 7판 4선 + 에결 O(정규 6세트 + 7번째 에결 세트)로 시작한다', () => {
    const state = makeLeague(2, 7);
    expect(state.participants).toHaveLength(14);
    finishSchedule(state);
    const ps = startPostseason(state, 'admin', NOW, { rng: createSeededRng(1) });
    expect(ps).toMatchObject({
      formatKey: 'seven-four-ace',
      formatLabel: '7판 4선 + 에결 O',
      maxSets: 7,
      winsRequired: 4,
      hasAceMatch: true,
      regularSets: 6,
    });
    const series = ps.series[0]!;
    expect(series.sets).toHaveLength(7);
    expect(series.sets[6]!.isAceMatch).toBe(true);
    expect(series.sets.slice(0, 6).every((set) => !set.isAceMatch)).toBe(true);
  });
});

describe('7단계 — 순위별 베네핏/패널티 자동 초안', () => {
  it('1등조: 2개 조합 금지 + 랜덤 2게임 +100 / 3등조: 랜덤 3게임 -100 / 4조 이상 꼴등조: 전 경기 -100', () => {
    const state = makeLeague(4, 2);
    finishSchedule(state);
    const ps = startPostseason(state, 'admin', NOW, { rng: createSeededRng(3) });
    const mods = ps.modifiers!;
    const byRank = (rank: number) => mods.teams.find((team) => team.rank === rank)!;

    expect(byRank(1)).toMatchObject({ benefitPoints: 100, bannedCombosMemo: '2개 조합 금지', allGamesPenalty: 0 });
    expect(byRank(1).benefitSetNumbers).toHaveLength(2);
    expect(new Set(byRank(1).benefitSetNumbers).size).toBe(2);
    expect(byRank(1).benefitSetNumbers.every((n) => n >= 1 && n <= 5)).toBe(true);

    expect(byRank(2).benefitSetNumbers).toEqual([]);
    expect(byRank(2).penaltySetNumbers).toEqual([]);
    expect(byRank(2).allGamesPenalty).toBe(0);

    expect(byRank(3)).toMatchObject({ penaltyPoints: -100, allGamesPenalty: 0 });
    expect(byRank(3).penaltySetNumbers).toHaveLength(3);
    expect(byRank(3).penaltySetNumbers.every((n) => n >= 1 && n <= 5)).toBe(true);

    expect(byRank(4)).toMatchObject({ allGamesPenalty: -100 });
    expect(byRank(4).benefitSetNumbers).toEqual([]);
    expect(byRank(4).penaltySetNumbers).toEqual([]);

    expect(mods.secondThirdGapPoints).toBe(4); // 2등 5점 - 3등 1점
    expect(mods.extraPenaltyGamesForGap).toBe(0);
  });

  it('2등조와 100점 차이당 3등조 패널티 게임이 +1개 추가된다 (승점 200점 규정으로 차이 200점 → 5게임)', () => {
    const state = makeLeague(4, 2, { rules: { winPoints: 200, drawPoints: 100, lossPoints: 0 } });
    finishSchedule(state);
    const ps = startPostseason(state, 'admin', NOW, { rng: createSeededRng(3) });
    const mods = ps.modifiers!;
    const third = mods.teams.find((team) => team.rank === 3)!;
    expect(mods.secondThirdGapPoints).toBe(200);
    expect(mods.extraPenaltyGamesForGap).toBe(2);
    expect(third.penaltySetNumbers).toHaveLength(5);
    expect(new Set(third.penaltySetNumbers).size).toBe(5);
  });

  it('2팀 리그에는 3등조/꼴등조 패널티가 없고 1등조 베네핏만 생긴다', () => {
    const state = makeLeague(2, 4);
    finishSchedule(state);
    const ps = startPostseason(state, 'admin', NOW, { rng: createSeededRng(3) });
    const mods = ps.modifiers!;
    expect(mods.teams).toHaveLength(2);
    expect(mods.teams.find((team) => team.rank === 1)!.benefitSetNumbers).toHaveLength(2);
    expect(mods.teams.every((team) => team.penaltySetNumbers.length === 0 && team.allGamesPenalty === 0)).toBe(true);
  });
});

describe('7단계 — 조장 엔트리(라인업) 권한 · 자격 · 중복', () => {
  function setup2v2() {
    const state = makeLeague(2, 4); // 8명 → 팀 A 4명(조장 첫 번째), 팀 B 4명
    finishSchedule(state);
    const ps = startPostseason(state, 'admin', NOW, { minGamesForPostseason: 0, rng: createSeededRng(1) });
    const teamA = state.teams[0]!;
    const teamB = state.teams[1]!;
    const a = teamA.members.map((member) => member.userId);
    const b = teamB.members.map((member) => member.userId);
    return { state, ps, series: ps.series[0]!, teamA, teamB, a, b };
  }

  it('본인 팀 조장만 제출 가능 — 타 팀 조장·일반 멤버는 FORBIDDEN, 관리자는 대리 제출(proxy)', () => {
    const { state, ps, series, teamA, teamB, a, b } = setup2v2();
    const sets = [{ setNumber: 1, playerIds: [a[0]!, a[1]!] }];
    // 타 팀 조장(b[0])이 팀 A 엔트리 시도
    expectLeagueError(() => submitPostseasonLineup(state, ps, series.id, b[0]!, { teamId: teamA.id, sets }, NOW), 'FORBIDDEN');
    // 팀 A 일반 멤버(a[1]) 시도
    expectLeagueError(() => submitPostseasonLineup(state, ps, series.id, a[1]!, { teamId: teamA.id, sets }, NOW), 'FORBIDDEN');
    // 팀 A 조장(a[0])이 팀 B 엔트리 시도
    expectLeagueError(() => submitPostseasonLineup(state, ps, series.id, a[0]!, { teamId: teamB.id, sets }, NOW), 'FORBIDDEN');
    // 시리즈에 없는 팀 id
    expectLeagueError(() => submitPostseasonLineup(state, ps, series.id, a[0]!, { teamId: 'nope', sets }, NOW), 'INVALID_INPUT');
    // 시리즈 미존재
    expectLeagueError(() => submitPostseasonLineup(state, ps, 'nope', a[0]!, { teamId: teamA.id, sets }, NOW), 'SERIES_NOT_FOUND');

    // 클랜 관리자(클랜장/부클랜장)는 대리 제출 가능 (proxy = true)
    const lineup = submitPostseasonLineup(
      state,
      ps,
      series.id,
      'admin',
      { teamId: teamB.id, sets: [{ setNumber: 1, playerIds: [b[0]!, b[1]!] }] },
      NOW,
      { canManage: true },
    );
    const saved = lineup.lineups.find((entry) => entry.teamId === teamB.id)!;
    expect(saved.proxy).toBe(true);
    expect(saved.submittedBy).toBe('admin');

    // 본인 팀 조장은 proxy = false
    const own = submitPostseasonLineup(state, ps, series.id, a[0]!, { teamId: teamA.id, sets }, NOW);
    expect(own.lineups.find((entry) => entry.teamId === teamA.id)).toMatchObject({
      proxy: false,
      submittedBy: a[0],
      submittedByName: teamA.captainNickname,
    });
  });

  it('같은 조 소속만 · 세트별 2인 페어 · 같은 세트 중복 불가', () => {
    const { state, ps, series, teamA, b, a } = setup2v2();
    // 다른 조 선수 포함
    expectLeagueError(
      () => submitPostseasonLineup(state, ps, series.id, a[0]!, { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [a[0]!, b[0]!] }] }, NOW),
      'NOT_PARTICIPANT',
    );
    // 같은 세트에 같은 선수 두 번
    expectLeagueError(
      () => submitPostseasonLineup(state, ps, series.id, a[0]!, { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [a[0]!, a[0]!] }] }, NOW),
      'INVALID_INPUT',
    );
    // 2명이 아닌 페어
    expectLeagueError(
      () => submitPostseasonLineup(state, ps, series.id, a[0]!, { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [a[0]!] }] }, NOW),
      'INVALID_INPUT',
    );
    // 세트 번호 범위 밖
    expectLeagueError(
      () => submitPostseasonLineup(state, ps, series.id, a[0]!, { teamId: teamA.id, sets: [{ setNumber: 9, playerIds: [a[0]!, a[1]!] }] }, NOW),
      'INVALID_SET_NUMBER',
    );
    // 세트 번호 중복
    expectLeagueError(
      () =>
        submitPostseasonLineup(
          state,
          ps,
          series.id,
          a[0]!,
          { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [a[0]!, a[1]!] }, { setNumber: 1, playerIds: [a[2]!, a[3]!] }] },
          NOW,
        ),
      'INVALID_INPUT',
    );
  });

  it('시리즈 내 동일 멤버 중복 출전: 기본 차단(DUPLICATE_SET_PLAYER), 허용 옵션이면 경고 표시', () => {
    const { state, ps, series, teamA, a } = setup2v2();
    expectLeagueError(
      () =>
        submitPostseasonLineup(
          state,
          ps,
          series.id,
          a[0]!,
          { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [a[0]!, a[1]!] }, { setNumber: 2, playerIds: [a[0]!, a[2]!] }] },
          NOW,
        ),
      'DUPLICATE_SET_PLAYER',
    );

    const allowedState = makeLeague(2, 4, { id: 'L2' });
    finishSchedule(allowedState);
    const allowedPs = startPostseason(allowedState, 'admin', NOW, {
      minGamesForPostseason: 0,
      allowDuplicateSetPlayers: true,
      rng: createSeededRng(1),
    });
    const allowedSeries = allowedPs.series[0]!;
    const allowedTeamA = allowedState.teams[0]!;
    const allowedIds = allowedTeamA.members.map((member) => member.userId);
    submitPostseasonLineup(
      allowedState,
      allowedPs,
      allowedSeries.id,
      allowedIds[0]!,
      {
        teamId: allowedTeamA.id,
        sets: [{ setNumber: 1, playerIds: [allowedIds[0]!, allowedIds[1]!] }, { setNumber: 2, playerIds: [allowedIds[0]!, allowedIds[2]!] }],
      },
      NOW,
    );
    const view = buildPostseasonView(allowedState, allowedPs, { viewerId: allowedIds[0], viewerRole: 'member' });
    const lineup = view.series[0]!.lineups.find((entry) => entry.teamId === allowedTeamA.id)!;
    expect(lineup.duplicatePlayers).toEqual([
      { userId: allowedIds[0], nickname: allowedTeamA.members[0]!.nickname, setNumbers: [1, 2] },
    ]);
    expect(lineup.warnings.join(' ')).toContain('중복 출전');
    expect(lineup.warnings.join(' ')).toContain(allowedTeamA.members[0]!.nickname);
  });

  it('양 팀 엔트리가 모두 제출되면 시리즈가 IN_PROGRESS 로 시작한다', () => {
    const { state, ps, series, teamA, teamB, a, b } = setup2v2();
    submitPostseasonLineup(state, ps, series.id, a[0]!, { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [a[0]!, a[1]!] }] }, NOW);
    expect(series.status).toBe('SCHEDULED');
    submitPostseasonLineup(state, ps, series.id, b[0]!, { teamId: teamB.id, sets: [{ setNumber: 1, playerIds: [b[0]!, b[1]!] }] }, NOW);
    expect(series.status).toBe('IN_PROGRESS');
    expect(series.startedAt).toBe(NOW);
  });

  it('최소 출전 판수(기본 7판) 자격 미달은 차단, 관리자 예외 허용 시 출전 가능 — 7판 이상 뛴 선수는 자동 충족', () => {
    const fresh = makeLeague(2, 4);
    finishSchedule(fresh); // 일정 1경기 → 전원 1판
    const freshA = fresh.teams[0]!;
    const freshIds = freshA.members.map((member) => member.userId);
    const captainA = freshA.captainId;
    const blocked = startPostseason(fresh, 'admin', NOW); // 기본 minGames 7
    const series = blocked.series[0]!;
    expectLeagueError(
      () =>
        submitPostseasonLineup(
          fresh,
          blocked,
          series.id,
          captainA,
          { teamId: freshA.id, sets: [{ setNumber: 1, playerIds: [freshIds[0]!, freshIds[1]!] }] },
          NOW,
        ),
      'INELIGIBLE_PLAYER',
    );
    const view = buildPostseasonView(fresh, blocked, { viewerId: captainA, viewerRole: 'member' });
    expect(view.minGamesForPostseason).toBe(7);
    expect(view.eligibility).toHaveLength(8);
    expect(view.eligibility.find((row) => row.userId === captainA)).toMatchObject({
      gamesPlayed: 1,
      minGames: 7,
      eligible: false,
      exempt: false,
    });
    expect(view.eligibility.find((row) => row.userId === captainA)!.label).toContain('자격 미달');

    // 관리자 예외 허용
    const exemptPs = startPostseason(fresh, 'admin', NOW, { allowIneligiblePlayers: true });
    submitPostseasonLineup(
      fresh,
      exemptPs,
      exemptPs.series[0]!.id,
      captainA,
      { teamId: freshA.id, sets: [{ setNumber: 1, playerIds: [freshIds[0]!, freshIds[1]!] }] },
      NOW,
    );
    const exemptView = buildPostseasonView(fresh, exemptPs, { viewerId: captainA, viewerRole: 'member' });
    expect(exemptView.eligibility.find((row) => row.userId === captainA)).toMatchObject({ eligible: false, exempt: true });
    expect(exemptView.eligibility.find((row) => row.userId === captainA)!.label).toContain('관리자 예외');

    // 자동 매칭 6판 + 일정 1판 = 7판을 뛴 선수는 자격 충족, 1판뿐인 나머지 선수는 미달
    const veteran = makeLeague(2, 4, { id: 'L3' });
    const vetA = veteran.teams[0]!;
    const vetB = veteran.teams[1]!;
    const vetAIds = vetA.members.map((member) => member.userId);
    const vetBIds = vetB.members.map((member) => member.userId);
    for (let i = 0; i < 6; i += 1) {
      playAutoGame(veteran, vetA, vetB, [vetAIds[0]!, vetAIds[1]!], [vetBIds[0]!, vetBIds[1]!], 100, 60);
    }
    finishSchedule(veteran);
    const vetPs = startPostseason(veteran, 'admin', NOW);
    const vetView = buildPostseasonView(veteran, vetPs, { viewerId: vetAIds[0], viewerRole: 'member' });
    expect(vetView.eligibility.find((row) => row.userId === vetAIds[0])).toMatchObject({
      gamesPlayed: 7,
      minGames: 7,
      eligible: true,
      exempt: false,
    });
    expect(vetView.eligibility.find((row) => row.userId === vetAIds[2])).toMatchObject({ gamesPlayed: 1, eligible: false });
    submitPostseasonLineup(
      veteran,
      vetPs,
      vetPs.series[0]!.id,
      vetAIds[0]!,
      { teamId: vetA.id, sets: [{ setNumber: 1, playerIds: [vetAIds[0]!, vetAIds[1]!] }] },
      NOW,
    );
    expectLeagueError(
      () =>
        submitPostseasonLineup(
          veteran,
          vetPs,
          vetPs.series[0]!.id,
          vetAIds[0]!,
          { teamId: vetA.id, sets: [{ setNumber: 2, playerIds: [vetAIds[0]!, vetAIds[2]!] }] },
          NOW,
        ),
      'INELIGIBLE_PLAYER',
    );
  });

  it('자격 미달 선수를 뷰(lineup sets)에서 표시한다', () => {
    const state = makeLeague(2, 4);
    const teamA = state.teams[0]!;
    const teamB = state.teams[1]!;
    const a = teamA.members.map((member) => member.userId);
    const b = teamB.members.map((member) => member.userId);
    for (let i = 0; i < 6; i += 1) {
      playAutoGame(state, teamA, teamB, [a[0]!, a[1]!], [b[0]!, b[1]!], 100, 60);
    }
    finishSchedule(state);
    const ps = startPostseason(state, 'admin', NOW, { allowIneligiblePlayers: true, rng: createSeededRng(1) });
    submitPostseasonLineup(
      state,
      ps,
      ps.series[0]!.id,
      a[0]!,
      { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [a[0]!, a[1]!] }, { setNumber: 2, playerIds: [a[2]!, a[3]!] }] },
      NOW,
    );
    const view = buildPostseasonView(state, ps, { viewerId: a[0], viewerRole: 'member' });
    const lineup = view.series[0]!.lineups.find((entry) => entry.teamId === teamA.id)!;
    expect(lineup.sets.find((set) => set.setNumber === 1)).toMatchObject({ eligible: true, ineligibleNames: [] });
    expect(lineup.sets.find((set) => set.setNumber === 2)).toMatchObject({
      eligible: false,
      ineligibleNames: [teamA.members[2]!.nickname, teamA.members[3]!.nickname],
    });
  });

  it('조회자별 canSubmit: 본인 조 조장 또는 관리자만 true', () => {
    const state = makeLeague(2, 4);
    finishSchedule(state);
    const teamA = state.teams[0]!;
    const captainA = teamA.captainId;
    const memberA = teamA.members[1]!.userId;
    const ps = startPostseason(state, 'admin', NOW, { minGamesForPostseason: 0, rng: createSeededRng(6) });
    const captainView = buildPostseasonView(state, ps, { viewerId: captainA, viewerRole: 'member' });
    expect(captainView.series[0]!.lineups.find((l) => l.teamId === teamA.id)!.canSubmit).toBe(true);
    expect(captainView.series[0]!.lineups.find((l) => l.teamId !== teamA.id)!.canSubmit).toBe(false);
    const memberView = buildPostseasonView(state, ps, { viewerId: memberA, viewerRole: 'member' });
    expect(memberView.series[0]!.lineups.every((l) => !l.canSubmit)).toBe(true);
    const managerView = buildPostseasonView(state, ps, { viewerId: 'admin', viewerRole: 'officer' });
    expect(managerView.series[0]!.lineups.every((l) => l.canSubmit)).toBe(true);
  });
});

describe('7단계 — 세트 결과 · 지각(5분/15분) · 베네핏/패널티 · 시리즈 승패 자동 집계', () => {
  function setup2v2() {
    const state = makeLeague(2, 4);
    finishSchedule(state);
    const ps = startPostseason(state, 'admin', NOW, { minGamesForPostseason: 0, rng: createSeededRng(2) });
    return { state, ps, series: ps.series[0]!, teamA: state.teams[0]!, teamB: state.teams[1]! };
  }

  it('보정 점수 합산으로 세트 승자를 정하고, 선승(3승) 시 시리즈·포스트시즌을 자동 종료한다', () => {
    const { state, ps, series, teamA, teamB } = setup2v2();
    applyPostseasonModifiers(
      state,
      ps,
      series.id,
      { teams: [{ teamId: teamA.id, benefitSetNumbers: [2, 4], benefitPoints: 100, bannedCombosMemo: '2개 조합 금지' }] },
      'admin',
      NOW,
    );
    expect(ps.modifiers!.applied).toBe(true);
    expect(ps.modifiers!.appliedBy).toBe('admin');

    // 세트 1 — teamA 5분 지각: -100점 → 100 - 100 = 0 vs 90 → teamB 승
    recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 100, scoreB: 90, lateMinutes: 5, lateTeamId: teamA.id }, 'admin', NOW);
    expect(series.sets[0]).toMatchObject({
      status: 'completed',
      lateMinutes: 5,
      lateTeamId: teamA.id,
      lateAdjustment: -100,
      lateForfeit: false,
      modifierAdjustmentA: 0,
      effectiveScoreA: 0,
      effectiveScoreB: 90,
      winnerTeamId: teamB.id,
    });
    expect(series.winsA).toBe(0);
    expect(series.winsB).toBe(1);

    // 세트 2 — 1등조 베네핏 +100 → 100 + 100 = 200 vs 80 → teamA 승
    recordPostseasonSetResult(state, ps, series.id, 2, { scoreA: 100, scoreB: 80 }, 'admin', NOW);
    expect(series.sets[1]).toMatchObject({
      modifierAdjustmentA: 100,
      modifierAdjustmentB: 0,
      effectiveScoreA: 200,
      effectiveScoreB: 80,
      winnerTeamId: teamA.id,
    });
    expect(series.winsA).toBe(1);
    expect(series.winsB).toBe(1);

    // 세트 3 — teamB 15분 지각 탈주패: 점수는 더 높지만 탈주패 → teamA 승
    recordPostseasonSetResult(state, ps, series.id, 3, { scoreA: 40, scoreB: 150, lateMinutes: 15, lateTeamId: teamB.id }, 'admin', NOW);
    expect(series.sets[2]).toMatchObject({ lateForfeit: true, lateMinutes: 15, winnerTeamId: teamA.id });
    expect(series.winsA).toBe(2);
    expect(series.winsB).toBe(1);

    // 세트 4 — 1등조 베네핏 +100 + teamB 수동 보정 -100 → 200 vs -50 → teamA 3승 → 시리즈 종료
    recordPostseasonSetResult(state, ps, series.id, 4, { scoreA: 100, scoreB: 50, adjustmentB: -100 }, 'admin', NOW);
    expect(series.sets[3]).toMatchObject({
      adjustmentB: -100,
      modifierAdjustmentA: 100,
      effectiveScoreA: 200,
      effectiveScoreB: -50,
      winnerTeamId: teamA.id,
    });
    expect(series.status).toBe('COMPLETED');
    expect(series.winnerTeamId).toBe(teamA.id);
    expect(series.completedAt).toBe(NOW);
    expect(series.winsA).toBe(3);
    expect(ps.status).toBe('COMPLETED');
    expect(ps.championTeamId).toBe(teamA.id);
    expect(ps.championTeamName).toBe(teamA.name);

    // 종료된 시리즈에는 추가 결과 입력 불가
    expectLeagueError(
      () => recordPostseasonSetResult(state, ps, series.id, 5, { scoreA: 100, scoreB: 0 }, 'admin', NOW),
      'SERIES_COMPLETED',
    );

    const view = buildPostseasonView(state, ps, { viewerId: 'p1', viewerRole: 'member' });
    expect(view.status).toBe('COMPLETED');
    expect(view.championTeamId).toBe(teamA.id);
    expect(view.series[0]!.scoreLabel).toBe(`${teamA.name} 3 : 1 ${teamB.name} (커스텀 5판 3선)`);
    expect(view.series[0]!.sets[0]).toMatchObject({ lateMinutes: 5, lateTeamName: teamA.name, effectiveScoreA: 0, effectiveScoreB: 90 });
    expect(view.voiceChatRequired).toBe(true);
    expect(view.voiceChatNotice).toContain('화공');
    expect(view.series[0]!.voiceChatRequired).toBe(true);
  });

  it('지각·점수 입력 검증: 지각 팀 누락/범위 밖 점수/없는 세트, 5분 미만은 무페널티, 동점 세트는 무승부', () => {
    const { state, ps, series, teamA } = setup2v2();
    expectLeagueError(
      () => recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 100, scoreB: 80, lateMinutes: 5 }, 'admin', NOW),
      'INVALID_INPUT',
    );
    expectLeagueError(
      () => recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 100, scoreB: 80, lateMinutes: 5, lateTeamId: 'nope' }, 'admin', NOW),
      'INVALID_INPUT',
    );
    expectLeagueError(
      () => recordPostseasonSetResult(state, ps, series.id, 9, { scoreA: 100, scoreB: 80 }, 'admin', NOW),
      'SET_NOT_FOUND',
    );
    expectLeagueError(
      () => recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: -1, scoreB: 80 }, 'admin', NOW),
      'INVALID_INPUT',
    );
    expectLeagueError(
      () => recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 10.5, scoreB: 80 }, 'admin', NOW),
      'INVALID_INPUT',
    );

    // 4분 지각 → 페널티 없음
    recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 100, scoreB: 80, lateMinutes: 4, lateTeamId: teamA.id }, 'admin', NOW);
    expect(series.sets[0]).toMatchObject({
      lateMinutes: 4,
      lateAdjustment: 0,
      lateForfeit: false,
      effectiveScoreA: 100,
      effectiveScoreB: 80,
      winnerTeamId: teamA.id,
    });
    // 동점 세트 → 무승부 (승수 증가 없음)
    recordPostseasonSetResult(state, ps, series.id, 2, { scoreA: 100, scoreB: 100 }, 'admin', NOW);
    expect(series.sets[1]).toMatchObject({ winnerTeamId: null, effectiveScoreA: 100, effectiveScoreB: 100 });
    expect(series.winsA).toBe(1);
    expect(series.winsB).toBe(0);
  });

  it('베네핏/패널티를 나중에 적용하면 이미 입력된 세트 결과에도 소급 재계산되고, 해제하면 되돌아간다', () => {
    const state = makeLeague(4, 2);
    finishSchedule(state);
    const ps = startPostseason(state, 'admin', NOW, { minGamesForPostseason: 0, rng: createSeededRng(8) });
    const series = ps.series[0]!; // 1위(team0) vs 4위(team3)
    const m1 = ps.modifiers!.teams.find((team) => team.rank === 1)!;
    const m4 = ps.modifiers!.teams.find((team) => team.rank === 4)!;

    // 적용 전 세트 1: 100 : 100 → 무승부
    recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 100, scoreB: 100 }, 'admin', NOW);
    expect(series.sets[0]!.winnerTeamId).toBeNull();

    // 잘못된 수정은 거부
    expectLeagueError(
      () => applyPostseasonModifiers(state, ps, series.id, { teams: [{ teamId: 'nope', allGamesPenalty: -100 }] }, 'admin', NOW),
      'INVALID_INPUT',
    );
    expectLeagueError(
      () => applyPostseasonModifiers(state, ps, series.id, { teams: [{ teamId: m1.teamId, benefitSetNumbers: [9] }] }, 'admin', NOW),
      'INVALID_INPUT',
    );
    expectLeagueError(() => applyPostseasonModifiers(state, ps, 'nope', {}, 'admin', NOW), 'SERIES_NOT_FOUND');

    // 적용: 1등조 세트 1 +100, 꼴등조 모든 경기 -100 → 200 : 0 → teamA 승으로 재계산
    applyPostseasonModifiers(
      state,
      ps,
      series.id,
      {
        teams: [
          { teamId: m1.teamId, benefitSetNumbers: [1], benefitPoints: 100, bannedCombosMemo: '2개 조합 금지' },
          { teamId: m4.teamId, allGamesPenalty: -100 },
        ],
        notes: ['1등조 베네핏 +100', '꼴등조 전 경기 -100'],
      },
      'admin',
      NOW,
    );
    expect(ps.modifiers).toMatchObject({ applied: true, appliedBy: 'admin' });
    expect(ps.modifiers!.notes).toEqual(['1등조 베네핏 +100', '꼴등조 전 경기 -100']);
    expect(series.sets[0]).toMatchObject({
      modifierAdjustmentA: 100,
      modifierAdjustmentB: -100,
      effectiveScoreA: 200,
      effectiveScoreB: 0,
      winnerTeamId: series.teamAId,
    });
    expect(series.winsA).toBe(1);

    // 세트 2: 100 : 100 → 1등조 베네핏 없음, 꼴등조 -100 → 100 : 0 → teamA 승
    recordPostseasonSetResult(state, ps, series.id, 2, { scoreA: 100, scoreB: 100 }, 'admin', NOW);
    expect(series.sets[1]).toMatchObject({
      modifierAdjustmentA: 0,
      modifierAdjustmentB: -100,
      effectiveScoreA: 100,
      effectiveScoreB: 0,
      winnerTeamId: series.teamAId,
    });
    expect(series.winsA).toBe(2);

    // 적용 해제 → 보정 0으로 소급 재계산 (두 세트 모두 무승부)
    applyPostseasonModifiers(state, ps, series.id, { applied: false }, 'admin', NOW);
    expect(ps.modifiers!.applied).toBe(false);
    expect(series.sets[0]).toMatchObject({ modifierAdjustmentA: 0, modifierAdjustmentB: 0, effectiveScoreA: 100, effectiveScoreB: 100, winnerTeamId: null });
    expect(series.sets[1]).toMatchObject({ modifierAdjustmentA: 0, modifierAdjustmentB: 0, winnerTeamId: null });
    expect(series.winsA).toBe(0);
    expect(series.winsB).toBe(0);
  });

  it('에결 O 포맷: 정규 세트 동점일 때만 에결 세트를 입력할 수 있고, 에결 승자가 시리즈를 가른다', () => {
    const state = makeLeague(2, 4);
    finishSchedule(state);
    const ps = startPostseason(state, 'admin', NOW, {
      maxSets: 7,
      winsRequired: 4,
      hasAceMatch: true,
      minGamesForPostseason: 0,
      rng: createSeededRng(4),
    });
    expect(ps.formatLabel).toBe('커스텀 7판 4선 + 에결 O');
    expect(ps.regularSets).toBe(6);
    const series = ps.series[0]!;
    expect(series.sets).toHaveLength(7);
    expect(series.sets[6]!.isAceMatch).toBe(true);
    expect(series.sets.slice(0, 6).every((set) => !set.isAceMatch)).toBe(true);
    const teamA = state.teams[0]!;
    const teamB = state.teams[1]!;
    const a = teamA.members.map((member) => member.userId);

    // 에결 멤버 제출
    submitPostseasonLineup(
      state,
      ps,
      series.id,
      a[0]!,
      { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [a[0]!, a[1]!] }], acePlayerIds: [a[0]!, a[2]!] },
      NOW,
    );
    const view0 = buildPostseasonView(state, ps, { viewerId: a[0], viewerRole: 'member' });
    const lineupA = view0.series[0]!.lineups.find((entry) => entry.teamId === teamA.id)!;
    expect(lineupA.acePlayerIds).toEqual([a[0], a[2]]);
    expect(lineupA.acePlayerNames).toEqual([teamA.members[0]!.nickname, teamA.members[2]!.nickname]);
    expect(view0.series[0]!.sets[6]!.label).toBe('에결');

    // 에결 멤버는 최대 2명, 없는 포맷에서는 지정 불가
    expectLeagueError(
      () =>
        submitPostseasonLineup(
          state,
          ps,
          series.id,
          a[0]!,
          { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [a[0]!, a[1]!] }], acePlayerIds: [a[0]!, a[1]!, a[2]!] },
          NOW,
        ),
      'INVALID_INPUT',
    );
    // 정규 세트가 끝나기 전에는 에결 입력 불가
    expectLeagueError(
      () => recordPostseasonSetResult(state, ps, series.id, 7, { scoreA: 100, scoreB: 80 }, 'admin', NOW),
      'INVALID_STATUS',
    );
    // 엔트리에 에결 세트 번호(7)를 넣을 수 없다
    expectLeagueError(
      () =>
        submitPostseasonLineup(
          state,
          ps,
          series.id,
          a[0]!,
          { teamId: teamA.id, sets: [{ setNumber: 7, playerIds: [a[0]!, a[1]!] }] },
          NOW,
        ),
      'INVALID_SET_NUMBER',
    );

    // 정규 6세트 3:3 (A,B,A,B,A,B)
    const sides = ['A', 'B', 'A', 'B', 'A', 'B'] as const;
    sides.forEach((side, index) => {
      recordPostseasonSetResult(
        state,
        ps,
        series.id,
        index + 1,
        side === 'A' ? { scoreA: 100, scoreB: 60 } : { scoreA: 60, scoreB: 100 },
        'admin',
        NOW,
      );
    });
    expect(series.winsA).toBe(3);
    expect(series.winsB).toBe(3);
    expect(series.status).toBe('IN_PROGRESS');
    expect(series.winnerTeamId).toBeNull();
    const view1 = buildPostseasonView(state, ps, { viewerId: 'p1', viewerRole: 'member' });
    expect(view1.series[0]).toMatchObject({ winsA: 3, winsB: 3, acePending: true, status: 'IN_PROGRESS' });
    expect(view1.series[0]!.winnerTeamId).toBeNull();

    // 에결 세트 → teamB 승 → 시리즈·포스트시즌 종료 (정규 승수는 3:3 유지)
    recordPostseasonSetResult(state, ps, series.id, 7, { scoreA: 80, scoreB: 120 }, 'admin', NOW);
    expect(series.status).toBe('COMPLETED');
    expect(series.winnerTeamId).toBe(teamB.id);
    expect(series.winsA).toBe(3);
    expect(series.winsB).toBe(3);
    expect(ps.status).toBe('COMPLETED');
    expect(ps.championTeamId).toBe(teamB.id);
    const view2 = buildPostseasonView(state, ps, { viewerId: 'p1', viewerRole: 'member' });
    expect(view2.series[0]!.aceWinnerName).toBe(teamB.name);
    expect(view2.series[0]!.sets[6]).toMatchObject({ isAceMatch: true, status: 'completed', winnerTeamId: teamB.id });

    // 에결 없는 포맷에서 에결 멤버 → ACE_NOT_ALLOWED
    const noAceState = makeLeague(2, 4, { id: 'L4' });
    finishSchedule(noAceState);
    const noAcePs = startPostseason(noAceState, 'admin', NOW, { minGamesForPostseason: 0 });
    expectLeagueError(
      () =>
        submitPostseasonLineup(
          noAceState,
          noAcePs,
          noAcePs.series[0]!.id,
          'p1',
          { teamId: noAceState.teams[0]!.id, sets: [{ setNumber: 1, playerIds: ['p1', 'p2'] }], acePlayerIds: ['p1'] },
          NOW,
        ),
      'ACE_NOT_ALLOWED',
    );
  });
});

describe('7단계 — 4개 조/3개 조 토너먼트 진행과 포스트시즌 우승 확정', () => {
  it('4개 조: 준결승 2경기 → 승자끼리 결승 자동 생성 → 결승 승자가 포스트시즌 우승', () => {
    const state = makeLeague(4, 2);
    finishSchedule(state);
    const ps = startPostseason(state, 'admin', NOW, { minGamesForPostseason: 0, rng: createSeededRng(5) });
    const [semi1, semi2] = ps.series;
    const teams = state.teams;

    // 준결승 1: 1위 vs 4위 → 1위 3:0
    for (let n = 1; n <= 3; n += 1) {
      recordPostseasonSetResult(state, ps, semi1!.id, n, { scoreA: 100, scoreB: 60 }, 'admin', NOW);
    }
    expect(semi1!.status).toBe('COMPLETED');
    expect(semi1!.winnerTeamId).toBe(teams[0]!.id);
    expect(ps.series).toHaveLength(2); // 다른 준결승 미완료 → 결승 미생성

    // 준결승 2: 2위 vs 3위 → 3위(teamB) 3:0
    for (let n = 1; n <= 3; n += 1) {
      recordPostseasonSetResult(state, ps, semi2!.id, n, { scoreA: 60, scoreB: 100 }, 'admin', NOW);
    }
    expect(semi2!.status).toBe('COMPLETED');
    expect(semi2!.winnerTeamId).toBe(teams[2]!.id);
    expect(ps.series).toHaveLength(3);
    const final = ps.series[2]!;
    expect(final).toMatchObject({
      round: 2,
      totalRounds: 2,
      stage: 'final',
      title: '포스트시즌 결승',
      teamAId: teams[0]!.id,
      teamBId: teams[2]!.id,
      teamARank: 1,
      teamBRank: 3,
      status: 'SCHEDULED',
    });
    expect(final.sets.every((set) => set.status === 'scheduled')).toBe(true);
    expect(ps.status).toBe('ACTIVE');

    // 결승: 3위 팀이 3:0 → 포스트시즌 우승
    for (let n = 1; n <= 3; n += 1) {
      recordPostseasonSetResult(state, ps, final.id, n, { scoreA: 50, scoreB: 90 }, 'admin', NOW);
    }
    expect(final.status).toBe('COMPLETED');
    expect(final.winnerTeamId).toBe(teams[2]!.id);
    expect(ps.status).toBe('COMPLETED');
    expect(ps.championTeamId).toBe(teams[2]!.id);
    expect(ps.championTeamName).toBe(teams[2]!.name);

    const view = buildPostseasonView(state, ps, { viewerId: 'p1', viewerRole: 'member' });
    expect(view.series).toHaveLength(3);
    expect(view.series.map((series) => series.stageLabel)).toEqual(['준결승', '준결승', '결승']);
    expect(view.series[2]!.winnerTeamName).toBe(teams[2]!.name);
    expect(view.championTeamName).toBe(teams[2]!.name);
  });

  it('3개 조: 2위 vs 3위 준결승 → 1위(부전승) vs 준결승 승자 결승', () => {
    const three = makeLeague(3, 2);
    finishSchedule(three);
    const ps = startPostseason(three, 'admin', NOW, { minGamesForPostseason: 0, rng: createSeededRng(5) });
    expect(ps.series).toHaveLength(1);
    expect(ps.series[0]).toMatchObject({
      stage: 'semifinal',
      teamARank: 2,
      teamBRank: 3,
      teamAId: three.teams[1]!.id,
      teamBId: three.teams[2]!.id,
      totalRounds: 2,
    });
    for (let n = 1; n <= 3; n += 1) {
      recordPostseasonSetResult(three, ps, ps.series[0]!.id, n, { scoreA: 100, scoreB: 60 }, 'admin', NOW);
    }
    expect(ps.series).toHaveLength(2);
    expect(ps.series[1]).toMatchObject({
      round: 2,
      stage: 'final',
      title: '포스트시즌 결승',
      teamAId: three.teams[0]!.id,
      teamBId: three.teams[1]!.id,
    });
    expect(ps.status).toBe('ACTIVE');
  });

  it('2개 조: 단일 결승 시리즈가 끝나면 포스트시즌이 종료된다', () => {
    const two = makeLeague(2, 4);
    finishSchedule(two);
    const ps = startPostseason(two, 'admin', NOW, { minGamesForPostseason: 0, rng: createSeededRng(5) });
    expect(ps.series).toHaveLength(1);
    expect(ps.series[0]).toMatchObject({ round: 1, totalRounds: 1, stage: 'final', title: '포스트시즌 결승' });
  });
});

describe('7단계 — 포스트시즌 뷰 (시작 전/후 · 자격 · 화공 필수 · 포맷 라벨)', () => {
  it('시작 전 뷰: 자동 포맷·자격 현황·화공 필수 안내·관리자만 canStart', () => {
    const state = makeLeague(2, 4);
    finishSchedule(state);
    const memberView = buildPostseasonView(state, null, { viewerId: 'p1', viewerRole: 'member' });
    expect(memberView).toMatchObject({
      leagueId: state.id,
      started: false,
      status: 'NOT_STARTED',
      formatLabel: '커스텀 5판 3선',
      maxSets: 5,
      winsRequired: 3,
      hasAceMatch: false,
      minGamesForPostseason: 7,
      allowIneligiblePlayers: false,
      allowDuplicateSetPlayers: false,
      voiceChatRequired: true,
      canManage: false,
      canStart: false,
      championTeamId: null,
      championTeamName: null,
      startedAt: null,
      updatedAt: null,
    });
    expect(memberView.format.key).toBe('custom');
    expect(memberView.myCaptainTeamIds).toEqual([state.teams[0]!.id]);
    expect(memberView.eligibility).toHaveLength(8);
    expect(memberView.eligibility[0]).toMatchObject({ minGames: 7, gamesPlayed: 1, eligible: false });
    expect(memberView.voiceChatNotice).toContain('화공');
    expect(memberView.series).toEqual([]);
    expect(memberView.modifiers).toBeNull();

    const managerView = buildPostseasonView(state, null, { viewerId: 'admin', viewerRole: 'leader' });
    expect(managerView).toMatchObject({ canManage: true, canStart: true });

    // 진행 중(ACTIVE) 리그는 아직 시작 불가
    const active = makeLeague(2, 4, { id: 'L9' });
    const activeView = buildPostseasonView(active, null, { viewerId: 'admin', viewerRole: 'leader' });
    expect(activeView.canStart).toBe(false);
  });

  it('시작 후 뷰: 시리즈 스코어보드 라벨 · 엔트리 · 자격 배지 · 베네핏/패널티 카드 데이터가 포함된다', () => {
    const state = makeLeague(4, 2);
    finishSchedule(state);
    const ps = startPostseason(state, 'admin', NOW, { minGamesForPostseason: 0, rng: createSeededRng(11) });
    const series = ps.series[0]!;
    const teamA = state.teams[0]!;
    submitPostseasonLineup(
      state,
      ps,
      series.id,
      'p1',
      { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: ['p1', 'p2'] }] },
      NOW,
    );
    recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 120, scoreB: 80 }, 'admin', NOW);
    const view = buildPostseasonView(state, ps, { viewerId: 'p1', viewerRole: 'member' });
    expect(view).toMatchObject({ started: true, status: 'ACTIVE', formatLabel: '커스텀 5판 3선', voiceChatRequired: true });
    expect(view.series).toHaveLength(2);
    const seriesView = view.series[0]!;
    expect(seriesView.scoreLabel).toBe(`${series.teamAName} 1 : 0 ${series.teamBName} (커스텀 5판 3선)`);
    expect(seriesView.sets[0]).toMatchObject({
      label: '세트 1',
      status: 'completed',
      effectiveScoreA: 120,
      effectiveScoreB: 80,
      winnerTeamName: teamA.name,
    });
    expect(seriesView.sets[0]!.teamAPlayers.map((p) => p.nickname)).toEqual(['선수1', '선수2']);
    expect(seriesView.sets[0]!.teamBPlayers).toEqual([]);
    const lineupA = seriesView.lineups.find((entry) => entry.teamId === teamA.id)!;
    expect(lineupA.submitted).toBe(true);
    expect(lineupA.sets[0]!.playerNames).toEqual(['선수1', '선수2']);
    expect(lineupA.canSubmit).toBe(true);
    expect(seriesView.lineups.find((entry) => entry.teamId !== teamA.id)!.submitted).toBe(false);
    expect(view.modifiers!.teams.map((team) => team.rank)).toEqual([1, 2, 3, 4]);
    expect(view.eligibility.every((row) => row.eligible)).toBe(true);
  });
});
