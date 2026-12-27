/**
 * 5단계 — 클랜·내전 리그 HTTP 클라이언트(clanApi) 단위 테스트 (fetch 모의)
 */

import { describe, expect, it } from 'vitest';

import {
  ClanApiError,
  addHallOfFame,
  addLeagueTeamMember,
  applyPostseasonModifiers,
  checkInPostseasonSet,
  createClan,
  createClanLeague,
  decideClanJoinRequest,
  draftLeaguePick,
  drawPostseasonBenefit,
  fetchClanList,
  fetchHallOfFame,
  fetchLeague,
  fetchLeagueQueue,
  fetchPostseason,
  joinClan,
  joinLeagueQueue,
  leaveLeagueQueue,
  recordLeagueMatch,
  recordPostseasonSetResult,
  resolveLeagueMatch,
  setLeagueCaptain,
  setPostseasonSchedule,
  startPostseason,
  submitPostseasonLineup,
  updateClanMember,
  updateClanNotice,
  updateLeagueSettings,
} from '../src/net/clanApi';
import type { FetchLike } from '../src/net/session';

interface Call {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

function mockFetch(handler: (call: Call) => { ok: boolean; status: number; body: unknown }) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const call: Call = { url, method: init?.method ?? 'GET', headers: init?.headers, body: init?.body };
    calls.push(call);
    const result = handler(call);
    return { ok: result.ok, status: result.status, json: async () => result.body };
  };
  return { fetchImpl, calls };
}

const BASE = 'http://localhost:2567';
const TOKEN = 'tf1.test.token';

describe('clanApi — 클랜', () => {
  it('GET /clans: Bearer 토큰과 검색어를 보내고 목록·내 클랜을 파싱한다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      ok: true,
      status: 200,
      body: {
        clans: [
          {
            id: 'c1',
            name: '전기 실무 클랜',
            tag: 'EF',
            description: '',
            joinPolicy: 'open',
            memberCount: 3,
            leagueCount: 1,
            leaderNickname: '길현',
            createdAt: 't',
          },
        ],
        myClanId: 'c1',
        myRole: 'leader',
      },
    }));
    const res = await fetchClanList(BASE, TOKEN, { q: '전기', limit: 10 }, fetchImpl);
    expect(calls[0]!.url).toBe('http://localhost:2567/clans?q=%EC%A0%84%EA%B8%B0&limit=10');
    expect(calls[0]!.headers?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(res.clans).toHaveLength(1);
    expect(res.myClanId).toBe('c1');
    expect(res.myRole).toBe('leader');

    // 토큰 없이(공개 목록)
    const anon = await fetchClanList(BASE, null, {}, fetchImpl);
    expect(anon.myClanId).toBe('c1');
    expect(calls[1]!.headers?.authorization).toBeUndefined();
    expect(calls[1]!.url).toBe('http://localhost:2567/clans');
  });

  it('POST /clans: 요청 본문과 JSON 헤더를 보내고 clan 을 돌려준다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      ok: true,
      status: 201,
      body: { clan: { id: 'c1', name: '전기 실무 클랜', tag: 'ELEC', inviteCode: 'ABC234' } },
    }));
    const clan = await createClan(BASE, TOKEN, { name: '전기 실무 클랜', tag: 'elec', joinPolicy: 'approval' }, fetchImpl);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('http://localhost:2567/clans');
    expect(calls[0]!.headers?.['content-type']).toBe('application/json');
    expect(JSON.parse(calls[0]!.body!)).toEqual({ name: '전기 실무 클랜', tag: 'elec', joinPolicy: 'approval' });
    expect(clan.inviteCode).toBe('ABC234');
  });

  it('POST /clans/join: 초대 코드 가입 결과(joined/request/clan)를 파싱한다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      ok: true,
      status: 200,
      body: { joined: false, request: { id: 'r1', status: 'pending' }, clan: { id: 'c1', isMember: false, myRole: null } },
    }));
    const res = await joinClan(BASE, TOKEN, { clanId: 'c1', message: '가입합니다' }, fetchImpl);
    expect(calls[0]!.url).toBe('http://localhost:2567/clans/join');
    expect(res.joined).toBe(false);
    expect(res.request?.status).toBe('pending');
  });

  it('승인/거절·공지·멤버 역할/추방 요청 경로와 본문이 맞다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ ok: true, status: 200, body: { clan: { id: 'c1', myRole: 'leader' } } }));
    await decideClanJoinRequest(BASE, TOKEN, 'c1', 'r1', 'approve', fetchImpl);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('http://localhost:2567/clans/c1/requests/r1');
    expect(JSON.parse(calls[0]!.body!)).toEqual({ action: 'approve' });

    await updateClanNotice(BASE, TOKEN, 'c1', '새 공지', fetchImpl);
    expect(calls[1]!.method).toBe('PATCH');
    expect(calls[1]!.url).toBe('http://localhost:2567/clans/c1/notice');
    expect(JSON.parse(calls[1]!.body!)).toEqual({ notice: '새 공지' });

    await updateClanMember(BASE, TOKEN, 'c1', 'u2', { role: 'officer' }, fetchImpl);
    expect(calls[2]!.method).toBe('PATCH');
    expect(calls[2]!.url).toBe('http://localhost:2567/clans/c1/members/u2');
    expect(JSON.parse(calls[2]!.body!)).toEqual({ role: 'officer' });

    await updateClanMember(BASE, TOKEN, 'c1', 'u2', { kick: true }, fetchImpl);
    expect(JSON.parse(calls[3]!.body!)).toEqual({ kick: true });
  });
});

