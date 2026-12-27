/**
 * 7단계 — 포스트시즌 REST API 통합 테스트 (실제 HTTP 서버)
 *   POST /leagues/:leagueId/postseason/start
 *   GET  /leagues/:leagueId/postseason
 *   POST /leagues/:leagueId/postseason/:seriesId/lineup
 *   POST /leagues/:leagueId/postseason/:seriesId/sets/:setNumber/result
 *   POST /leagues/:leagueId/postseason/:seriesId/modifiers
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { LeagueDetail, PostseasonView } from '@trickfour/game-engine';
import { JsonFileClanStore } from '../src/clans/store';
import type { ClanDetail } from '../src/clans/types';
import { createTrickFourServer, type TrickFourServer } from '../src/server';
import { testConfig } from './helpers';

interface ApiResult<T> {
  status: number;
  body: T;
}

let server: TrickFourServer | null = null;
let httpUrl = '';
const tempDirs: string[] = [];

async function startServer(options: { clanStore?: JsonFileClanStore } = {}): Promise<TrickFourServer> {
  const host = createTrickFourServer({
    config: testConfig({ port: 0, host: '127.0.0.1' }),
    ...(options.clanStore ? { clanStore: options.clanStore } : {}),
    logger: () => undefined,
  });
  const addr = await host.listen(0, '127.0.0.1');
  httpUrl = `http://127.0.0.1:${addr.port}`;
  server = host;
  return host;
}

afterEach(async () => {
  if (server) await server.close();
  server = null;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

async function api<T = unknown>(
  method: string,
  path: string,
  token?: string | null,
  body?: unknown,
): Promise<ApiResult<T>> {
  const res = await fetch(`${httpUrl}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed as T };
}

interface Guest {
  token: string;
  userId: string;
  nickname: string;
}

async function guest(nickname: string): Promise<Guest> {
  const res = await api<{ token: string; user: { userId: string; nickname: string } }>('POST', '/auth/guest', null, {
    nickname,
  });
  expect(res.status).toBe(201);
  return { token: res.body.token, userId: res.body.user.userId, nickname: res.body.user.nickname };
}

async function createClan(
  leader: Guest,
  input: { name: string; tag: string },
): Promise<ClanDetail> {
  const res = await api<{ clan: ClanDetail }>('POST', '/clans', leader.token, input);
  expect(res.status).toBe(201);
  return res.body.clan;
}

async function joinByCode(member: Guest, inviteCode: string): Promise<ClanDetail> {
  const res = await api<{ joined: boolean; clan: ClanDetail }>('POST', '/clans/join', member.token, { inviteCode });
  expect(res.status).toBe(200);
  expect(res.body.joined).toBe(true);
  return res.body.clan;
}

async function setupClan(size: number): Promise<{ leader: Guest; officer: Guest; members: Guest[]; clan: ClanDetail }> {
  const leader = await guest('클랜장');
  const clan = await createClan(leader, { name: '포스트시즌 클랜', tag: 'PS' });
  const officer = await guest('부클랜장');
  await joinByCode(officer, clan.inviteCode!);
  const promoted = await api<{ clan: ClanDetail }>(
    'PATCH',
    `/clans/${clan.id}/members/${officer.userId}`,
    leader.token,
    { role: 'officer' },
  );
  expect(promoted.status).toBe(200);
  const members: Guest[] = [];
  for (let i = 0; i < size - 2; i += 1) {
    const m = await guest(`멤버${i + 1}`);
    await joinByCode(m, clan.inviteCode!);
    members.push(m);
  }
  return { leader, officer, members, clan };
}

/** 리그 생성 → 전원 참가 → 조장 지정 → 드래프트 → 일정 전 경기(상위 슬롯 승) → COMPLETED */
async function createAndCompleteLeague(
  leader: Guest,
  clanId: string,
  participants: Guest[],
  captains: Guest[],
  teamCount: number,
  title = '포스트시즌 리그',
): Promise<LeagueDetail> {
  const created = await api<{ league: LeagueDetail }>('POST', `/clans/${clanId}/leagues`, leader.token, {
    title,
    startDate: '2026-01-01',
    endDate: '2030-12-31',
    teamCount,
    draftMode: 'linear',
  });
  expect(created.status).toBe(201);
  const leagueId = created.body.league.id;
  for (const participant of participants) {
    const res = await api<{ league: LeagueDetail }>('POST', `/leagues/${leagueId}/join`, participant.token);
    expect(res.status).toBe(200);
  }
  for (const captain of captains) {
    const res = await api<{ league: LeagueDetail }>('POST', `/leagues/${leagueId}/captains`, leader.token, {
      userId: captain.userId,
      isCaptain: true,
    });
    expect(res.status).toBe(200);
  }
  const started = await api<{ league: LeagueDetail }>('POST', `/leagues/${leagueId}/draft/start`, leader.token);
  expect(started.status).toBe(200);
  let current: LeagueDetail = started.body.league;
  let guard = 0;
  while (current.status === 'DRAFTING') {
    const captainId = current.draft.currentCaptainId;
    if (!captainId) throw new Error('draft captain missing');
    const captain = captains.find((c) => c.userId === captainId);
    if (!captain) throw new Error(`captain not found: ${captainId}`);
    const target = current.draft.pool[0];
    if (!target) throw new Error('draft pool empty while DRAFTING');
    const res = await api<{ league: LeagueDetail }>('POST', `/leagues/${leagueId}/draft/pick`, captain.token, {
      userId: target.userId,
    });
    expect(res.status).toBe(200);
    current = res.body.league;
    guard += 1;
    if (guard > 100) throw new Error('draft runaway');
  }
  expect(current.status).toBe('ACTIVE');
  const slotOf = new Map(current.teams.map((team) => [team.id, team.slot]));
  for (const match of current.matches) {
    const aWins = (slotOf.get(match.teamAId) ?? 0) < (slotOf.get(match.teamBId) ?? 0);
    const res = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${leagueId}/matches/${match.id}/result`,
      leader.token,
      { scoreA: aWins ? 100 : 60, scoreB: aWins ? 60 : 100 },
    );
    expect(res.status).toBe(200);
    current = res.body.league;
  }
  expect(current.status).toBe('COMPLETED');
  return current;
}

async function startPostseason(
  leader: Guest,
  leagueId: string,
  body: Record<string, unknown> = {},
): Promise<PostseasonView> {
  const res = await api<{ postseason: PostseasonView }>(
    'POST',
    `/leagues/${leagueId}/postseason/start`,
    leader.token,
    body,
  );
  expect(res.status).toBe(201);
  return res.body.postseason;
}

describe('7단계 포스트시즌 API — 시작·조회·권한', () => {
  it('리그 종료 후에만 관리자가 시작, GET postseason 에 시리즈·자격·화공 필수·베네핏 초안이 담긴다', async () => {
    await startServer();
    const { leader, officer, members, clan } = await setupClan(8);
    const all = [leader, officer, ...members];

    // 진행 중(ACTIVE) 리그는 아직 시작 불가 + 시작 전 뷰
    const activeCreated = await api<{ league: LeagueDetail }>('POST', `/clans/${clan.id}/leagues`, leader.token, {
      title: '진행 중 리그',
      startDate: '2026-01-01',
      endDate: '2030-12-31',
      teamCount: 2,
      draftMode: 'linear',
    });
    const activeLeague = activeCreated.body.league;
    await api('POST', `/leagues/${activeLeague.id}/join`, leader.token);
    const notYet = await api<{ error: string }>(
      'POST',
      `/leagues/${activeLeague.id}/postseason/start`,
      leader.token,
      {},
    );
    expect(notYet.status).toBe(409);
    expect(notYet.body.error).toBe('INVALID_STATUS');
    const beforeView = await api<{ postseason: PostseasonView }>('GET', `/leagues/${activeLeague.id}/postseason`);
    expect(beforeView.status).toBe(200);
    expect(beforeView.body.postseason).toMatchObject({
      leagueId: activeLeague.id,
      started: false,
      status: 'NOT_STARTED',
      voiceChatRequired: true,
      minGamesForPostseason: 7,
      canStart: false,
    });
    expect(beforeView.body.postseason.voiceChatNotice).toContain('화공');
    expect(beforeView.body.postseason.formatLabel).toBe('커스텀 5판 3선');

    // 4팀 리그 완료 (참가 8명 → 커스텀 5판 3선)
    const captains = [leader, members[1]!, members[3]!, members[5]!];
    const league = await createAndCompleteLeague(leader, clan.id, all, captains, 4);
    expect(league.teams.map((t) => t.memberCount)).toEqual([2, 2, 2, 2]);

    // 일반 멤버·비인증 시작 불가
    const forbidden = await api<{ error: string }>(
      'POST',
      `/leagues/${league.id}/postseason/start`,
      members[0]!.token,
      {},
    );
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('NOT_CLAN_MANAGER');
    const anon = await api<{ error: string }>('POST', `/leagues/${league.id}/postseason/start`, null, {});
    expect(anon.status).toBe(401);

    const ps = await startPostseason(leader, league.id, { allowIneligiblePlayers: true });
    expect(ps).toMatchObject({
      leagueId: league.id,
      started: true,
      status: 'ACTIVE',
      formatLabel: '커스텀 5판 3선',
      maxSets: 5,
      winsRequired: 3,
      hasAceMatch: false,
      regularSets: 5,
      minGamesForPostseason: 7,
      allowIneligiblePlayers: true,
      allowDuplicateSetPlayers: false,
      voiceChatRequired: true,
      canManage: true,
      canStart: false,
      championTeamId: null,
      championTeamName: null,
    });
    expect(ps.voiceChatNotice).toContain('화공');
    expect(ps.series).toHaveLength(2);
    expect(ps.series[0]).toMatchObject({
      round: 1,
      totalRounds: 2,
      stage: 'semifinal',
      stageLabel: '준결승',
      title: '포스트시즌 준결승 1경기',
      teamARank: 1,
      teamBRank: 4,
      status: 'SCHEDULED',
      winsA: 0,
      winsB: 0,
      voiceChatRequired: true,
    });
    expect(ps.series[1]).toMatchObject({ teamARank: 2, teamBRank: 3, title: '포스트시즌 준결승 2경기' });
    expect(ps.series[0]!.teamAId).toBe(league.teams[0]!.id);
    expect(ps.series[0]!.teamBId).toBe(league.teams[3]!.id);
    expect(ps.series[0]!.sets).toHaveLength(5);

    // 최소 출전 자격(기본 7판): 일정 3판뿐 → 미달, 관리자 예외 허용으로 exempt
    expect(ps.eligibility).toHaveLength(8);
    expect(ps.eligibility.every((row) => row.gamesPlayed === 3 && row.minGames === 7)).toBe(true);
    expect(ps.eligibility.every((row) => row.eligible === false && row.exempt === true)).toBe(true);

    // 순위별 베네핏/패널티 자동 초안
    expect(ps.modifiers).not.toBeNull();
    expect(ps.modifiers!.applied).toBe(false);
    expect(ps.modifiers!.teams.map((team) => team.rank).sort()).toEqual([1, 2, 3, 4]);
    const rank1 = ps.modifiers!.teams.find((team) => team.rank === 1)!;
    expect(rank1).toMatchObject({ benefitPoints: 100, bannedCombosMemo: '2개 조합 금지', allGamesPenalty: 0 });
    expect(rank1.benefitSetNumbers).toHaveLength(2);
    expect(ps.modifiers!.teams.find((team) => team.rank === 3)!.penaltySetNumbers).toHaveLength(3);
    expect(ps.modifiers!.teams.find((team) => team.rank === 4)!.allGamesPenalty).toBe(-100);

    // 중복 시작 거부
    const again = await api<{ error: string }>('POST', `/leagues/${league.id}/postseason/start`, leader.token, {});
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('POSTSEASON_ALREADY_STARTED');

    // 조회: 비인증 공개 가능, 조회자 역할에 따라 canManage·canSubmit 이 달라진다
    const anonView = await api<{ postseason: PostseasonView }>('GET', `/leagues/${league.id}/postseason`);
    expect(anonView.status).toBe(200);
    expect(anonView.body.postseason.started).toBe(true);
    expect(anonView.body.postseason.canManage).toBe(false);
    expect(anonView.body.postseason.series[0]!.lineups.every((lineup) => !lineup.canSubmit)).toBe(true);
    const leaderView = await api<{ postseason: PostseasonView }>(
      'GET',
      `/leagues/${league.id}/postseason`,
      leader.token,
    );
    expect(leaderView.body.postseason.canManage).toBe(true);
    expect(leaderView.body.postseason.series[0]!.lineups.every((lineup) => lineup.canSubmit)).toBe(true);

    const missing = await api<{ error: string }>('GET', '/leagues/nope/postseason');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('LEAGUE_NOT_FOUND');
  });

  it('15~16명 참가 리그는 7판 4선(에결 없음), 시작 시 maxSets/winsRequired 를 바꿀 수 있다', async () => {
    await startServer();
    const { leader, officer, members, clan } = await setupClan(16);
    const all = [leader, officer, ...members];
    const captains = [leader, members[3]!, members[7]!, members[11]!];
    const league = await createAndCompleteLeague(leader, clan.id, all, captains, 4, '16명 리그');
    expect(league.participants).toHaveLength(16);
    const ps = await startPostseason(leader, league.id);
    expect(ps).toMatchObject({
      formatLabel: '7판 4선',
      maxSets: 7,
      winsRequired: 4,
      hasAceMatch: false,
      regularSets: 7,
      voiceChatRequired: true,
    });
    expect(ps.series[0]!.sets).toHaveLength(7);
    expect(ps.series[0]!.sets.every((set) => !set.isAceMatch)).toBe(true);

    // 커스텀 오버라이드 + 에결 O
    const league2 = await createAndCompleteLeague(leader, clan.id, all, captains, 4, '에결 리그');
    const ps2 = await startPostseason(leader, league2.id, { maxSets: 7, winsRequired: 4, hasAceMatch: true });
    expect(ps2).toMatchObject({
      formatLabel: '커스텀 7판 4선 + 에결 O',
      maxSets: 7,
      winsRequired: 4,
      hasAceMatch: true,
      regularSets: 6,
    });
    expect(ps2.series[0]!.sets).toHaveLength(7);
    expect(ps2.series[0]!.sets[6]!.isAceMatch).toBe(true);
    expect(ps2.series[0]!.sets[6]!.label).toBe('에결');
  });
});

describe('7단계 포스트시즌 API — 조장 엔트리(라인업) · 자격 · 중복', () => {
  it('조장만 제출, 타 팀·일반 멤버는 403, 중복 출전/다른 조 선수/에결 없는 포맷은 거부, 관리자 대리 제출은 proxy', async () => {
    await startServer();
    const { leader, officer, members, clan } = await setupClan(8);
    const all = [leader, officer, ...members];
    const captains = [leader, members[1]!, members[3]!, members[5]!];
    const league = await createAndCompleteLeague(leader, clan.id, all, captains, 4);
    const ps = await startPostseason(leader, league.id, { allowIneligiblePlayers: true });
    const series = ps.series[0]!; // 1위 vs 4위
    const teamA = league.teams[0]!;
    const teamB = league.teams[3]!;
    const idsA = teamA.members.map((m) => m.userId);
    const idsB = teamB.members.map((m) => m.userId);
    const plainMemberB = teamB.members.find((m) => !m.isCaptain)!.userId;
    const guestById = new Map<string, Guest>(all.map((g) => [g.userId, g]));
    const captainAToken = guestById.get(teamA.captainId)!.token;
    const captainBToken = guestById.get(teamB.captainId)!.token;
    const plainMemberBToken = guestById.get(plainMemberB)!.token;
    const lineupUrl = `/leagues/${league.id}/postseason/${series.id}/lineup`;

    // 일반 멤버(비조장)는 자기 조라도 제출 불가
    const memberTry = await api<{ error: string }>('POST', lineupUrl, plainMemberBToken, {
      teamId: teamB.id,
      sets: [{ setNumber: 1, playerIds: [idsB[0], idsB[1]] }],
    });
    expect(memberTry.status).toBe(403);
    expect(memberTry.body.error).toBe('FORBIDDEN');

    // 타 팀 조장(팀 B)이 팀 A 엔트리 시도 → 403 FORBIDDEN
    const otherCaptain = await api<{ error: string }>('POST', lineupUrl, captainBToken, {
      teamId: teamA.id,
      sets: [{ setNumber: 1, playerIds: [idsA[0], idsA[1]] }],
    });
    expect(otherCaptain.status).toBe(403);
    expect(otherCaptain.body.error).toBe('FORBIDDEN');

    // 같은 세트에 같은 선수 두 번 → 400
    const sameTwice = await api<{ error: string }>('POST', lineupUrl, captainAToken, {
      teamId: teamA.id,
      sets: [{ setNumber: 1, playerIds: [idsA[0], idsA[0]] }],
    });
    expect(sameTwice.status).toBe(400);
    expect(sameTwice.body.error).toBe('INVALID_INPUT');

    // 다른 조 선수 포함 → 409 NOT_PARTICIPANT
    const otherTeamPlayer = await api<{ error: string }>('POST', lineupUrl, captainAToken, {
      teamId: teamA.id,
      sets: [{ setNumber: 1, playerIds: [idsA[0], idsB[0]] }],
    });
    expect(otherTeamPlayer.status).toBe(409);
    expect(otherTeamPlayer.body.error).toBe('NOT_PARTICIPANT');

    // 시리즈 내 동일 멤버 중복 출전 → 409 DUPLICATE_SET_PLAYER (기본 차단)
    const duplicate = await api<{ error: string }>('POST', lineupUrl, captainAToken, {
      teamId: teamA.id,
      sets: [
        { setNumber: 1, playerIds: [idsA[0], idsA[1]] },
        { setNumber: 2, playerIds: [idsA[0], idsA[1]] },
      ],
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe('DUPLICATE_SET_PLAYER');

    // 에결이 없는 포맷에서 에결 멤버 지정 → 409 ACE_NOT_ALLOWED
    const ace = await api<{ error: string }>('POST', lineupUrl, captainAToken, {
      teamId: teamA.id,
      sets: [{ setNumber: 1, playerIds: [idsA[0], idsA[1]] }],
      acePlayerIds: [idsA[0]],
    });
    expect(ace.status).toBe(409);
    expect(ace.body.error).toBe('ACE_NOT_ALLOWED');

    // 조장 본인 제출 성공 (proxy = false)
    const own = await api<{ postseason: PostseasonView }>('POST', lineupUrl, captainAToken, {
      teamId: teamA.id,
      sets: [{ setNumber: 1, playerIds: [idsA[0], idsA[1]] }],
    });
    expect(own.status).toBe(200);
    let seriesView = own.body.postseason.series[0]!;
    expect(seriesView.status).toBe('SCHEDULED'); // 상대 엔트리 미제출
    let lineupA = seriesView.lineups.find((lineup) => lineup.teamId === teamA.id)!;
    expect(lineupA).toMatchObject({ submitted: true, proxy: false, submittedBy: teamA.captainId });
    expect(lineupA.sets[0]).toMatchObject({ setNumber: 1, playerIds: [idsA[0], idsA[1]] });

    // 부클랜장(관리자) 대리 제출 → proxy = true, 양 팀 완료 → IN_PROGRESS
    const proxy = await api<{ postseason: PostseasonView }>('POST', lineupUrl, officer.token, {
      teamId: teamB.id,
      sets: [{ setNumber: 1, playerIds: [idsB[0], idsB[1]] }],
    });
    expect(proxy.status).toBe(200);
    seriesView = proxy.body.postseason.series[0]!;
    expect(seriesView.status).toBe('IN_PROGRESS');
    expect(seriesView.startedAt).not.toBeNull();
    const lineupB = seriesView.lineups.find((lineup) => lineup.teamId === teamB.id)!;
    expect(lineupB).toMatchObject({ submitted: true, proxy: true, submittedBy: officer.userId, submittedByName: officer.nickname });

    // 없는 시리즈 → 404
    const missingSeries = await api<{ error: string }>(
      'POST',
      `/leagues/${league.id}/postseason/nope/lineup`,
      captainAToken,
      { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [idsA[0], idsA[1]] }] },
    );
    expect(missingSeries.status).toBe(404);
    expect(missingSeries.body.error).toBe('SERIES_NOT_FOUND');
  });

  it('최소 출전 7판 자격 미달 선수는 기본 차단(409 INELIGIBLE_PLAYER), 예외 허용·기준 변경으로 통과', async () => {
    await startServer();
    const { leader, officer, members, clan } = await setupClan(8);
    const all = [leader, officer, ...members];
    const captains = [leader, members[3]!];
    const league = await createAndCompleteLeague(leader, clan.id, all, captains, 2, '2팀 자격 리그');
    const ps = await startPostseason(leader, league.id);
    expect(ps.minGamesForPostseason).toBe(7);
    expect(ps.allowIneligiblePlayers).toBe(false);
    expect(ps.eligibility).toHaveLength(8);
    expect(ps.eligibility.every((row) => row.gamesPlayed === 1 && row.eligible === false && row.exempt === false)).toBe(true);
    expect(ps.eligibility[0]!.label).toContain('자격 미달 (1/7판)');

    const series = ps.series[0]!;
    const teamA = league.teams[0]!;
    const idsA = teamA.members.map((m) => m.userId);
    const captainA = all.find((g) => g.userId === teamA.captainId)!;
    const blocked = await api<{ error: string; message: string }>(
      'POST',
      `/leagues/${league.id}/postseason/${series.id}/lineup`,
      captainA.token,
      { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [idsA[0], idsA[1]] }] },
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toBe('INELIGIBLE_PLAYER');
    expect(blocked.body.message).toContain('7판');

    // 다른 2팀 리그: 최소 판수 0 + 중복 허용으로 시작하면 같은 엔트리도 통과
    const league2 = await createAndCompleteLeague(leader, clan.id, all, captains, 2, '2팀 예외 리그');
    const ps2 = await startPostseason(leader, league2.id, {
      minGamesForPostseason: 0,
      allowDuplicateSetPlayers: true,
      allowIneligiblePlayers: true,
    });
    expect(ps2.eligibility.every((row) => row.eligible === true)).toBe(true);
    const series2 = ps2.series[0]!;
    const team2A = league2.teams[0]!;
    const ids2A = team2A.members.map((m) => m.userId);
    const captain2A = all.find((g) => g.userId === team2A.captainId)!;
    const allowed = await api<{ postseason: PostseasonView }>(
      'POST',
      `/leagues/${league2.id}/postseason/${series2.id}/lineup`,
      captain2A.token,
      {
        teamId: team2A.id,
        sets: [
          { setNumber: 1, playerIds: [ids2A[0], ids2A[1]] },
          { setNumber: 2, playerIds: [ids2A[0], ids2A[1]] },
        ],
      },
    );
    expect(allowed.status).toBe(200);
    const lineup = allowed.body.postseason.series[0]!.lineups.find((entry) => entry.teamId === team2A.id)!;
    expect(lineup.submitted).toBe(true);
    expect(lineup.duplicatePlayers[0]).toMatchObject({ setNumbers: [1, 2] });
    expect(lineup.warnings.join(' ')).toContain('중복 출전');
  });
});

describe('7단계 포스트시즌 API — 세트 결과(지각 5분/15분) · 베네핏/패널티 · 토너먼트 완주', () => {
  it('세트 결과·지각·베네핏 적용으로 준결승→결승→포스트시즌 우승이 자동 확정된다', async () => {
    await startServer();
    const { leader, officer, members, clan } = await setupClan(8);
    const all = [leader, officer, ...members];
    const captains = [leader, members[1]!, members[3]!, members[5]!];
    const league = await createAndCompleteLeague(leader, clan.id, all, captains, 4);
    const ps = await startPostseason(leader, league.id, { allowIneligiblePlayers: true });
    const [semi1, semi2] = ps.series;
    const rank1Team = league.teams[0]!;
    const rank3Team = league.teams[2]!;
    const rank4Team = league.teams[3]!;

    // 일반 멤버는 세트 결과 입력 불가
    const memberTry = await api<{ error: string }>(
      'POST',
      `/leagues/${league.id}/postseason/${semi1!.id}/sets/1/result`,
      members[0]!.token,
      { scoreA: 100, scoreB: 80 },
    );
    expect(memberTry.status).toBe(403);
    expect(memberTry.body.error).toBe('NOT_CLAN_MANAGER');

    // 지각 팀 누락 / 없는 세트
    const lateMissingTeam = await api<{ error: string }>(
      'POST',
      `/leagues/${league.id}/postseason/${semi1!.id}/sets/1/result`,
      leader.token,
      { scoreA: 100, scoreB: 80, lateMinutes: 5 },
    );
    expect(lateMissingTeam.status).toBe(400);
    expect(lateMissingTeam.body.error).toBe('INVALID_INPUT');
    const badSet = await api<{ error: string }>(
      'POST',
      `/leagues/${league.id}/postseason/${semi1!.id}/sets/9/result`,
      leader.token,
      { scoreA: 100, scoreB: 80 },
    );
    expect(badSet.status).toBe(404);
    expect(badSet.body.error).toBe('SET_NOT_FOUND');

    // 베네핏/패널티 적용: 1등조 세트 2 +100 / 3등조 세트 1 -100 / 4등조 전 경기 -100
    const memberMods = await api<{ error: string }>(
      'POST',
      `/leagues/${league.id}/postseason/${semi1!.id}/modifiers`,
      officer.token,
      { applied: true },
    );
    expect(memberMods.status).toBe(200); // 부클랜장은 관리자 → 허용
    expect(memberMods.body).toBeDefined();
    const badMod = await api<{ error: string }>(
      'POST',
      `/leagues/${league.id}/postseason/${semi1!.id}/modifiers`,
      leader.token,
      { teams: [{ teamId: 'nope', allGamesPenalty: -100 }] },
    );
    expect(badMod.status).toBe(400);
    expect(badMod.body.error).toBe('INVALID_INPUT');

    const applied = await api<{ postseason: PostseasonView }>(
      'POST',
      `/leagues/${league.id}/postseason/${semi1!.id}/modifiers`,
      leader.token,
      {
        teams: [
          { teamId: rank1Team.id, benefitSetNumbers: [2], benefitPoints: 100, bannedCombosMemo: '2개 조합 금지' },
          { teamId: rank3Team.id, penaltySetNumbers: [1], penaltyPoints: -100 },
          { teamId: rank4Team.id, allGamesPenalty: -100 },
        ],
        notes: ['1등조 +100 / 3등조 -100 / 꼴등조 전 경기 -100'],
        applied: true,
      },
    );
    expect(applied.status).toBe(200);
    expect(applied.body.postseason.modifiers).toMatchObject({ applied: true, appliedBy: leader.userId });
    expect(applied.body.postseason.modifiers!.notes).toEqual(['1등조 +100 / 3등조 -100 / 꼴등조 전 경기 -100']);

    const setUrl = (seriesId: string, setNumber: number) =>
      `/leagues/${league.id}/postseason/${seriesId}/sets/${setNumber}/result`;

    // 세트 1: 1등조(팀 A) 5분 지각 -100 + 꼴등조(팀 B) 전 경기 -100 → 100-100=0 vs 90-100=-10 → 팀 A 승
    const set1 = await api<{ postseason: PostseasonView }>('POST', setUrl(semi1!.id, 1), leader.token, {
      scoreA: 100,
      scoreB: 90,
      lateMinutes: 5,
      lateTeamId: semi1!.teamAId,
    });
    expect(set1.status).toBe(200);
    let seriesView = set1.body.postseason.series[0]!;
    expect(seriesView.sets[0]).toMatchObject({
      status: 'completed',
      scoreA: 100,
      scoreB: 90,
      lateMinutes: 5,
      lateTeamName: rank1Team.name,
      lateAdjustment: -100,
      lateForfeit: false,
      modifierAdjustmentA: 0,
      modifierAdjustmentB: -100,
      effectiveScoreA: 0,
      effectiveScoreB: -10,
      winnerTeamId: semi1!.teamAId,
    });
    expect(seriesView.winsA).toBe(1);
    expect(seriesView.winsB).toBe(0);

    // 세트 2: 1등조 베네핏 +100, 꼴등조 -100 → 200 : -20 → 팀 A 승
    const set2 = await api<{ postseason: PostseasonView }>('POST', setUrl(semi1!.id, 2), leader.token, {
      scoreA: 100,
      scoreB: 80,
    });
    expect(set2.status).toBe(200);
    seriesView = set2.body.postseason.series[0]!;
    expect(seriesView.sets[1]).toMatchObject({
      modifierAdjustmentA: 100,
      modifierAdjustmentB: -100,
      effectiveScoreA: 200,
      effectiveScoreB: -20,
      winnerTeamId: semi1!.teamAId,
    });
    expect(seriesView.winsA).toBe(2);

    // 세트 3: 수동 보정 +100 (팀 B) → 50 : 120-100+100 = 120 → 이번엔 팀 B? scoreB 120 -100 +100 = 120 > 50 → 팀 B 승
    const set3 = await api<{ postseason: PostseasonView }>('POST', setUrl(semi1!.id, 3), leader.token, {
      scoreA: 50,
      scoreB: 120,
      adjustmentB: 100,
    });
    expect(set3.status).toBe(200);
    seriesView = set3.body.postseason.series[0]!;
    expect(seriesView.sets[2]).toMatchObject({
      adjustmentB: 100,
      effectiveScoreA: 50,
      effectiveScoreB: 120,
      winnerTeamId: semi1!.teamBId,
    });
    expect(seriesView.winsA).toBe(2);
    expect(seriesView.winsB).toBe(1);

    // 세트 4: 팀 A 100 : 팀 B 40 → 100-0 : 40-100 = -60 → 팀 A 승 → 3승 → 준결승 1 종료
    const set4 = await api<{ postseason: PostseasonView }>('POST', setUrl(semi1!.id, 4), leader.token, {
      scoreA: 100,
      scoreB: 40,
    });
    expect(set4.status).toBe(200);
    seriesView = set4.body.postseason.series[0]!;
    expect(seriesView).toMatchObject({ status: 'COMPLETED', winsA: 3, winsB: 1, winnerTeamId: rank1Team.id, winnerTeamName: rank1Team.name });
    expect(seriesView.scoreLabel).toBe(`${rank1Team.name} 3 : 1 ${rank4Team.name} (커스텀 5판 3선)`);
    expect(set4.body.postseason.status).toBe('ACTIVE');
    expect(set4.body.postseason.series).toHaveLength(2); // 준결승 2 미완료 → 결승 미생성

    // 종료된 시리즈 세트 결과 수정 불가
    const locked = await api<{ error: string }>('POST', setUrl(semi1!.id, 5), leader.token, {
      scoreA: 100,
      scoreB: 0,
    });
    expect(locked.status).toBe(409);
    expect(locked.body.error).toBe('SERIES_COMPLETED');

    // 준결승 2: 3등조(팀 B) 15분 지각 탈주패 포함 3승 → 결승 자동 생성
    // 세트 1: 팀 A 100 : 팀 B 300 → 100 : 300-100 = 200 → 팀 B 승
    await api('POST', setUrl(semi2!.id, 1), leader.token, { scoreA: 100, scoreB: 300 });
    // 세트 2: 팀 B 10분 지각 -100 → 100 : 150-100 = 50 → 팀 A 승
    const late10 = await api<{ postseason: PostseasonView }>('POST', setUrl(semi2!.id, 2), leader.token, {
      scoreA: 100,
      scoreB: 150,
      lateMinutes: 10,
      lateTeamId: semi2!.teamBId,
    });
    expect(late10.status).toBe(200);
    expect(late10.body.postseason.series[1]!.sets[1]).toMatchObject({
      lateMinutes: 10,
      lateAdjustment: -100,
      lateForfeit: false,
      effectiveScoreA: 100,
      effectiveScoreB: 50,
      winnerTeamId: semi2!.teamAId,
    });
    // 세트 3: 팀 A 100 : 팀 B 250 → 100 : 250-100 = 150 → 팀 B 승
    await api('POST', setUrl(semi2!.id, 3), leader.token, { scoreA: 100, scoreB: 250 });
    // 세트 4: 팀 B 15분 지각 탈주패 (점수는 높아도 탈주패) → 팀 A 승
    const forfeit = await api<{ postseason: PostseasonView }>('POST', setUrl(semi2!.id, 4), leader.token, {
      scoreA: 40,
      scoreB: 500,
      lateMinutes: 15,
      lateTeamId: semi2!.teamBId,
    });
    expect(forfeit.status).toBe(200);
    expect(forfeit.body.postseason.series[1]!.sets[3]).toMatchObject({ lateForfeit: true, lateMinutes: 15, winnerTeamId: semi2!.teamAId });
    // 세트 5: 팀 A 100 : 팀 B 50 → 100 : 50 → 팀 A 승 → 3승(세트 2, 4, 5)
    const set5 = await api<{ postseason: PostseasonView }>('POST', setUrl(semi2!.id, 5), leader.token, {
      scoreA: 100,
      scoreB: 50,
    });
    expect(set5.status).toBe(200);
    const afterSemi2 = set5.body.postseason;
    expect(afterSemi2.series[1]).toMatchObject({ status: 'COMPLETED', winsA: 3, winnerTeamId: semi2!.teamAId });
    expect(afterSemi2.series).toHaveLength(3);
    const finalSeries = afterSemi2.series[2]!;
    expect(finalSeries).toMatchObject({
      round: 2,
      totalRounds: 2,
      stage: 'final',
      stageLabel: '결승',
      title: '포스트시즌 결승',
      teamAId: rank1Team.id,
      teamARank: 1,
      teamBId: semi2!.teamAId, // 2위(팀 A) 승리
      teamBRank: 2,
      status: 'SCHEDULED',
    });
    expect(afterSemi2.status).toBe('ACTIVE');

    // 결승: 2위 팀(팀 B 자리, 세트 1 패널티는 3등조에게만 적용 → 2등조는 패널티 없음)이 3:0
    // 세트 1: 100 : 200 → 팀 A 100 vs 팀 B 200 → 팀 B 승
    await api('POST', setUrl(finalSeries.id, 1), leader.token, { scoreA: 100, scoreB: 200 });
    // 세트 2: 팀 A 1등조 베네핏 +100 → 50+100=150 : 200 → 팀 B 승
    const finalSet2 = await api<{ postseason: PostseasonView }>('POST', setUrl(finalSeries.id, 2), leader.token, {
      scoreA: 50,
      scoreB: 200,
    });
    expect(finalSet2.body.postseason.series[2]!.sets[1]).toMatchObject({
      modifierAdjustmentA: 100,
      effectiveScoreA: 150,
      effectiveScoreB: 200,
      winnerTeamId: finalSeries.teamBId,
    });
    // 세트 3: 50 : 120 → 팀 B 3승 → 결승 종료 → 포스트시즌 우승
    const finalSet3 = await api<{ postseason: PostseasonView }>('POST', setUrl(finalSeries.id, 3), leader.token, {
      scoreA: 50,
      scoreB: 120,
    });
    expect(finalSet3.status).toBe(200);
    const done = finalSet3.body.postseason;
    expect(done.status).toBe('COMPLETED');
    expect(done.championTeamId).toBe(finalSeries.teamBId);
    expect(done.championTeamName).toBe(finalSeries.teamBName);
    expect(done.series[2]).toMatchObject({ status: 'COMPLETED', winnerTeamId: finalSeries.teamBId, winsB: 3 });

    // GET 으로도 최종 상태 확인
    const finalView = await api<{ postseason: PostseasonView }>('GET', `/leagues/${league.id}/postseason`);
    expect(finalView.body.postseason).toMatchObject({
      status: 'COMPLETED',
      championTeamId: finalSeries.teamBId,
      championTeamName: finalSeries.teamBName,
    });
    expect(finalView.body.postseason.series).toHaveLength(3);
    expect(finalView.body.postseason.voiceChatRequired).toBe(true);
  });
});

describe('7단계 포스트시즌 JSON 파일 영속화', () => {
  it('JSON 파일 저장소로 서버를 재시작해도 포스트시즌 시리즈·세트 결과·엔트리가 유지된다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trickfour-postseason-'));
    tempDirs.push(dir);
    const filePath = join(dir, 'clans.json');

    const first = await startServer({ clanStore: new JsonFileClanStore(filePath) });
    expect(first.clanStore.kind).toBe('json');
    const { leader, officer, members, clan } = await setupClan(8);
    const all = [leader, officer, ...members];
    const captains = [leader, members[3]!];
    const league = await createAndCompleteLeague(leader, clan.id, all, captains, 2, '저장 포스트시즌 리그');
    const ps = await startPostseason(leader, league.id, { allowIneligiblePlayers: true });
    const series = ps.series[0]!;
    const teamA = league.teams[0]!;
    const idsA = teamA.members.map((m) => m.userId);
    const captainA = all.find((g) => g.userId === teamA.captainId)!;
    const lineup = await api('POST', `/leagues/${league.id}/postseason/${series.id}/lineup`, captainA.token, {
      teamId: teamA.id,
      sets: [{ setNumber: 1, playerIds: [idsA[0], idsA[1]] }],
    });
    expect(lineup.status).toBe(200);
    const set1 = await api('POST', `/leagues/${league.id}/postseason/${series.id}/sets/1/result`, leader.token, {
      scoreA: 120,
      scoreB: 80,
    });
    expect(set1.status).toBe(200);
    await first.close();
    server = null;

    await startServer({ clanStore: new JsonFileClanStore(filePath) });
    const reloaded = await api<{ postseason: PostseasonView }>('GET', `/leagues/${league.id}/postseason`, leader.token);
    expect(reloaded.status).toBe(200);
    const persisted = reloaded.body.postseason;
    expect(persisted).toMatchObject({ started: true, status: 'ACTIVE', leagueId: league.id, formatLabel: '커스텀 5판 3선' });
    expect(persisted.series).toHaveLength(1);
    expect(persisted.series[0]!.sets[0]).toMatchObject({
      status: 'completed',
      effectiveScoreA: 120,
      effectiveScoreB: 80,
      winnerTeamId: series.teamAId,
    });
    expect(persisted.series[0]!.lineups.find((entry) => entry.teamId === teamA.id)).toMatchObject({ submitted: true });
    expect(persisted.modifiers).not.toBeNull();
    expect(persisted.modifiers!.teams).toHaveLength(2);
  });
});

describe('포스트시즌 API — 일정·체크인·자동 지각 · 블라인드 엔트리 · 사다리/핀볼 추첨', () => {
  it('관리자만 일정 설정, 팀원 체크인 → 자동 지각(5분 -100 / 15분 탈주패)이 세트 결과에 반영되고 수동 우선한다', async () => {
    await startServer();
    const { leader, officer, members, clan } = await setupClan(8);
    const all = [leader, officer, ...members];
    const captains = [members[0]!, members[3]!];
    const league = await createAndCompleteLeague(leader, clan.id, all, captains, 2, '일정 체크인 리그');
    const ps = await startPostseason(leader, league.id, { minGamesForPostseason: 0 });
    const series = ps.series[0]!;
    const teamA = league.teams[0]!;
    const teamB = league.teams[1]!;
    const idsB = teamB.members.map((m) => m.userId);
    const byId = new Map(all.map((g) => [g.userId, g]));
    const captainA = byId.get(teamA.captainId)!;
    const captainB = byId.get(teamB.captainId)!;
    const plainB = byId.get(
      idsB.find((id) => id !== teamB.captainId && id !== leader.userId && id !== officer.userId)!,
    )!;
    const scheduleUrl = `/leagues/${league.id}/postseason/${series.id}/schedule`;
    const resultUrl = (n: number) => `/leagues/${league.id}/postseason/${series.id}/sets/${n}/result`;
    const checkinUrl = (n: number) => `/leagues/${league.id}/postseason/${series.id}/sets/${n}/checkin`;

    // 비관리자(조장) 일정 설정 → 403 (관리자 아님)
    const forbidden = await api<{ error: string }>('POST', scheduleUrl, captainA.token, { scheduledAt: '2026-12-28 20:00' });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('NOT_CLAN_MANAGER');

    // 관리자(부클랜장)가 KST 로컬 시각으로 시리즈 일정 설정 → UTC ISO 로 저장
    const scheduled = await api<{ postseason: PostseasonView }>('POST', scheduleUrl, officer.token, {
      scheduledAt: '2026-12-28 20:00',
    });
    expect(scheduled.status).toBe(200);
    let seriesView = scheduled.body.postseason.series[0]!;
    expect(seriesView.scheduledAt).toBe('2026-12-28T11:00:00.000Z');
    expect(seriesView.sets[0]).toMatchObject({ scheduledAt: '2026-12-28T11:00:00.000Z', ownScheduledAt: null });
    expect(seriesView.sets[0]!.latePreview.label).toBe('체크인 대기');

    // 특정 세트(2세트) 예정 시각 별도 지정
    const setScheduled = await api<{ postseason: PostseasonView }>('POST', scheduleUrl, leader.token, {
      scheduledAt: '2026-12-29 19:30',
      setNumber: 2,
    });
    expect(setScheduled.status).toBe(200);
    seriesView = setScheduled.body.postseason.series[0]!;
    expect(seriesView.sets[1]).toMatchObject({
      scheduledAt: '2026-12-29T10:30:00.000Z',
      ownScheduledAt: '2026-12-29T10:30:00.000Z',
    });
    expect(seriesView.sets[0]!.scheduledAt).toBe('2026-12-28T11:00:00.000Z');

    // 잘못된 시각/세트 번호
    const badTime = await api<{ error: string }>('POST', scheduleUrl, leader.token, { scheduledAt: 'nope' });
    expect(badTime.status).toBe(400);
    expect(badTime.body.error).toBe('INVALID_INPUT');
    const badSet = await api<{ error: string }>('POST', scheduleUrl, leader.token, { scheduledAt: '2026-12-28 20:00', setNumber: 9 });
    expect(badSet.status).toBe(409);
    expect(badSet.body.error).toBe('INVALID_SET_NUMBER');

    // 상대 조 조원이 팀 A 체크인 시도 → 403
    const wrongTeam = await api<{ error: string }>('POST', checkinUrl(1), plainB.token, {
      teamId: teamA.id,
      checkedInAt: '2026-12-28T11:07:00.000Z',
    });
    expect(wrongTeam.status).toBe(403);
    expect(wrongTeam.body.error).toBe('FORBIDDEN');

    // 팀 A 조장이 7분 늦게 체크인 → 미리보기 '지각 7분 (-100점)'
    const checkA = await api<{ postseason: PostseasonView }>('POST', checkinUrl(1), captainA.token, {
      teamId: teamA.id,
      checkedInAt: '2026-12-28T11:07:00.000Z',
    });
    expect(checkA.status).toBe(200);
    let set1 = checkA.body.postseason.series[0]!.sets[0]!;
    expect(set1).toMatchObject({ teamACheckInAt: '2026-12-28T11:07:00.000Z', teamBCheckInAt: null });
    expect(set1.latePreview).toMatchObject({ label: '지각 7분 (-100점)', lateTeamId: teamA.id, adjustment: -100 });
    expect(set1.lateTeamA).toMatchObject({ lateMinutes: 7, verdict: 'penalty', adjustment: -100 });
    expect(set1.lateTeamB).toMatchObject({ lateMinutes: null, verdict: null, label: '체크인 전' });

    // 팀 B 일반 멤버가 정시 체크인 → actualStartedAt = 더 늦은 체크인 시각
    const checkB = await api<{ postseason: PostseasonView }>('POST', checkinUrl(1), plainB.token, {
      teamId: teamB.id,
      checkedInAt: '2026-12-28T11:00:00.000Z',
    });
    expect(checkB.status).toBe(200);
    set1 = checkB.body.postseason.series[0]!.sets[0]!;
    expect(set1.actualStartedAt).toBe('2026-12-28T11:07:00.000Z');
    expect(set1.lateTeamB).toMatchObject({ lateMinutes: 0, verdict: 'normal', label: '정상' });

    // 결과 입력(수동 지각값 없음) → 자동 계산: 팀 A 7분 지각 -100점
    const auto7 = await api<{ postseason: PostseasonView }>('POST', resultUrl(1), leader.token, { scoreA: 100, scoreB: 90 });
    expect(auto7.status).toBe(200);
    set1 = auto7.body.postseason.series[0]!.sets[0]!;
    expect(set1).toMatchObject({
      autoLateSource: 'checkin',
      lateMinutes: 7,
      lateTeamId: teamA.id,
      lateAdjustment: -100,
      lateForfeit: false,
      effectiveScoreA: 0,
      effectiveScoreB: 90,
      winnerTeamId: teamB.id,
    });
    expect(set1.latePreview.label).toBe('지각 7분 (-100점)');

    // 세트 2: 팀 B가 18분 늦게 체크인 → 자동 탈주패 (점수와 무관하게 팀 A 승)
    const checkA2 = await api<{ postseason: PostseasonView }>('POST', checkinUrl(2), captainA.token, {
      teamId: teamA.id,
      checkedInAt: '2026-12-29T10:30:00.000Z',
    });
    expect(checkA2.status).toBe(200);
    const checkB2 = await api<{ postseason: PostseasonView }>('POST', checkinUrl(2), captainB.token, {
      teamId: teamB.id,
      checkedInAt: '2026-12-29T10:48:00.000Z',
    });
    expect(checkB2.status).toBe(200);
    expect(checkB2.body.postseason.series[0]!.sets[1]!.latePreview).toMatchObject({
      label: '지각 18분 (탈주패)',
      forfeit: true,
      lateTeamId: teamB.id,
    });
    const auto18 = await api<{ postseason: PostseasonView }>('POST', resultUrl(2), leader.token, { scoreA: 40, scoreB: 200 });
    expect(auto18.status).toBe(200);
    expect(auto18.body.postseason.series[0]!.sets[1]).toMatchObject({
      autoLateSource: 'checkin',
      lateMinutes: 18,
      lateTeamId: teamB.id,
      lateForfeit: true,
      winnerTeamId: teamA.id,
    });

    // 세트 3: 수동 lateMinutes 가 있으면 체크인이 없어도 수동 우선 (autoLateSource = manual)
    const manual = await api<{ postseason: PostseasonView }>('POST', resultUrl(3), leader.token, {
      scoreA: 100,
      scoreB: 100,
      lateMinutes: 5,
      lateTeamId: teamA.id,
    });
    expect(manual.status).toBe(200);
    expect(manual.body.postseason.series[0]!.sets[2]).toMatchObject({
      autoLateSource: 'manual',
      lateMinutes: 5,
      lateTeamId: teamA.id,
      lateAdjustment: -100,
      effectiveScoreA: 0,
      effectiveScoreB: 100,
      winnerTeamId: teamB.id,
    });

    // 없는 세트 체크인 → 404 SET_NOT_FOUND, 로그인 없음 → 401
    const missingSet = await api<{ error: string }>('POST', checkinUrl(9), captainA.token, { teamId: teamA.id });
    expect(missingSet.status).toBe(404);
    expect(missingSet.body.error).toBe('SET_NOT_FOUND');
    const anon = await api<{ error: string }>('POST', checkinUrl(4), null, { teamId: teamA.id });
    expect(anon.status).toBe(401);
  });

  it('블라인드 엔트리: 한 팀만 제출하면 상대 조회자 응답에서 선수 명단이 마스킹되고, 양 팀 제출 시 동시 공개된다', async () => {
    await startServer();
    const { leader, members, clan } = await setupClan(8);
    const all = [leader, ...members];
    const captains = [leader, members[3]!];
    const league = await createAndCompleteLeague(leader, clan.id, all, captains, 2, '블라인드 리그');
    const ps = await startPostseason(leader, league.id, { minGamesForPostseason: 0 });
    const series = ps.series[0]!;
    const teamA = league.teams[0]!;
    const teamB = league.teams[1]!;
    const idsA = teamA.members.map((m) => m.userId);
    const idsB = teamB.members.map((m) => m.userId);
    const byId = new Map(all.map((g) => [g.userId, g]));
    const captainA = byId.get(teamA.captainId)!;
    const captainB = byId.get(teamB.captainId)!;
    const plainB = byId.get(
      idsB.find((id) => id !== teamB.captainId && id !== leader.userId)!,
    )!;
    const viewUrl = `/leagues/${league.id}/postseason`;
    const lineupUrl = `/leagues/${league.id}/postseason/${series.id}/lineup`;

    // 팀 A 조장만 제출
    const submitA = await api<{ postseason: PostseasonView }>('POST', lineupUrl, captainA.token, {
      teamId: teamA.id,
      sets: [{ setNumber: 1, playerIds: [idsA[0], idsA[1]] }],
    });
    expect(submitA.status).toBe(200);
    expect(submitA.body.postseason.series[0]!.isRevealed).toBe(false);
    expect(submitA.body.postseason.series[0]!.lineups.find((l) => l.teamId === teamA.id)).toMatchObject({
      submitted: true,
      hidden: false,
      isRevealed: false,
    });

    // 상대 팀 조장 GET → 팀 A 엔트리는 마스킹(빈 배열)만 반환
    const enemy = await api<{ postseason: PostseasonView }>('GET', viewUrl, captainB.token);
    expect(enemy.status).toBe(200);
    const enemySeries = enemy.body.postseason.series[0]!;
    expect(enemySeries.isRevealed).toBe(false);
    expect(enemySeries.revealedAt).toBeNull();
    const masked = enemySeries.lineups.find((l) => l.teamId === teamA.id)!;
    expect(masked).toMatchObject({
      submitted: true,
      hidden: true,
      isRevealed: false,
      sets: [],
      acePlayerIds: [],
      acePlayerNames: [],
    });
    // 응답 어디에도 상대 선수 id·닉네임이 새어 나오지 않는다
    expect(JSON.stringify(masked)).not.toContain(idsA[1]!);
    expect(JSON.stringify(masked)).not.toContain(teamA.members[1]!.nickname);

    // 상대 팀 일반 멤버·비로그인 조회자도 마스킹
    const enemyMember = await api<{ postseason: PostseasonView }>('GET', viewUrl, plainB.token);
    expect(enemyMember.body.postseason.series[0]!.lineups.find((l) => l.teamId === teamA.id)!.hidden).toBe(true);
    const anon = await api<{ postseason: PostseasonView }>('GET', viewUrl);
    expect(anon.body.postseason.series[0]!.lineups.find((l) => l.teamId === teamA.id)!.hidden).toBe(true);

    // 제출한 본인 팀 조장·관리자는 볼 수 있다
    const own = await api<{ postseason: PostseasonView }>('GET', viewUrl, captainA.token);
    const ownLineup = own.body.postseason.series[0]!.lineups.find((l) => l.teamId === teamA.id)!;
    expect(ownLineup.hidden).toBe(false);
    expect(ownLineup.sets[0]!.playerNames).toEqual([teamA.members[0]!.nickname, teamA.members[1]!.nickname]);
    const manager = await api<{ postseason: PostseasonView }>('GET', viewUrl, leader.token);
    expect(manager.body.postseason.series[0]!.lineups.find((l) => l.teamId === teamA.id)!.hidden).toBe(false);

    // 팀 B 조장 제출 → revealedAt 기록 + 양 팀 동시 공개
    const submitB = await api<{ postseason: PostseasonView }>('POST', lineupUrl, captainB.token, {
      teamId: teamB.id,
      sets: [{ setNumber: 1, playerIds: [idsB[0], idsB[1]] }],
    });
    expect(submitB.status).toBe(200);
    const revealedSeries = submitB.body.postseason.series[0]!;
    expect(revealedSeries.isRevealed).toBe(true);
    expect(revealedSeries.revealedAt).not.toBeNull();
    expect(revealedSeries.status).toBe('IN_PROGRESS');

    // 상대(팀 A) 조장이 다시 조회해도 양 팀 전체 공개
    const revealedForA = await api<{ postseason: PostseasonView }>('GET', viewUrl, captainA.token);
    const rs = revealedForA.body.postseason.series[0]!;
    expect(rs.isRevealed).toBe(true);
    expect(rs.lineups.every((l) => !l.hidden && l.isRevealed && l.sets.length > 0)).toBe(true);
    expect(rs.lineups.find((l) => l.teamId === teamA.id)!.sets[0]!.playerNames).toEqual([
      teamA.members[0]!.nickname,
      teamA.members[1]!.nickname,
    ]);
  });

  it('사다리타기/핀볼 추첨 API: 관리자만, 시드·결과 저장과 동일 시드 재현, 결과 확정 적용이 반영된다', async () => {
    await startServer();
    const { leader, officer, members, clan } = await setupClan(8);
    const all = [leader, officer, ...members];
    const captains = [leader, members[1]!, members[3]!];
    const league = await createAndCompleteLeague(leader, clan.id, all, captains, 3, '추첨 리그');
    const ps = await startPostseason(leader, league.id, { minGamesForPostseason: 0 });
    const series = ps.series[0]!;
    const drawUrl = `/leagues/${league.id}/postseason/${series.id}/modifiers/draw`;
    const modifiersUrl = `/leagues/${league.id}/postseason/${series.id}/modifiers`;

    // 비관리자 → 403
    const forbidden = await api<{ error: string }>('POST', drawUrl, members[0]!.token, { method: 'ladder' });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('NOT_CLAN_MANAGER');

    // 잘못된 방식/시드 → 400
    const badMethod = await api<{ error: string }>('POST', drawUrl, leader.token, { method: 'roulette' });
    expect(badMethod.status).toBe(400);
    expect(badMethod.body.error).toBe('INVALID_INPUT');
    const badSeed = await api<{ error: string }>('POST', drawUrl, leader.token, { method: 'ladder', seed: '한글 시드' });
    expect(badSeed.status).toBe(400);
    expect(badSeed.body.error).toBe('INVALID_INPUT');

    // 사다리타기 추첨 (시드 지정) — 부클랜장(관리자) 실행
    const ladder = await api<{ postseason: PostseasonView }>('POST', drawUrl, officer.token, {
      method: 'ladder',
      seed: 'api-seed-1',
    });
    expect(ladder.status).toBe(200);
    const draw = ladder.body.postseason.modifiers!.draw!;
    expect(draw).toMatchObject({ method: 'ladder', seed: 'api-seed-1', seriesId: series.id, drawnBy: officer.userId });
    expect(draw.drawnAt).not.toBeNull();
    expect(draw.ladderData).not.toBeNull();
    expect(draw.pinballData).toBeNull();
    expect(ladder.body.postseason.series[0]!.drawMethod).toBe('ladder');
    expect(ladder.body.postseason.series[0]!.drawSeed).toBe('api-seed-1');
    const benefitTeam = draw.teams.find((t) => t.rank === 1)!;
    expect(benefitTeam.benefitSetNumbers).toHaveLength(2);
    expect(ladder.body.postseason.modifiers!.teams.find((t) => t.rank === 1)!.benefitSetNumbers).toEqual(
      benefitTeam.benefitSetNumbers,
    );
    expect(draw.teams.find((t) => t.rank === 3)!.penaltySetNumbers).toHaveLength(3);

    // 같은 시드로 다시 추첨하면 완전히 같은 세트·사다리 (재현성)
    const again = await api<{ postseason: PostseasonView }>('POST', drawUrl, leader.token, {
      method: 'ladder',
      seed: 'api-seed-1',
    });
    expect(again.status).toBe(200);
    expect(again.body.postseason.modifiers!.draw!.teams).toEqual(draw.teams);
    expect(again.body.postseason.modifiers!.draw!.ladderData).toEqual(draw.ladderData);

    // 핀볼 추첨 (시드 생략 → 자동 16자리 hex 시드 저장)
    const pinball = await api<{ postseason: PostseasonView }>('POST', drawUrl, leader.token, { method: 'pinball' });
    expect(pinball.status).toBe(200);
    const pdraw = pinball.body.postseason.modifiers!.draw!;
    expect(pdraw.method).toBe('pinball');
    expect(pdraw.seed).toMatch(/^[0-9a-f]{16}$/);
    expect(pdraw.pinballData).not.toBeNull();
    expect(pdraw.pinballData!.paths).toHaveLength(5);
    expect(pdraw.pinballData!.pegs.length).toBe(pdraw.pinballData!.slots * pdraw.pinballData!.rows);

    // 결과 확정 적용 → applied true, 추첨 세트 번호가 유지된다
    const applied = await api<{ postseason: PostseasonView }>('POST', modifiersUrl, leader.token, { applied: true });
    expect(applied.status).toBe(200);
    expect(applied.body.postseason.modifiers!.applied).toBe(true);
    expect(applied.body.postseason.modifiers!.draw!.seed).toBe(pdraw.seed);
    expect(applied.body.postseason.modifiers!.teams.find((t) => t.rank === 3)!.penaltySetNumbers).toEqual(
      pdraw.teams.find((t) => t.rank === 3)!.penaltySetNumbers,
    );
  });
});
