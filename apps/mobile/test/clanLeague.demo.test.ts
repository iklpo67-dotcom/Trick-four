/**
 * 5단계 — 클랜·드래프트 체험 모드(오프라인) + AppController 데모 흐름 테스트
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));

import { LocalClanDemo, DEMO_CLAN_NAME, DEMO_INVITE_CODE, DEMO_ME_ID } from '../src/state/localClanDemo';

describe('LocalClanDemo — 서버 없이 체험 모드', () => {
  it('샘플 클랜(클랜장 나 + 멤버 7명 = 8명)과 대기 중 가입 신청 1명을 만든다', () => {
    const demo = new LocalClanDemo({ now: () => Date.parse('2026-12-27T09:00:00.000Z') });
    const clan = demo.clanDetail();
    expect(clan.name).toBe(DEMO_CLAN_NAME);
    expect(clan.inviteCode).toBe(DEMO_INVITE_CODE);
    expect(clan.memberCount).toBe(8);
    expect(clan.myRole).toBe('leader');
    expect(clan.members[0]).toMatchObject({ userId: DEMO_ME_ID, role: 'leader', roleLabel: '클랜장' });
    expect(clan.requests).toHaveLength(1);
    expect(clan.requests[0]!.nickname).toBe('현장신입');
    expect(clan.leagues).toEqual([]);
  });

  it('기본 체험 리그: 3팀 · 스네이크 · 인원 상한 없음 · allowMidLeagueJoin 기본 false, 샘플 멤버 8명 자동 참가', () => {
    const demo = new LocalClanDemo({ now: () => Date.parse('2026-12-27T09:00:00.000Z') });
    const league = demo.startDefaultLeague();
    expect(league).toMatchObject({
      status: 'RECRUITING',
      teamCount: 3,
      draftMode: 'snake',
      allowMidLeagueJoin: false,
      startDate: '2026-12-27',
      endDate: '2027-01-10',
      canManage: true,
    });
    expect(league.participants).toHaveLength(8);
    expect(league.captainIds).toEqual([]);
    expect(league.draft.pool).toHaveLength(8);
    expect(demo.clanDetail().leagues).toHaveLength(1);
  });

  it('조장 3명 지정 → 스네이크 드래프트(1-2-3 → 3-2) → 전원 배정 시 ACTIVE + 대진표 3경기', () => {
    const demo = new LocalClanDemo({ now: () => Date.parse('2026-12-27T09:00:00.000Z') });
    let league = demo.startDefaultLeague();
    expect(() => demo.startDraft()).toThrow(/조장/);

    demo.toggleCaptain(DEMO_ME_ID);
    demo.toggleCaptain('demo-m2');
    demo.toggleCaptain('demo-m3');
    // 4명째 조장은 팀 수(3) 초과 → 거부
    expect(() => demo.toggleCaptain('demo-m4')).toThrow(/조장/);
    league = demo.leagueDetail();
    expect(league.captainIds).toEqual([DEMO_ME_ID, 'demo-m2', 'demo-m3']);

    league = demo.startDraft();
    expect(league.status).toBe('DRAFTING');
    expect(league.teams.map((team) => team.name)).toEqual(['길현(나) 팀', '불꽃전기 팀', '배선장인 팀']);
    expect(league.draft.order.map((slot) => slot.teamId)).toEqual([
      league.teams[0]!.id,
      league.teams[1]!.id,
      league.teams[2]!.id,
      league.teams[2]!.id,
      league.teams[1]!.id,
    ]);
    expect(league.draft.pool).toHaveLength(5);
    expect(league.draft.currentPickNumber).toBe(1);

    let guard = 0;
    while (league.status === 'DRAFTING') {
      league = demo.draftPick(league.draft.pool[0]!.userId);
      guard += 1;
      if (guard > 20) throw new Error('draft runaway');
    }
    expect(league.status).toBe('ACTIVE');
    expect(league.draft.isComplete).toBe(true);
    expect(league.draft.pool).toHaveLength(0);
    // 팀당 인원 상한 없음 — 남은 5명이 2:3:3 으로 모두 배정
    expect(league.teams.map((team) => team.memberCount).sort()).toEqual([2, 3, 3]);
    expect(league.teams.reduce((sum, team) => sum + team.memberCount, 0)).toBe(8);
    expect(league.matches).toHaveLength(3);
    expect(league.matches.every((match) => match.status === 'scheduled')).toBe(true);
  });

  it('결과 입력·수정 → 순위표, allowMidLeagueJoin 토글 → 가입 승인된 새 클랜원 팀 추가, 종료 시 우승 팀', () => {
    const demo = new LocalClanDemo({ now: () => Date.parse('2026-12-27T09:00:00.000Z') });
    let league = demo.startDefaultLeague();
    demo.toggleCaptain(DEMO_ME_ID);
    demo.toggleCaptain('demo-m2');
    demo.toggleCaptain('demo-m3');
    league = demo.startDraft();
    while (league.status === 'DRAFTING') league = demo.draftPick(league.draft.pool[0]!.userId);

    const [mA, mB, mC] = league.matches;
    league = demo.recordMatchResult(mA!.id, 100, 80);
    expect(league.status).toBe('ACTIVE');
    let rowA = league.standings.find((row) => row.teamId === mA!.teamAId)!;
    let rowB = league.standings.find((row) => row.teamId === mA!.teamBId)!;
    expect(rowA).toMatchObject({ wins: 1, points: 3, diff: 20 });
    expect(rowB).toMatchObject({ losses: 1, points: 0, diff: -20 });

    // 수정: 뒤집힘
    league = demo.recordMatchResult(mA!.id, 70, 90);
    rowA = league.standings.find((row) => row.teamId === mA!.teamAId)!;
    rowB = league.standings.find((row) => row.teamId === mA!.teamBId)!;
    expect(rowA).toMatchObject({ wins: 0, losses: 1, points: 0, diff: -20 });
    expect(rowB).toMatchObject({ wins: 1, losses: 0, points: 3, diff: 20 });

    // 진행 중 새 클랜원 추가: 기본 비허용
    demo.approveRequest('demo-req-1');
    expect(demo.clanDetail().memberCount).toBe(9);
    const teamA = league.teams[0]!;
    expect(() => demo.addMemberToTeam(teamA.id, 'demo-m9')).toThrow(/허용되지 않았습니다/);

    // 허용으로 켜면 원하는 팀에 추가 (인원 제한 없음)
    league = demo.setAllowMidLeagueJoin(true);
    league = demo.addMemberToTeam(teamA.id, 'demo-m9');
    expect(league.teams[0]!.memberCount).toBe(teamA.memberCount + 1);
    expect(league.teams[0]!.members.map((m) => m.userId)).toContain('demo-m9');
    expect(league.participants.map((p) => p.userId)).toContain('demo-m9');
    // 이미 배정된 클랜원 중복 추가 거부
    expect(() => demo.addMemberToTeam(league.teams[1]!.id, 'demo-m9')).toThrow(/이미/);

    // 다시 끄면 거부
    league = demo.setAllowMidLeagueJoin(false);
    expect(() => demo.addMemberToTeam(teamA.id, 'demo-m2')).toThrow();

    // 나머지 경기 완료 → 자동 종료 · 우승 팀
    league = demo.recordMatchResult(mB!.id, 100, 100);
    expect(league.status).toBe('ACTIVE');
    league = demo.recordMatchResult(mC!.id, 120, 70);
    expect(league.status).toBe('COMPLETED');
    expect(league.championTeamId).not.toBeNull();
    expect(league.championTeamName).not.toBeNull();
    expect(league.standings.filter((row) => row.isChampion)).toHaveLength(1);
    // 종료 후 추가 불가
    expect(() => demo.recordMatchResult(mC!.id, 1, 1)).toThrow(/종료/);
  });

  it('공지 수정 · 가입 신청 거절 · 팀 수 상한 없음(9팀 리그 생성 가능)', () => {
    const demo = new LocalClanDemo({ now: () => Date.parse('2026-12-27T09:00:00.000Z') });
    demo.updateNotice('  이번 주 내전 안내\n수요일 9시  ');
    expect(demo.clanDetail().notice).toBe('이번 주 내전 안내 수요일 9시');
    demo.rejectRequest('demo-req-1');
    expect(demo.clanDetail().requests).toHaveLength(0);
    expect(demo.clanDetail().memberCount).toBe(8);

    const big = demo.createLeague({
      title: '큰 리그',
      startDate: '2026-12-27',
      endDate: '2027-01-10',
      teamCount: 9,
      draftMode: 'linear',
      allowMidLeagueJoin: true,
    });
    expect(big.teamCount).toBe(9);
    expect(big.draftMode).toBe('linear');
    expect(big.allowMidLeagueJoin).toBe(true);
    expect(demo.clanDetail().leagues).toHaveLength(1);
    expect(() => demo.createLeague({ title: 'x', startDate: '2026-12-27', endDate: '2026-12-28', teamCount: 1 })).toThrow();
  });
});

describe('AppController — 체험 모드 상태 전이', () => {
  beforeEach(() => {
    const g = globalThis as { __DEV__?: boolean };
    g.__DEV__ = false;
  });

  it('startClanDemo → openLeague → 조장 지정 → 드래프트 → 결과 → 설정 토글 → 종료', async () => {
    const { AppController } = await import('../src/state/appController');
    const controller = new AppController();
    await controller.init();

    controller.startClanDemo();
    let clan = controller.store.getState().clan;
    expect(clan.mode).toBe('demo');
    expect(clan.status).toBe('ready');
    expect(clan.detail?.memberCount).toBe(8);
    expect(clan.detail?.leagues).toHaveLength(1);
    expect(controller.store.getState().route).toBe('clan');

    const leagueId = clan.detail!.leagues[0]!.id;
    await controller.openLeague(leagueId);
    expect(controller.store.getState().route).toBe('league');
    let league = controller.store.getState().clan.league!;
    expect(league.status).toBe('RECRUITING');
    expect(league.teamCount).toBe(3);

    // 조장 3명 지정 (4번째는 거부 → 오류 공지, 조장 수 유지)
    await controller.setLeagueCaptain(DEMO_ME_ID, true);
    await controller.setLeagueCaptain('demo-m2', true);
    await controller.setLeagueCaptain('demo-m3', true);
    await controller.setLeagueCaptain('demo-m4', true);
    league = controller.store.getState().clan.league!;
    expect(league.captainIds).toEqual([DEMO_ME_ID, 'demo-m2', 'demo-m3']);
    expect(controller.store.getState().notice?.kind).toBe('error');

    await controller.startLeagueDraft();
    league = controller.store.getState().clan.league!;
    expect(league.status).toBe('DRAFTING');
    expect(league.draft.order).toHaveLength(5);
    expect(league.draft.currentPickNumber).toBe(1);
    expect(league.draft.currentCaptainId).toBe(DEMO_ME_ID);

    // 남은 풀 전원 지명 → 자동 ACTIVE
    let guard = 0;
    while (league.status === 'DRAFTING') {
      await controller.draftLeaguePick(league.draft.pool[0]!.userId);
      league = controller.store.getState().clan.league!;
      guard += 1;
      if (guard > 20) throw new Error('draft runaway');
    }
    expect(league.status).toBe('ACTIVE');
    expect(league.matches).toHaveLength(3);
    expect(league.teams.reduce((sum, team) => sum + team.memberCount, 0)).toBe(8);
    // 클랜 상세의 리그 요약도 ACTIVE 로 갱신된다
    expect(controller.store.getState().clan.detail?.leagues[0]).toMatchObject({ status: 'ACTIVE', totalMatches: 3 });

    // 결과 입력
    const match = league.matches[0]!;
    const ok = await controller.recordLeagueMatchResult(match.id, 100, 80);
    expect(ok).toBe(true);
    league = controller.store.getState().clan.league!;
    expect(league.completedMatches).toBe(1);
    expect(league.standings.find((row) => row.teamId === match.teamAId)?.points).toBe(3);

    // 가입 신청 승인 → 새 클랜원
    await controller.decideJoinRequest('demo-req-1', 'approve');
    expect(controller.store.getState().clan.detail?.memberCount).toBe(9);

    // 비허용 상태에서 팀 추가 → 거부 (오류 공지)
    const teamId = league.teams[0]!.id;
    const blocked = await controller.addLeagueTeamMember(teamId, 'demo-m9');
    expect(blocked).toBe(false);
    expect(controller.store.getState().notice?.kind).toBe('error');
    expect(controller.store.getState().notice?.text).toContain('허용되지 않았습니다');

    // 허용으로 켜면 추가 성공
    await controller.setAllowMidLeagueJoin(true);
    league = controller.store.getState().clan.league!;
    expect(league.allowMidLeagueJoin).toBe(true);
    const added = await controller.addLeagueTeamMember(teamId, 'demo-m9');
    expect(added).toBe(true);
    league = controller.store.getState().clan.league!;
    expect(league.teams[0]!.members.map((m) => m.userId)).toContain('demo-m9');

    // 리그 종료
    await controller.completeLeague();
    league = controller.store.getState().clan.league!;
    expect(league.status).toBe('COMPLETED');
    expect(league.championTeamName).not.toBeNull();

    // 체험 다시 시작 / 종료
    controller.resetClanDemo();
    expect(controller.store.getState().clan.league).toBeNull();
    expect(controller.store.getState().clan.detail?.memberCount).toBe(8);
    controller.exitClanDemo();
    expect(controller.store.getState().clan.mode).toBeNull();
    expect(controller.store.getState().clan.detail).toBeNull();
    expect(controller.store.getState().route).toBe('clan');
  });

  it('체험 모드에서 새 리그를 만들면 그 리그가 열리고, 팀 수 2 미만은 거부 공지', async () => {
    const { AppController } = await import('../src/state/appController');
    const controller = new AppController();
    await controller.init();
    controller.startClanDemo();

    const created = await controller.createLeague({
      title: '금요일 리그',
      startDate: '2026-12-27',
      endDate: '2027-01-15',
      teamCount: 4,
      draftMode: 'snake',
      allowMidLeagueJoin: true,
    });
    expect(created).toBe(true);
    const league = controller.store.getState().clan.league!;
    expect(league.title).toBe('금요일 리그');
    expect(league.teamCount).toBe(4);
    expect(league.allowMidLeagueJoin).toBe(true);
    expect(league.participants).toHaveLength(8);
    expect(controller.store.getState().route).toBe('league');

    const bad = await controller.createLeague({
      title: '잘못된 리그',
      startDate: '2026-12-27',
      endDate: '2027-01-15',
      teamCount: 1,
    });
    expect(bad).toBe(false);
    expect(controller.store.getState().notice?.kind).toBe('error');
  });
});