describe('clanApi — 내전 리그', () => {
  it('리그 생성·조회·드래프트·결과·설정·팀원 추가 엔드포인트를 정확히 호출한다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ ok: true, status: 200, body: { league: { id: 'L1' } } }));
    await createClanLeague(
      BASE,
      TOKEN,
      'c1',
      {
        title: '수요일 내전',
        startDate: '2026-12-27',
        endDate: '2027-01-10',
        teamCount: 9,
        draftMode: 'snake',
        allowMidLeagueJoin: false,
      },
      fetchImpl,
    );
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('http://localhost:2567/clans/c1/leagues');
    expect(JSON.parse(calls[0]!.body!)).toMatchObject({ teamCount: 9, allowMidLeagueJoin: false });

    await fetchLeague(BASE, TOKEN, 'L1', fetchImpl);
    expect(calls[1]!.method).toBe('GET');
    expect(calls[1]!.url).toBe('http://localhost:2567/leagues/L1');

    await setLeagueCaptain(BASE, TOKEN, 'L1', { userId: 'u1', isCaptain: true }, fetchImpl);
    expect(calls[2]!.url).toBe('http://localhost:2567/leagues/L1/captains');
    expect(JSON.parse(calls[2]!.body!)).toEqual({ userId: 'u1', isCaptain: true });

    await draftLeaguePick(BASE, TOKEN, 'L1', 'p1', fetchImpl);
    expect(calls[3]!.url).toBe('http://localhost:2567/leagues/L1/draft/pick');
    expect(JSON.parse(calls[3]!.body!)).toEqual({ userId: 'p1' });

    await recordLeagueMatch(BASE, TOKEN, 'L1', 'm1', 100, 80, fetchImpl);
    expect(calls[4]!.url).toBe('http://localhost:2567/leagues/L1/matches/m1/result');
    expect(JSON.parse(calls[4]!.body!)).toEqual({ scoreA: 100, scoreB: 80 });

    await updateLeagueSettings(BASE, TOKEN, 'L1', { allowMidLeagueJoin: true }, fetchImpl);
    expect(calls[5]!.method).toBe('PATCH');
    expect(calls[5]!.url).toBe('http://localhost:2567/leagues/L1/settings');
    expect(JSON.parse(calls[5]!.body!)).toEqual({ allowMidLeagueJoin: true });

    await addLeagueTeamMember(BASE, TOKEN, 'L1', 'L1-team-1', 'u9', fetchImpl);
    expect(calls[6]!.method).toBe('POST');
    expect(calls[6]!.url).toBe('http://localhost:2567/leagues/L1/teams/L1-team-1/members');
    expect(JSON.parse(calls[6]!.body!)).toEqual({ userId: 'u9' });
  });

  it('서버 오류(409 MID_LEAGUE_JOIN_DISABLED 등)는 상태·코드가 보존된 ClanApiError 로 던진다', async () => {
    const { fetchImpl } = mockFetch(() => ({
      ok: false,
      status: 409,
      body: { error: 'MID_LEAGUE_JOIN_DISABLED', message: '이 리그는 진행 중 새 클랜원 추가가 허용되지 않았습니다.' },
    }));
    const error = await addLeagueTeamMember(BASE, TOKEN, 'L1', 'T1', 'u9', fetchImpl).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ClanApiError);
    expect(error).toMatchObject({
      status: 409,
      code: 'MID_LEAGUE_JOIN_DISABLED',
      message: '이 리그는 진행 중 새 클랜원 추가가 허용되지 않았습니다.',
    });

    const forbidden = mockFetch(() => ({ ok: false, status: 403, body: { error: 'NOT_YOUR_PICK', message: '차례가 아닙니다.' } }));
    await expect(draftLeaguePick(BASE, TOKEN, 'L1', 'p1', forbidden.fetchImpl)).rejects.toMatchObject({
      status: 403,
      code: 'NOT_YOUR_PICK',
    });

    const unauthorized = mockFetch(() => ({ ok: false, status: 401, body: { error: 'AUTH_REQUIRED', message: '세션 토큰이 필요합니다.' } }));
    await expect(fetchLeague(BASE, null, 'L1', unauthorized.fetchImpl)).rejects.toMatchObject({ status: 401 });
  });

  it('네트워크 오류는 status 0 NETWORK_ERROR 로 구분한다', async () => {
    const offline: FetchLike = async () => {
      throw new Error('ECONNREFUSED');
    };
    const error = await fetchClanList(BASE, TOKEN, {}, offline).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ClanApiError);
    expect((error as ClanApiError).status).toBe(0);
    expect((error as ClanApiError).code).toBe('NETWORK_ERROR');
  });
});

