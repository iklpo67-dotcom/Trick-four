/**
 * 5단계 — 클랜 · 내전 리그 REST API 통합 테스트 (실제 HTTP 서버)
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { LeagueDetail } from '@trickfour/game-engine';
import { JsonFileClanStore } from '../src/clans/store';
import type { ClanDetail, ClanListResponse } from '../src/clans/types';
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
  input: { name: string; tag: string; description?: string; joinPolicy?: 'open' | 'approval' },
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

async function createLeague(
  manager: Guest,
  clanId: string,
  input: Record<string, unknown>,
): Promise<LeagueDetail> {
  const res = await api<{ league: LeagueDetail }>('POST', `/clans/${clanId}/leagues`, manager.token, {
    title: '수요일 내전',
    startDate: '2026-01-01',
    endDate: '2030-12-31',
    teamCount: 2,
    ...input,
  });
  expect(res.status).toBe(201);
  return res.body.league;
}

/** 리그 참가 → 조장 지정 → 드래프트 시작 → 전원 지명 (HTTP) */
async function runDraftToActive(
  manager: Guest,
  leagueId: string,
  captains: Guest[],
): Promise<LeagueDetail> {
  for (const captain of captains) {
    const res = await api<{ league: LeagueDetail }>('POST', `/leagues/${leagueId}/captains`, manager.token, {
      userId: captain.userId,
      isCaptain: true,
    });
    expect(res.status).toBe(200);
  }
  const started = await api<{ league: LeagueDetail }>('POST', `/leagues/${leagueId}/draft/start`, manager.token);
  expect(started.status).toBe(200);
  let current: LeagueDetail = started.body.league;
  let guard = 0;
  while (current.status === 'DRAFTING') {
    const captainId: string | null = current.draft.currentCaptainId;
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
  return current;
}

describe('클랜 API — 생성·가입·역할', () => {
  it('/health 에 clanStore 정보와 / 엔드포인트 안내가 포함된다', async () => {
    await startServer();
    const health = await api<{ clanStore: { kind: string; clans: number; leagues: number } }>('GET', '/health');
    expect(health.status).toBe(200);
    expect(health.body.clanStore).toEqual({ kind: 'memory', clans: 0, leagues: 0 });
    const root = await api<{ endpoints: string[] }>('GET', '/');
    expect(root.body.endpoints).toEqual(expect.arrayContaining(['/clans', 'POST /clans', 'POST /clans/join']));
  });

  it('인증 없이 생성/가입 요청 시 401, 공개 목록은 인증 없이 조회 가능', async () => {
    await startServer();
    const noAuth = await api<{ error: string }>('POST', '/clans', null, { name: '테스트', tag: 'T1' });
    expect(noAuth.status).toBe(401);
    expect(noAuth.body.error).toBe('AUTH_REQUIRED');

    const badToken = await api<{ error: string }>('POST', '/clans', 'tf1.bad.token', { name: '테스트', tag: 'T1' });
    expect(badToken.status).toBe(401);
    expect(badToken.body.error).toBe('INVALID_TOKEN');

    const list = await api<ClanListResponse>('GET', '/clans');
    expect(list.status).toBe(200);
    expect(list.body).toEqual({ clans: [], myClanId: null, myRole: null });
  });

  it('클랜 생성: 이름/태그 정규화·6자리 초대 코드·클랜장 멤버, 중복 이름/태그는 409', async () => {
    await startServer();
    const leader = await guest('클랜장');
    const clan = await createClan(leader, { name: '  전기 실무 클랜 ', tag: 'ef', description: '현장 전기인 모임' });
    expect(clan.name).toBe('전기 실무 클랜');
    expect(clan.tag).toBe('EF');
    expect(clan.inviteCode).toMatch(/^[A-Z0-9]{6}$/);
    expect(clan.myRole).toBe('leader');
    expect(clan.isMember).toBe(true);
    expect(clan.members).toHaveLength(1);
    expect(clan.members[0]).toMatchObject({ userId: leader.userId, role: 'leader', roleLabel: '클랜장', mmr: 1200 });

    const other = await guest('다른사람');
    const dupName = await api<{ error: string }>('POST', '/clans', other.token, { name: '전기 실무 클랜', tag: 'XX' });
    expect(dupName.status).toBe(409);
    expect(dupName.body.error).toBe('CLAN_NAME_TAKEN');
    const dupTag = await api<{ error: string }>('POST', '/clans', other.token, { name: '다른 클랜', tag: 'ef' });
    expect(dupTag.status).toBe(409);
    expect(dupTag.body.error).toBe('CLAN_TAG_TAKEN');

    const invalid = await api<{ error: string }>('POST', '/clans', other.token, { name: 'a', tag: 'B' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toBe('INVALID_CLAN_NAME');

    // 이미 클랜에 있으면 생성 불가
    const already = await api<{ error: string }>('POST', '/clans', leader.token, { name: '두번째 클랜', tag: 'ZZ' });
    expect(already.status).toBe(409);
    expect(already.body.error).toBe('ALREADY_IN_CLAN');
  });

  it('초대 코드 가입 / 공개 가입 / 승인제 신청·승인·거절, 비멤버에게는 초대 코드 비공개', async () => {
    await startServer();
    const leader = await guest('길현');
    const officer = await guest('부장님');
    const openMember = await guest('현장반장');
    const approvalUser = await guest('승인대기');
    const rejectedUser = await guest('거절대상');

    const clan = await createClan(leader, { name: '전기 실무 클랜', tag: 'EF', joinPolicy: 'open' });
    await joinByCode(officer, clan.inviteCode!.toLowerCase());

    // 초대 코드에 해당하는 클랜이 없으면 404
    const badCode = await api<{ error: string }>('POST', '/clans/join', openMember.token, { inviteCode: 'ZZZZZZ' });
    expect(badCode.status).toBe(404);
    expect(badCode.body.error).toBe('CLAN_NOT_FOUND');

    // 공개(open) 클랜: clanId 로 바로 가입
    const openJoin = await api<{ joined: boolean; clan: ClanDetail }>('POST', '/clans/join', openMember.token, {
      clanId: clan.id,
    });
    expect(openJoin.status).toBe(200);
    expect(openJoin.body.joined).toBe(true);
    expect(openJoin.body.clan.memberCount).toBe(3);

    // 비멤버(로그인만 한 사용자)는 초대 코드·멤버 전용 정보(요청 목록)를 못 본다
    const outsider = await guest('구경꾼');
    const outsiderView = await api<{ clan: ClanDetail }>('GET', `/clans/${clan.id}`, outsider.token);
    expect(outsiderView.status).toBe(200);
    expect(outsiderView.body.clan.inviteCode).toBeNull();
    expect(outsiderView.body.clan.isMember).toBe(false);
    expect(outsiderView.body.clan.myRole).toBeNull();
    // 클랜원 상세에는 초대 코드가 보인다
    const memberView = await api<{ clan: ClanDetail }>('GET', `/clans/${clan.id}`, openMember.token);
    expect(memberView.body.clan.inviteCode).toBe(clan.inviteCode);

    // 이미 클랜에 가입한 사용자가 또 가입하려 하면 409
    const twice = await api<{ error: string }>('POST', '/clans/join', openMember.token, { clanId: clan.id });
    expect(twice.status).toBe(409);
    expect(twice.body.error).toBe('ALREADY_IN_CLAN');

    // 승인제 클랜
    const approvalClan = await createClan(approvalUser, { name: '승인제 클랜', tag: 'AP', joinPolicy: 'approval' });
    const request = await api<{ joined: boolean; request: { id: string; status: string }; clan: ClanDetail }>(
      'POST',
      '/clans/join',
      rejectedUser.token,
      { clanId: approvalClan.id, message: '가입하고 싶습니다' },
    );
    expect(request.status).toBe(200);
    expect(request.body.joined).toBe(false);
    expect(request.body.request.status).toBe('pending');
    expect(request.body.clan.isMember).toBe(false);

    // 같은 신청을 반복하면 대기 중인 신청을 그대로 돌려준다
    const again = await api<{ request: { id: string } }>('POST', '/clans/join', rejectedUser.token, {
      clanId: approvalClan.id,
    });
    expect(again.body.request.id).toBe(request.body.request.id);

    // 클랜장 상세에 대기 요청이 보임
    const leaderDetail = await api<{ clan: ClanDetail }>('GET', `/clans/${approvalClan.id}`, approvalUser.token);
    expect(leaderDetail.body.clan.requests).toHaveLength(1);
    expect(leaderDetail.body.clan.requests[0]).toMatchObject({ id: request.body.request.id, nickname: '거절대상' });

    // 일반 멤버는 승인/거절 불가 (일단 승인 후 테스트) — 승인
    const approve = await api<{ clan: ClanDetail }>(
      'POST',
      `/clans/${approvalClan.id}/requests/${request.body.request.id}`,
      approvalUser.token,
      { action: 'approve' },
    );
    expect(approve.status).toBe(200);
    expect(approve.body.clan.memberCount).toBe(2);
    expect(approve.body.clan.requests).toHaveLength(0);

    // 이미 처리된 신청은 409
    const decidedAgain = await api<{ error: string }>(
      'POST',
      `/clans/${approvalClan.id}/requests/${request.body.request.id}`,
      approvalUser.token,
      { action: 'reject' },
    );
    expect(decidedAgain.status).toBe(409);
    expect(decidedAgain.body.error).toBe('REQUEST_ALREADY_DECIDED');

    // 거절 흐름
    const rejectUser = await guest('거절될사람');
    const request2 = await api<{ request: { id: string } }>('POST', '/clans/join', rejectUser.token, {
      clanId: approvalClan.id,
    });
    const reject = await api<{ clan: ClanDetail }>(
      'POST',
      `/clans/${approvalClan.id}/requests/${request2.body.request.id}`,
      approvalUser.token,
      { action: 'reject' },
    );
    expect(reject.status).toBe(200);
    expect(reject.body.clan.memberCount).toBe(2);
    const rejectJoinAgain = await api<{ joined: boolean; request: { status: string } }>(
      'POST',
      '/clans/join',
      rejectUser.token,
      { clanId: approvalClan.id },
    );
    expect(rejectJoinAgain.body.joined).toBe(false);
    expect(rejectJoinAgain.body.request.status).toBe('pending');

    // 잘못된 action
    const badAction = await api<{ error: string }>(
      'POST',
      `/clans/${approvalClan.id}/requests/${rejectJoinAgain.body.request.status === 'pending' ? request2.body.request.id : ''}`,
      approvalUser.token,
      { action: 'maybe' },
    );
    expect(badAction.status).toBe(400);
  });

  it('역할 변경·추방·클랜장 위임·공지·탈퇴 권한이 정확하다', async () => {
    await startServer();
    const leader = await guest('길현');
    const officer = await guest('부장님');
    const member = await guest('반장');
    const newcomer = await guest('신입');

    const clan = await createClan(leader, { name: '전기 실무 클랜', tag: 'EF' });
    await joinByCode(officer, clan.inviteCode!);
    await joinByCode(member, clan.inviteCode!);
    await joinByCode(newcomer, clan.inviteCode!);

    // 일반 멤버는 공지 수정·역할 변경 불가
    const memberNotice = await api<{ error: string }>('PATCH', `/clans/${clan.id}/notice`, member.token, {
      notice: '몰래 공지',
    });
    expect(memberNotice.status).toBe(403);
    expect(memberNotice.body.error).toBe('NOT_CLAN_MANAGER');
    const memberPromote = await api<{ error: string }>(
      'PATCH',
      `/clans/${clan.id}/members/${newcomer.userId}`,
      member.token,
      { role: 'officer' },
    );
    expect(memberPromote.status).toBe(403);
    expect(memberPromote.body.error).toBe('NOT_CLAN_MANAGER');

    // 클랜장: 공지 수정(줄바꿈 → 공백, 1줄), 부클랜장 임명
    const notice = await api<{ clan: ClanDetail }>('PATCH', `/clans/${clan.id}/notice`, leader.token, {
      notice: '  이번 주 내전은\n수요일 9시! ',
    });
    expect(notice.status).toBe(200);
    expect(notice.body.clan.notice).toBe('이번 주 내전은 수요일 9시!');

    const promote = await api<{ clan: ClanDetail }>(
      'PATCH',
      `/clans/${clan.id}/members/${officer.userId}`,
      leader.token,
      { role: 'officer' },
    );
    expect(promote.status).toBe(200);
    expect(promote.body.clan.members.find((m) => m.userId === officer.userId)?.role).toBe('officer');

    // 부클랜장은 공지 수정·일반 멤버 추방 가능, 역할 변경/부클랜장 추방은 불가
    const officerNotice = await api<{ clan: ClanDetail }>('PATCH', `/clans/${clan.id}/notice`, officer.token, {
      notice: '부클랜장 공지',
    });
    expect(officerNotice.status).toBe(200);
    const officerPromote = await api<{ error: string }>(
      'PATCH',
      `/clans/${clan.id}/members/${newcomer.userId}`,
      officer.token,
      { role: 'officer' },
    );
    expect(officerPromote.status).toBe(403);
    expect(officerPromote.body.error).toBe('LEADER_ONLY');

    const kickByOfficer = await api<{ clan: ClanDetail }>(
      'PATCH',
      `/clans/${clan.id}/members/${member.userId}`,
      officer.token,
      { kick: true },
    );
    expect(kickByOfficer.status).toBe(200);
    expect(kickByOfficer.body.clan.memberCount).toBe(3);
    expect(kickByOfficer.body.clan.members.some((m) => m.userId === member.userId)).toBe(false);

    // 부클랜장은 클랜장 추방 불가
    const kickLeader = await api<{ error: string }>(
      'PATCH',
      `/clans/${clan.id}/members/${leader.userId}`,
      officer.token,
      { kick: true },
    );
    expect(kickLeader.status).toBe(403);
    expect(kickLeader.body.error).toBe('CANNOT_KICK_LEADER');

    // 클랜장 위임: leader → officer, 기존 클랜장은 member 로
    const transfer = await api<{ clan: ClanDetail }>(
      'PATCH',
      `/clans/${clan.id}/members/${officer.userId}`,
      leader.token,
      { role: 'leader' },
    );
    expect(transfer.status).toBe(200);
    expect(transfer.body.clan.leaderId).toBe(officer.userId);
    expect(transfer.body.clan.members.find((m) => m.userId === officer.userId)?.role).toBe('leader');
    expect(transfer.body.clan.members.find((m) => m.userId === leader.userId)?.role).toBe('member');
    expect(transfer.body.clan.myRole).toBe('member');

    // 이제 일반 멤버가 된 옛 클랜장은 추방 가능, 클랜장은 탈퇴 불가
    const leaderLeave = await api<{ error: string }>('POST', `/clans/${clan.id}/leave`, officer.token);
    expect(leaderLeave.status).toBe(409);
    expect(leaderLeave.body.error).toBe('LEADER_CANNOT_LEAVE');

    const kickOldLeader = await api<{ clan: ClanDetail }>(
      'PATCH',
      `/clans/${clan.id}/members/${leader.userId}`,
      officer.token,
      { kick: true },
    );
    expect(kickOldLeader.status).toBe(200);

    // 일반 멤버 탈퇴
    const leave = await api<{ left: boolean; dissolved: boolean }>('POST', `/clans/${clan.id}/leave`, newcomer.token);
    expect(leave.status).toBe(200);
    expect(leave.body).toEqual({ left: true, dissolved: false });

    // 마지막 클랜원(클랜장)이 탈퇴하면 클랜 해산
    const dissolve = await api<{ left: boolean; dissolved: boolean }>('POST', `/clans/${clan.id}/leave`, officer.token);
    expect(dissolve.status).toBe(200);
    expect(dissolve.body).toEqual({ left: true, dissolved: true });
    const afterDissolve = await api<{ error: string }>('GET', `/clans/${clan.id}`);
    expect(afterDissolve.status).toBe(404);
  });

  it('공개 클랜 목록 검색과 내 클랜 표시', async () => {
    await startServer();
    const a = await guest('전기기사');
    const b = await guest('목수');
    const clanA = await createClan(a, { name: '전기 실무 클랜', tag: 'ELEC', description: '전기 현장' });
    const clanB = await createClan(b, { name: '목공 클랜', tag: 'WOOD', description: '가구 제작' });

    const search = await api<ClanListResponse>('GET', '/clans?q=전기', a.token);
    expect(search.status).toBe(200);
    expect(search.body.clans.map((c) => c.id)).toEqual([clanA.id]);
    expect(search.body.clans[0]).toMatchObject({ memberCount: 1, leagueCount: 0, leaderNickname: '전기기사' });
    expect(search.body.myClanId).toBe(clanA.id);
    expect(search.body.myRole).toBe('leader');

    const all = await api<ClanListResponse>('GET', '/clans');
    expect(all.body.clans.map((c) => c.id).sort()).toEqual([clanA.id, clanB.id].sort());
    expect(all.body.myClanId).toBeNull();
  });
});

describe('내전 리그 API — 생성·참가·조장·드래프트·결과·순위표', () => {
  async function setupClan(size: number): Promise<{ leader: Guest; officer: Guest; members: Guest[]; clan: ClanDetail }> {
    const leader = await guest('클랜장');
    const clan = await createClan(leader, { name: '리그 클랜', tag: 'LG' });
    const officer = await guest('부클랜장');
    await joinByCode(officer, clan.inviteCode!);
    const promoted = await api<{ clan: ClanDetail }>(
      'PATCH',
      `/clans/${clan.id}/members/${officer.userId}`,
      leader.token,
      { role: 'officer' },
    );
    expect(promoted.status).toBe(200);
    expect(promoted.body.clan.members.find((m) => m.userId === officer.userId)?.role).toBe('officer');
    const members: Guest[] = [];
    for (let i = 0; i < size - 2; i += 1) {
      const m = await guest(`멤버${i + 1}`);
      await joinByCode(m, clan.inviteCode!);
      members.push(m);
    }
    return { leader, officer, members, clan };
  }

  it('리그 생성 권한·검증: 관리자만 가능, 팀 수는 2 이상 자유(상한 없음), allowMidLeagueJoin 기본 false', async () => {
    await startServer();
    const { leader, members, clan } = await setupClan(4);
    const outsider = await guest('외부인');

    const memberTry = await api<{ error: string }>('POST', `/clans/${clan.id}/leagues`, members[0]!.token, {
      title: '내전',
      startDate: '2026-01-01',
      endDate: '2030-12-31',
      teamCount: 2,
    });
    expect(memberTry.status).toBe(403);
    expect(memberTry.body.error).toBe('NOT_CLAN_MANAGER');

    const outsiderTry = await api<{ error: string }>('POST', `/clans/${clan.id}/leagues`, outsider.token, {
      title: '내전',
      startDate: '2026-01-01',
      endDate: '2030-12-31',
      teamCount: 2,
    });
    expect(outsiderTry.status).toBe(403);

    const invalidTeams = await api<{ error: string }>('POST', `/clans/${clan.id}/leagues`, leader.token, {
      title: '내전',
      startDate: '2026-01-01',
      endDate: '2030-12-31',
      teamCount: 1,
    });
    expect(invalidTeams.status).toBe(400);
    expect(invalidTeams.body.error).toBe('INVALID_INPUT');

    const invalidPeriod = await api<{ error: string }>('POST', `/clans/${clan.id}/leagues`, leader.token, {
      title: '내전',
      startDate: '2030-12-31',
      endDate: '2026-01-01',
      teamCount: 2,
    });
    expect(invalidPeriod.status).toBe(400);

    const league = await createLeague(leader, clan.id, {
      title: '  금요일 내전 리그 ',
      startDate: '2026-01-02',
      endDate: '2026-06-30',
      teamCount: 3,
      draftMode: 'snake',
    });
    expect(league).toMatchObject({
      title: '금요일 내전 리그',
      status: 'RECRUITING',
      teamCount: 3,
      draftMode: 'snake',
      allowMidLeagueJoin: false,
      canManage: true,
      myRole: 'leader',
      startDate: '2026-01-02',
      endDate: '2026-06-30',
    });

    // 팀 수 8 초과도 상한 없이 허용
    const manyTeams = await createLeague(leader, clan.id, { title: '큰 리그', teamCount: 12 });
    expect(manyTeams.teamCount).toBe(12);
    expect(manyTeams.status).toBe('RECRUITING');

    // 클랜 상세의 리그 목록에 반영
    const detail = await api<{ clan: ClanDetail }>('GET', `/clans/${clan.id}`, leader.token);
    expect(detail.body.clan.leagues).toHaveLength(2);
    expect(detail.body.clan.leagues.map((l) => l.id)).toEqual(expect.arrayContaining([league.id, manyTeams.id]));
  });

  it('참가·조장·드래프트·자동 ACTIVE 대진표: 비차례 조장/일반 멤버 픽 차단, 관리자 대리 지명 허용', async () => {
    await startServer();
    const { leader, officer, members, clan } = await setupClan(8);
    const all = [leader, officer, ...members];
    const outsider = await guest('외부인');
    const league = await createLeague(leader, clan.id, { title: '수요일 내전', teamCount: 3 });

    // 외부인은 참가 불가
    const outsiderJoin = await api<{ error: string }>('POST', `/leagues/${league.id}/join`, outsider.token);
    expect(outsiderJoin.status).toBe(403);
    expect(outsiderJoin.body.error).toBe('NOT_CLAN_MEMBER');

    // 클랜원 전원 참가 신청
    for (const user of all) {
      const res = await api<{ league: LeagueDetail }>('POST', `/leagues/${league.id}/join`, user.token);
      expect(res.status).toBe(200);
    }
    const joined = await api<{ league: LeagueDetail }>('GET', `/leagues/${league.id}`, members[0]!.token);
    expect(joined.body.league.participants).toHaveLength(8);
    expect(joined.body.league.myRole).toBe('member');
    expect(joined.body.league.canManage).toBe(false);

    // 일반 멤버는 조장 지정 불가
    const memberCaptain = await api<{ error: string }>('POST', `/leagues/${league.id}/captains`, members[0]!.token, {
      userId: members[0]!.userId,
      isCaptain: true,
    });
    expect(memberCaptain.status).toBe(403);
    expect(memberCaptain.body.error).toBe('NOT_CLAN_MANAGER');

    // 관리자가 조장 3명 지정 (클랜장 + 일반 멤버 2명 — 부클랜장은 조장이 아니라 대리 지명 권한만), 4번째는 CAPTAIN_LIMIT
    const captains = [all[0]!, all[2]!, all[3]!];
    for (const captain of captains) {
      const res = await api<{ league: LeagueDetail }>('POST', `/leagues/${league.id}/captains`, leader.token, {
        userId: captain.userId,
        isCaptain: true,
      });
      expect(res.status).toBe(200);
      expect(res.body.league.captainIds).toHaveLength(captains.indexOf(captain) + 1);
    }
    const overLimit = await api<{ error: string }>('POST', `/leagues/${league.id}/captains`, leader.token, {
      userId: all[4]!.userId,
      isCaptain: true,
    });
    expect(overLimit.status).toBe(409);
    expect(overLimit.body.error).toBe('CAPTAIN_LIMIT');

    // 드래프트 시작
    const started = await api<{ league: LeagueDetail }>('POST', `/leagues/${league.id}/draft/start`, officer.token);
    expect(started.status).toBe(200);
    let state = started.body.league;
    expect(state.status).toBe('DRAFTING');
    expect(state.teams.map((t) => t.name)).toEqual([`${all[0]!.nickname} 팀`, `${all[2]!.nickname} 팀`, `${all[3]!.nickname} 팀`]);
    // 남은 풀 5명 · 3팀 스네이크: 1-2-3 → 3-2
    expect(state.draft.pool).toHaveLength(5);
    expect(state.draft.order.map((slot) => slot.teamId)).toEqual([
      state.teams[0]!.id,
      state.teams[1]!.id,
      state.teams[2]!.id,
      state.teams[2]!.id,
      state.teams[1]!.id,
    ]);
    expect(state.draft.currentCaptainId).toBe(all[0]!.userId);

    const poolFirst = state.draft.pool[0]!;
    // 비차례 조장(2번 팀 조장, 관리자 아님) 지명 시도 → 403 NOT_YOUR_PICK
    const wrongCaptain = await api<{ error: string }>('POST', `/leagues/${league.id}/draft/pick`, all[2]!.token, {
      userId: poolFirst.userId,
    });
    expect(wrongCaptain.status).toBe(403);
    expect(wrongCaptain.body.error).toBe('NOT_YOUR_PICK');

    // 일반 멤버(조장도 관리자도 아님) 지명 시도 → 403
    const plainMember = all[4]!;
    const memberPick = await api<{ error: string }>('POST', `/leagues/${league.id}/draft/pick`, plainMember.token, {
      userId: poolFirst.userId,
    });
    expect(memberPick.status).toBe(403);
    expect(memberPick.body.error).toBe('NOT_YOUR_PICK');

    // 풀에 없는 조장 지명 → 409 NOT_IN_POOL
    const notInPool = await api<{ error: string }>('POST', `/leagues/${league.id}/draft/pick`, all[0]!.token, {
      userId: all[2]!.userId,
    });
    expect(notInPool.status).toBe(409);
    expect(notInPool.body.error).toBe('NOT_IN_POOL');

    // 1번 픽: 차례 조장이 직접 지명
    const pick1 = await api<{ league: LeagueDetail }>('POST', `/leagues/${league.id}/draft/pick`, all[0]!.token, {
      userId: poolFirst.userId,
    });
    expect(pick1.status).toBe(200);
    state = pick1.body.league;
    expect(state.draft.order[0]).toMatchObject({ picked: true, userId: poolFirst.userId, proxy: false });

    // 2번 픽: 관리자(officer)가 대리 지명 (allowProxy) — 차례 조장은 all[2]
    const poolSecond = state.draft.pool[0]!;
    const proxyPick = await api<{ league: LeagueDetail }>('POST', `/leagues/${league.id}/draft/pick`, officer.token, {
      userId: poolSecond.userId,
    });
    expect(proxyPick.status).toBe(200);
    state = proxyPick.body.league;
    expect(state.draft.order[1]).toMatchObject({ picked: true, userId: poolSecond.userId, proxy: true });

    // 남은 픽은 각 차례 조장이 채운다 → 전원 배정 시 자동 ACTIVE + 라운드 로빈 대진표 3경기
    let guard = 0;
    while (state.status === 'DRAFTING') {
      const captain = all.find((u) => u.userId === state.draft.currentCaptainId)!;
      const res = await api<{ league: LeagueDetail }>('POST', `/leagues/${league.id}/draft/pick`, captain.token, {
        userId: state.draft.pool[0]!.userId,
      });
      expect(res.status).toBe(200);
      state = res.body.league;
      guard += 1;
      if (guard > 20) throw new Error('draft runaway');
    }
    expect(state.status).toBe('ACTIVE');
    expect(state.draft.isComplete).toBe(true);
    expect(state.draft.pool).toHaveLength(0);
    expect(state.activatedAt).not.toBeNull();
    // 팀 인원 합 = 전체 8명 (2:3:3 등 인원이 달라도 전원 배정)
    expect(state.teams.map((t) => t.memberCount).reduce((a, b) => a + b, 0)).toBe(8);
    expect(state.teams.map((t) => t.memberCount).sort()).toEqual([2, 3, 3]);
    expect(state.matches).toHaveLength(3);
    expect(state.matches.every((m) => m.status === 'scheduled')).toBe(true);
    expect(state.standings).toHaveLength(3);

    // 드래프트 종료 후 추가 지명은 409
    const after = await api<{ error: string }>('POST', `/leagues/${league.id}/draft/pick`, all[0]!.token, {
      userId: poolFirst.userId,
    });
    expect(after.status).toBe(409);
    expect(after.body.error).toBe('INVALID_STATUS');

    // 리그 상세 조회: 비로그인도 볼 수 있지만 권한 정보는 비어 있다
    const anon = await api<{ league: LeagueDetail }>('GET', `/leagues/${league.id}`);
    expect(anon.status).toBe(200);
    expect(anon.body.league.myRole).toBeNull();
    expect(anon.body.league.canManage).toBe(false);
    expect(anon.body.league.myTeamId).toBeNull();
  });

  it('경기 결과 입력·수정 → 순위표 갱신, 전 경기 완료 시 종료·우승 팀, 일반 멤버는 결과 입력 불가', async () => {
    await startServer();
    const { leader, officer, members, clan } = await setupClan(6);
    const all = [leader, officer, ...members];
    const league = await createLeague(leader, clan.id, { title: '결과 테스트', teamCount: 3 });
    for (const user of all) {
      await api('POST', `/leagues/${league.id}/join`, user.token);
    }
    let state = await runDraftToActive(leader, league.id, [all[0]!, all[1]!, all[2]!]);
    expect(state.status).toBe('ACTIVE');
    expect(state.matches).toHaveLength(3);

    const [mA, mB, mC] = state.matches;
    // 일반 멤버는 결과 입력 불가
    const memberResult = await api<{ error: string }>(
      'POST',
      `/leagues/${league.id}/matches/${mA!.id}/result`,
      members[0]!.token,
      { scoreA: 100, scoreB: 50 },
    );
    expect(memberResult.status).toBe(403);
    expect(memberResult.body.error).toBe('NOT_CLAN_MANAGER');

    // 잘못된 점수 → 400
    const badScore = await api<{ error: string }>(
      'POST',
      `/leagues/${league.id}/matches/${mA!.id}/result`,
      leader.token,
      { scoreA: -5, scoreB: 50 },
    );
    expect(badScore.status).toBe(400);
    expect(badScore.body.error).toBe('INVALID_INPUT');

    // 1경기: A팀 100 : 80 B팀 → A 승
    const r1 = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${league.id}/matches/${mA!.id}/result`,
      officer.token,
      { scoreA: 100, scoreB: 80 },
    );
    expect(r1.status).toBe(200);
    state = r1.body.league;
    expect(state.status).toBe('ACTIVE');
    let rowA = state.standings.find((row) => row.teamId === mA!.teamAId)!;
    let rowB = state.standings.find((row) => row.teamId === mA!.teamBId)!;
    expect(rowA).toMatchObject({ wins: 1, losses: 0, points: 3, scoreFor: 100, scoreAgainst: 80, diff: 20, rank: 1 });
    expect(rowB).toMatchObject({ wins: 0, losses: 1, points: 0, diff: -20 });

    // 결과 수정: A팀 60 : 90 B팀 → B 승으로 뒤집힘 (ACTIVE 유지)
    const r1Edit = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${league.id}/matches/${mA!.id}/result`,
      leader.token,
      { scoreA: 60, scoreB: 90 },
    );
    expect(r1Edit.status).toBe(200);
    state = r1Edit.body.league;
    rowA = state.standings.find((row) => row.teamId === mA!.teamAId)!;
    rowB = state.standings.find((row) => row.teamId === mA!.teamBId)!;
    expect(rowA).toMatchObject({ wins: 0, losses: 1, points: 0, scoreFor: 60, scoreAgainst: 90, diff: -30 });
    expect(rowB).toMatchObject({ wins: 1, losses: 0, points: 3, scoreFor: 90, scoreAgainst: 60, diff: 30 });

    // 나머지 두 경기: mB 는 무승부, mC 는 A팀 승리 → 전 경기 완료 → 자동 종료
    const r2 = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${league.id}/matches/${mB!.id}/result`,
      leader.token,
      { scoreA: 100, scoreB: 100 },
    );
    expect(r2.body.league.status).toBe('ACTIVE');
    const r3 = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${league.id}/matches/${mC!.id}/result`,
      leader.token,
      { scoreA: 120, scoreB: 70 },
    );
    expect(r3.status).toBe(200);
    state = r3.body.league;
    expect(state.status).toBe('COMPLETED');
    expect(state.completedAt).not.toBeNull();
    expect(state.championTeamId).not.toBeNull();
    expect(state.championTeamName).toBe(state.teams.find((t) => t.id === state.championTeamId)!.name);
    expect(state.standings[0]!.isChampion).toBe(true);
    expect(state.standings.filter((row) => row.isChampion)).toHaveLength(1);
    // 순위표 정렬 검증: 승점 desc → 득실차 desc
    for (let i = 1; i < state.standings.length; i += 1) {
      const prev = state.standings[i - 1]!;
      const cur = state.standings[i]!;
      expect(prev.points > cur.points || (prev.points === cur.points && prev.diff >= cur.diff)).toBe(true);
    }

    // 종료 후 결과 수정 → 409 MATCH_LOCKED
    const locked = await api<{ error: string }>(
      'POST',
      `/leagues/${league.id}/matches/${mA!.id}/result`,
      leader.token,
      { scoreA: 10, scoreB: 5 },
    );
    expect(locked.status).toBe(409);
    expect(locked.body.error).toBe('MATCH_LOCKED');
  });

  it('조기 종료: 관리자만 가능, 완료된 경기가 없으면 우승 팀 없음', async () => {
    await startServer();
    const { leader, officer, members, clan } = await setupClan(4);
    const all = [leader, officer, ...members];
    const league = await createLeague(leader, clan.id, { title: '조기 종료', teamCount: 2 });
    for (const user of all) await api('POST', `/leagues/${league.id}/join`, user.token);
    const active = await runDraftToActive(leader, league.id, [all[0]!, all[1]!]);
    expect(active.status).toBe('ACTIVE');

    const memberTry = await api<{ error: string }>('POST', `/leagues/${league.id}/complete`, members[0]!.token);
    expect(memberTry.status).toBe(403);

    const done = await api<{ league: LeagueDetail }>('POST', `/leagues/${league.id}/complete`, leader.token);
    expect(done.status).toBe(200);
    expect(done.body.league.status).toBe('COMPLETED');
    expect(done.body.league.championTeamId).toBeNull();
    expect(done.body.league.standings.every((row) => !row.isChampion)).toBe(true);

    const again = await api<{ error: string }>('POST', `/leagues/${league.id}/complete`, leader.token);
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('INVALID_STATUS');
  });

  it('진행 중 새 클랜원 추가: allowMidLeagueJoin=false 기본 → 409, PATCH settings 로 켜면 인원 제한 없이 원하는 팀에 배정', async () => {
    await startServer();
    const { leader, officer, members, clan } = await setupClan(5);
    const all = [leader, officer, ...members];
    // 기본값(false)으로 리그 생성
    const closed = await createLeague(leader, clan.id, { title: '닫힌 리그', teamCount: 2 });
    expect(closed.allowMidLeagueJoin).toBe(false);
    for (const user of all) await api('POST', `/leagues/${closed.id}/join`, user.token);
    let state = await runDraftToActive(leader, closed.id, [all[0]!, all[1]!]);
    expect(state.status).toBe('ACTIVE');

    // 리그 시작 후 클랜에 새로 들어온 클랜원 2명
    const late1 = await guest('늦참1');
    const late2 = await guest('늦참2');
    await joinByCode(late1, clan.inviteCode!);
    await joinByCode(late2, clan.inviteCode!);

    const teamA = state.teams[0]!;
    const teamB = state.teams[1]!;

    // 일반 멤버는 설정 변경·팀 추가 불가
    const memberAdd = await api<{ error: string }>(
      'POST',
      `/leagues/${closed.id}/teams/${teamA.id}/members`,
      members[0]!.token,
      { userId: late1.userId },
    );
    expect(memberAdd.status).toBe(403);
    expect(memberAdd.body.error).toBe('NOT_CLAN_MANAGER');
    const memberSettings = await api<{ error: string }>('PATCH', `/leagues/${closed.id}/settings`, members[0]!.token, {
      allowMidLeagueJoin: true,
    });
    expect(memberSettings.status).toBe(403);

    // 기본(false) 상태에서는 409 MID_LEAGUE_JOIN_DISABLED
    const blocked = await api<{ error: string; message: string }>(
      'POST',
      `/leagues/${closed.id}/teams/${teamA.id}/members`,
      leader.token,
      { userId: late1.userId },
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toBe('MID_LEAGUE_JOIN_DISABLED');
    expect(blocked.body.message).toContain('허용되지 않았습니다');

    // 설정에서 허용으로 켜기
    const enabled = await api<{ league: LeagueDetail }>('PATCH', `/leagues/${closed.id}/settings`, officer.token, {
      allowMidLeagueJoin: true,
    });
    expect(enabled.status).toBe(200);
    expect(enabled.body.league.allowMidLeagueJoin).toBe(true);

    // 이제 원하는 팀에 인원 제한 없이 추가 가능
    const add1 = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${closed.id}/teams/${teamA.id}/members`,
      leader.token,
      { userId: late1.userId },
    );
    expect(add1.status).toBe(200);
    state = add1.body.league;
    expect(state.teams[0]!.memberCount).toBe(teamA.memberCount + 1);
    expect(state.teams[0]!.members.map((m) => m.userId)).toContain(late1.userId);
    expect(state.participants.map((p) => p.userId)).toContain(late1.userId);

    // 다른 팀에도 추가, 이미 배정된 클랜원은 중복 배정 불가(409)
    const add2 = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${closed.id}/teams/${teamB.id}/members`,
      leader.token,
      { userId: late2.userId },
    );
    expect(add2.status).toBe(200);
    const dup = await api<{ error: string }>(
      'POST',
      `/leagues/${closed.id}/teams/${teamB.id}/members`,
      leader.token,
      { userId: late1.userId },
    );
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe('ALREADY_ASSIGNED');

    // 클랜원이 아닌 사용자 → 404, 없는 팀 → 404
    const outsider = await guest('외부인');
    const notMember = await api<{ error: string }>(
      'POST',
      `/leagues/${closed.id}/teams/${teamB.id}/members`,
      leader.token,
      { userId: outsider.userId },
    );
    expect(notMember.status).toBe(404);
    expect(notMember.body.error).toBe('CLAN_MEMBER_NOT_FOUND');
    const noTeam = await api<{ error: string }>(
      'POST',
      `/leagues/${closed.id}/teams/no-such-team/members`,
      leader.token,
      { userId: late2.userId },
    );
    expect(noTeam.status).toBe(404);
    expect(noTeam.body.error).toBe('TEAM_NOT_FOUND');

    // 허용을 다시 끄면 추가 거부 + 대진표는 그대로 유지
    const disabled = await api<{ league: LeagueDetail }>('PATCH', `/leagues/${closed.id}/settings`, leader.token, {
      allowMidLeagueJoin: false,
    });
    expect(disabled.body.league.allowMidLeagueJoin).toBe(false);
    const late3 = await guest('늦참3');
    await joinByCode(late3, clan.inviteCode!);
    const blockedAgain = await api<{ error: string }>(
      'POST',
      `/leagues/${closed.id}/teams/${teamA.id}/members`,
      leader.token,
      { userId: late3.userId },
    );
    expect(blockedAgain.status).toBe(409);
    expect(blockedAgain.body.error).toBe('MID_LEAGUE_JOIN_DISABLED');
    expect(disabled.body.league.matches).toHaveLength(state.matches.length);

    // 모집 중(ACTIVE 아님)에는 팀 추가 불가
    const recruiting = await createLeague(leader, clan.id, { title: '모집 중 리그', teamCount: 2 });
    const beforeActive = await api<{ error: string }>(
      'POST',
      `/leagues/${recruiting.id}/teams/${teamA.id}/members`,
      leader.token,
      { userId: late1.userId },
    );
    expect(beforeActive.status).toBe(409);
    expect(beforeActive.body.error).toBe('INVALID_STATUS');
  });

  it('allowMidLeagueJoin=true 로 생성한 리그는 처음부터 진행 중 새 클랜원 추가가 가능하다', async () => {
    await startServer();
    const { leader, officer, members, clan } = await setupClan(4);
    const all = [leader, officer, ...members];
    const open = await createLeague(leader, clan.id, {
      title: '열린 리그',
      teamCount: 2,
      allowMidLeagueJoin: true,
    });
    expect(open.allowMidLeagueJoin).toBe(true);
    for (const user of all) await api('POST', `/leagues/${open.id}/join`, user.token);
    const state = await runDraftToActive(leader, open.id, [all[0]!, all[1]!]);
    expect(state.status).toBe('ACTIVE');

    const late = await guest('중간합류');
    await joinByCode(late, clan.inviteCode!);
    const added = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${open.id}/teams/${state.teams[1]!.id}/members`,
      leader.token,
      { userId: late.userId },
    );
    expect(added.status).toBe(200);
    expect(added.body.league.teams[1]!.members.map((m) => m.userId)).toContain(late.userId);
  });
});

describe('ClanStore JSON 파일 영속화', () => {
  it('JSON 파일 저장소로 서버를 재시작해도 클랜·리그가 유지된다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trickfour-clan-'));
    tempDirs.push(dir);
    const filePath = join(dir, 'clans.json');

    const first = await startServer({ clanStore: new JsonFileClanStore(filePath) });
    expect(first.clanStore.kind).toBe('json');
    const leader = await guest('저장테스트');
    const clan = await createClan(leader, { name: '저장 클랜', tag: 'SV' });
    const joined = await api<{ joined: boolean }>('POST', '/clans/join', leader.token, { clanId: clan.id });
    expect(joined.status).toBe(409); // 이미 클랜원
    const league = await createLeague(leader, clan.id, { title: '저장 리그', teamCount: 2 });
    await api('POST', `/leagues/${league.id}/join`, leader.token);

    const health = await api<{ clanStore: { kind: string; clans: number; leagues: number } }>('GET', '/health');
    expect(health.body.clanStore).toEqual({ kind: 'json', clans: 1, leagues: 1 });
    await first.close();
    server = null;

    // 새 서버 인스턴스를 같은 파일로 기동
    await startServer({ clanStore: new JsonFileClanStore(filePath) });
    const list = await api<ClanListResponse>('GET', '/clans', leader.token);
    expect(list.body.clans).toHaveLength(1);
    expect(list.body.clans[0]).toMatchObject({ id: clan.id, name: '저장 클랜', tag: 'SV', memberCount: 1 });
    expect(list.body.myClanId).toBe(clan.id);
    const detail = await api<{ clan: ClanDetail }>('GET', `/clans/${clan.id}`, leader.token);
    expect(detail.body.clan.inviteCode).toBe(clan.inviteCode);
    expect(detail.body.clan.leagues).toHaveLength(1);
    const leagueDetail = await api<{ league: LeagueDetail }>('GET', `/leagues/${league.id}`, leader.token);
    expect(leagueDetail.status).toBe(200);
    expect(leagueDetail.body.league.title).toBe('저장 리그');
    expect(leagueDetail.body.league.participants).toHaveLength(1);
  });
});