describe('clanApi — 6단계 자동 매칭·판정·명예의 전당', () => {
  it('큐 참여/이탈/조회·판정·명예의 전당 경로와 본문을 정확히 호출한다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      ok: true,
      status: 200,
      body: { queue: { pairs: [], solos: [], myEntry: null }, matched: [], warnings: [], league: { id: 'L1' } },
    }));
    await joinLeagueQueue(BASE, TOKEN, 'L1', { mode: 'pair', partnerId: 'u2', isDexMatch: true }, fetchImpl);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('http://localhost:2567/leagues/L1/queue/join');
    expect(JSON.parse(calls[0]!.body!)).toEqual({ mode: 'pair', partnerId: 'u2', isDexMatch: true });

    await leaveLeagueQueue(BASE, TOKEN, 'L1', fetchImpl);
    expect(calls[1]!.method).toBe('POST');
    expect(calls[1]!.url).toBe('http://localhost:2567/leagues/L1/queue/leave');

    await fetchLeagueQueue(BASE, TOKEN, 'L1', fetchImpl);
    expect(calls[2]!.method).toBe('GET');
    expect(calls[2]!.url).toBe('http://localhost:2567/leagues/L1/queue');

    await resolveLeagueMatch(BASE, TOKEN, 'L1', 'm1', { type: 'disaster', disasterScoreDiff: 500, leadingTeamId: 't1' }, fetchImpl);
    expect(calls[3]!.method).toBe('POST');
    expect(calls[3]!.url).toBe('http://localhost:2567/leagues/L1/matches/m1/resolve');
    expect(JSON.parse(calls[3]!.body!)).toEqual({ type: 'disaster', disasterScoreDiff: 500, leadingTeamId: 't1' });

    const hofHandler = mockFetch((call) => ({
      ok: true,
      status: call.method === 'POST' ? 201 : 200,
      body: call.method === 'POST'
        ? { entry: { id: 'h1', season: '35회' }, entries: [{ id: 'h1', season: '35회' }] }
        : { clanId: 'c1', entries: [{ id: 'h1', season: '35회' }] },
    }));
    const added = await addHallOfFame(
      BASE,
      TOKEN,
      'c1',
      {
        season: '35회',
        championTeamName: '차단기 조',
        championCaptainNickname: '불꽃전기',
        mvpNickname: '배선장인',
        pointsKingNickname: '길현',
        pointsKingPoints: 42,
        members: [{ nickname: '불꽃전기' }],
      },
      hofHandler.fetchImpl,
    );
    expect(hofHandler.calls[0]!.method).toBe('POST');
    expect(hofHandler.calls[0]!.url).toBe('http://localhost:2567/clans/c1/hall-of-fame');
    expect(JSON.parse(hofHandler.calls[0]!.body!)).toMatchObject({ season: '35회', pointsKingPoints: 42 });
    expect(added.entries).toHaveLength(1);
    const list = await fetchHallOfFame(BASE, null, 'c1', hofHandler.fetchImpl);
    expect(hofHandler.calls[1]!.method).toBe('GET');
    expect(hofHandler.calls[1]!.url).toBe('http://localhost:2567/clans/c1/hall-of-fame');
    expect(hofHandler.calls[1]!.headers?.authorization).toBeUndefined();
    expect(list.entries[0]).toMatchObject({ season: '35회' });
  });
});

describe('clanApi — 7단계 포스트시즌 엔트리·세트/에결 시리즈·베네핏/패널티', () => {
  it('postseason 조회·시작·엔트리·세트 결과·베네핏/패널티 경로와 본문을 정확히 호출한다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      ok: true,
      status: 200,
      body: { postseason: { leagueId: 'L1', started: true, status: 'ACTIVE', series: [] } },
    }));

    const view = await fetchPostseason(BASE, TOKEN, 'L1', fetchImpl);
    expect(calls[0]!.method).toBe('GET');
    expect(calls[0]!.url).toBe('http://localhost:2567/leagues/L1/postseason');
    expect(calls[0]!.headers?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(view).toMatchObject({ leagueId: 'L1', started: true });

    const anonView = await fetchPostseason(BASE, null, 'L1', fetchImpl);
    expect(anonView.leagueId).toBe('L1');
    expect(calls[1]!.headers?.authorization).toBeUndefined();

    await startPostseason(BASE, TOKEN, 'L1', { minGamesForPostseason: 7, allowIneligiblePlayers: true }, fetchImpl);
    expect(calls[2]!.method).toBe('POST');
    expect(calls[2]!.url).toBe('http://localhost:2567/leagues/L1/postseason/start');
    expect(JSON.parse(calls[2]!.body!)).toEqual({ minGamesForPostseason: 7, allowIneligiblePlayers: true });

    await submitPostseasonLineup(
      BASE,
      TOKEN,
      'L1',
      'S1',
      { teamId: 'T1', sets: [{ setNumber: 1, playerIds: ['u1', 'u2'] }], acePlayerIds: ['u1'] },
      fetchImpl,
    );
    expect(calls[3]!.method).toBe('POST');
    expect(calls[3]!.url).toBe('http://localhost:2567/leagues/L1/postseason/S1/lineup');
    expect(JSON.parse(calls[3]!.body!)).toEqual({
      teamId: 'T1',
      sets: [{ setNumber: 1, playerIds: ['u1', 'u2'] }],
      acePlayerIds: ['u1'],
    });

    await recordPostseasonSetResult(
      BASE,
      TOKEN,
      'L1',
      'S1',
      3,
      { scoreA: 100, scoreB: 80, adjustmentA: 100, lateMinutes: 5, lateTeamId: 'T1' },
      fetchImpl,
    );
    expect(calls[4]!.method).toBe('POST');
    expect(calls[4]!.url).toBe('http://localhost:2567/leagues/L1/postseason/S1/sets/3/result');
    expect(JSON.parse(calls[4]!.body!)).toEqual({
      scoreA: 100,
      scoreB: 80,
      adjustmentA: 100,
      lateMinutes: 5,
      lateTeamId: 'T1',
    });

    await applyPostseasonModifiers(
      BASE,
      TOKEN,
      'L1',
      'S1',
      { applied: true, teams: [{ teamId: 'T1', benefitSetNumbers: [2, 4], benefitPoints: 100 }], notes: ['1등조 +100'] },
      fetchImpl,
    );
    expect(calls[5]!.method).toBe('POST');
    expect(calls[5]!.url).toBe('http://localhost:2567/leagues/L1/postseason/S1/modifiers');
    expect(JSON.parse(calls[5]!.body!)).toMatchObject({
      applied: true,
      teams: [{ teamId: 'T1', benefitSetNumbers: [2, 4], benefitPoints: 100 }],
    });
  });

  it('포스트시즌 오류(409 DUPLICATE_SET_PLAYER · 403 FORBIDDEN)는 상태·코드가 보존된 ClanApiError 로 던진다', async () => {
    const duplicate = mockFetch(() => ({
      ok: false,
      status: 409,
      body: { error: 'DUPLICATE_SET_PLAYER', message: '시리즈 내 동일 멤버 중복 출전은 허용되지 않습니다.' },
    }));
    await expect(
      submitPostseasonLineup(BASE, TOKEN, 'L1', 'S1', { teamId: 'T1', sets: [] }, duplicate.fetchImpl),
    ).rejects.toMatchObject({ status: 409, code: 'DUPLICATE_SET_PLAYER' });

    const forbidden = mockFetch(() => ({
      ok: false,
      status: 403,
      body: { error: 'FORBIDDEN', message: '본인 팀 조장만 엔트리를 제출할 수 있습니다.' },
    }));
    await expect(
      recordPostseasonSetResult(BASE, TOKEN, 'L1', 'S1', 1, { scoreA: 100, scoreB: 80 }, forbidden.fetchImpl),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  it('일정 설정·체크인·사다리/핀볼 추첨 경로와 본문을 정확히 호출한다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      ok: true,
      status: 200,
      body: { postseason: { leagueId: 'L1', started: true, status: 'ACTIVE', series: [] } },
    }));

    const scheduled = await setPostseasonSchedule(BASE, TOKEN, 'L1', 'S1', { scheduledAt: '2026-12-28 20:00' }, fetchImpl);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('http://localhost:2567/leagues/L1/postseason/S1/schedule');
    expect(JSON.parse(calls[0]!.body!)).toEqual({ scheduledAt: '2026-12-28 20:00' });
    expect(scheduled.leagueId).toBe('L1');

    await setPostseasonSchedule(BASE, TOKEN, 'L1', 'S1', { scheduledAt: '2026-12-29 19:30', setNumber: 2 }, fetchImpl);
    expect(calls[1]!.url).toBe('http://localhost:2567/leagues/L1/postseason/S1/schedule');
    expect(JSON.parse(calls[1]!.body!)).toEqual({ scheduledAt: '2026-12-29 19:30', setNumber: 2 });

    await checkInPostseasonSet(BASE, TOKEN, 'L1', 'S1', 3, { teamId: 'T1' }, fetchImpl);
    expect(calls[2]!.method).toBe('POST');
    expect(calls[2]!.url).toBe('http://localhost:2567/leagues/L1/postseason/S1/sets/3/checkin');
    expect(JSON.parse(calls[2]!.body!)).toEqual({ teamId: 'T1' });

    await checkInPostseasonSet(BASE, TOKEN, 'L1', 'S1', 3, { teamId: 'T1', checkedInAt: '2026-12-28T11:07:00.000Z' }, fetchImpl);
    expect(JSON.parse(calls[3]!.body!)).toEqual({ teamId: 'T1', checkedInAt: '2026-12-28T11:07:00.000Z' });

    await drawPostseasonBenefit(BASE, TOKEN, 'L1', 'S1', { method: 'ladder', seed: 'trickfour' }, fetchImpl);
    expect(calls[4]!.method).toBe('POST');
    expect(calls[4]!.url).toBe('http://localhost:2567/leagues/L1/postseason/S1/modifiers/draw');
    expect(JSON.parse(calls[4]!.body!)).toEqual({ method: 'ladder', seed: 'trickfour' });

    await drawPostseasonBenefit(BASE, TOKEN, 'L1', 'S1', { method: 'pinball' }, fetchImpl);
    expect(JSON.parse(calls[5]!.body!)).toEqual({ method: 'pinball' });
  });
});
