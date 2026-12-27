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

describe('6단계 체험 모드 — 자동 2:2 매칭·규정·판정·명예의 전당', () => {
  function setupActive() {
    const ctx = { nowMs: Date.parse('2026-12-27T09:00:00.000Z') };
    const demo = new LocalClanDemo({ now: () => ctx.nowMs });
    let league = demo.startDefaultLeague();
    demo.toggleCaptain(DEMO_ME_ID);
    demo.toggleCaptain('demo-m2');
    demo.toggleCaptain('demo-m3');
    league = demo.startDraft();
    while (league.status === 'DRAFTING') league = demo.draftPick(league.draft.pool[0]!.userId);
    expect(league.status).toBe('ACTIVE');
    return { demo, ctx, league };
  }

  it('혼자 대기 → 같은 조 자동 페어 결성 → 다른 조와 2:2 매칭 → 결과 입력 시 개인 승점·도감 자동 갱신', () => {
    const { demo, ctx } = setupActive();
    const initial = demo.leagueQueueSnapshot();
    expect(initial).toMatchObject({ priorityQueueMinutes: 15, pairs: [], solos: [], myEntry: null });
    expect(initial.rules).toMatchObject({ maxGamesPerPartnerPerDay: 2, maxGamesPerPlayer: 80 });

    const joined = demo.joinLeagueQueue({ mode: 'solo', isDexMatch: true });
    expect(joined.matched).toHaveLength(1);
    const info = joined.matched[0]!;
    expect(info.isDexMatch).toBe(true);
    expect(info.teamAName).not.toBe(info.teamBName);
    expect(joined.queue.myEntry).toBeNull();

    const auto = joined.league.matches.find((m) => m.source === 'auto')!;
    expect(auto).toMatchObject({
      status: 'scheduled',
      isDexMatch: true,
      teamAName: info.teamAName,
      teamBName: info.teamBName,
    });
    expect(auto.teamAPlayerIds.length).toBe(2);
    expect(auto.teamBPlayerIds.length).toBe(2);
    expect(auto.startedAt).not.toBeNull();

    const completed = demo.resolveLeagueMatch(auto.id, { type: 'normal', scoreA: 100, scoreB: 80 });
    const done = completed.matches.find((m) => m.id === auto.id)!;
    expect(done).toMatchObject({ status: 'completed', statusType: 'normal' });
    const mine = completed.playerPoints.find((row) => row.userId === DEMO_ME_ID)!;
    expect(mine.gamesPlayed).toBe(1);
    expect(mine.dexProgressLabel).toBe('1/1');
    expect(mine.dexBonus).toBe(10);
    expect(mine.wins + mine.losses).toBe(1);
    expect(mine.basePoints).toBe(mine.wins === 1 ? 3 : -1);
    expect(mine.totalPoints).toBe(mine.wins === 1 ? 13 : 9);
    expect(completed.teamPlayerPoints.length).toBeGreaterThanOrEqual(2);
    expect(completed.postseason.label).toBe('커스텀/모집 중 안내');

    // 선대기 시간 경과 표시 (17분 이상이면 priority)
    ctx.nowMs += 18 * 60_000;
    demo.joinLeagueQueue({ mode: 'solo' });
    const waiting = demo.leagueQueueSnapshot();
    expect(waiting.myEntry).toBeNull(); // 체험 모드도 상대 1페어가 있어 즉시 매칭됨
  });

  it('깐부 하루 1회 block: 1판 후 같은 파트너 재대기 차단, penalty 로 바꾸면 경고와 함께 승 -8 페널티 계산', () => {
    const { demo } = setupActive();
    demo.updateLeagueSettings({ rules: { maxGamesPerPartnerPerDay: 1, partnerLimitMode: 'block' } });
    const first = demo.joinLeagueQueue({ mode: 'solo' });
    expect(first.matched).toHaveLength(1);
    const matchId = first.matched[0]!.matchId;
    // 내가 이기든 지든 상관없이 강제로 내 팀 승리로 만든다: teamA/teamB 확인
    const match = first.league.matches.find((m) => m.id === matchId)!;
    const myTeamId = first.league.teams.find((t) => t.members.some((m) => m.userId === DEMO_ME_ID))!.id;
    const wins = match.teamAId === myTeamId;
    const afterFirst = demo.resolveLeagueMatch(matchId, {
      type: 'normal',
      scoreA: wins ? 100 : 70,
      scoreB: wins ? 70 : 100,
    });
    const mineAfterOne = afterFirst.playerPoints.find((row) => row.userId === DEMO_ME_ID)!;
    expect(mineAfterOne.gamesPlayed).toBe(1);
    expect(mineAfterOne.totalPoints).toBe(13); // 승 +3 + 2인 조 도감 +10

    expect(() => demo.joinLeagueQueue({ mode: 'solo' })).toThrow(/깐부 하루 1회 제한/);

    demo.updateLeagueSettings({ rules: { partnerLimitMode: 'penalty' } });
    const second = demo.joinLeagueQueue({ mode: 'solo' });
    expect(second.matched).toHaveLength(1);
    const secondInfo = second.matched[0]!;
    expect(secondInfo.warnings.join(' ')).toContain('페널티');
    const match2 = second.league.matches.find((m) => m.id === secondInfo.matchId)!;
    const wins2 = match2.teamAId === myTeamId;
    const afterSecond = demo.resolveLeagueMatch(secondInfo.matchId, {
      type: 'normal',
      scoreA: wins2 ? 100 : 60,
      scoreB: wins2 ? 60 : 100,
    });
    const mineAfterTwo = afterSecond.playerPoints.find((row) => row.userId === DEMO_ME_ID)!;
    expect(mineAfterTwo.gamesPlayed).toBe(2);
    expect(mineAfterTwo.partnerDailyCounts[0]).toMatchObject({ count: 2, limit: 1, overLimit: true });
    // 내 팀이 이기도록 점수를 넣었으므로 2회째 승리 결과가 +3 대신 -8 로 대체된다 (조정액 -11)
    expect(mineAfterTwo.partnerPenalty).toBe(-11);
    expect(mineAfterTwo.totalPoints).toBe(5);
  });

  it('개인 최대 판수 1판 block: 1판 후 재대기 차단', () => {
    const { demo } = setupActive();
    demo.updateLeagueSettings({ rules: { maxGamesPerPlayer: 1, maxGamesMode: 'block' } });
    const first = demo.joinLeagueQueue({ mode: 'solo' });
    expect(first.matched).toHaveLength(1);
    demo.resolveLeagueMatch(first.matched[0]!.matchId, { type: 'normal', scoreA: 100, scoreB: 90 });
    expect(() => demo.joinLeagueQueue({ mode: 'solo' })).toThrow(/개인 최대 1판 도달/);
  });

  it('탈주 몰수·재난 무효 판정과 명예의 전당 예시/등록', () => {
    const { demo } = setupActive();
    const joined = demo.joinLeagueQueue({ mode: 'solo' });
    const matchId = joined.matched[0]!.matchId;
    const match = joined.league.matches.find((m) => m.id === matchId)!;
    const leagueId = joined.league.id;

    const voided = demo.resolveLeagueMatch(matchId, {
      type: 'disaster',
      disasterScoreDiff: 100,
      scoreA: 200,
      scoreB: 100,
    });
    expect(voided.matches.find((m) => m.id === matchId)).toMatchObject({ statusType: 'void_disaster', winnerTeamId: null });
    expect(voided.standings.every((row) => row.played === 0)).toBe(true);
    expect(voided.playerPoints.every((row) => row.gamesPlayed === 0)).toBe(true);

    const forfeit = demo.resolveLeagueMatch(matchId, {
      type: 'forfeit',
      abandonedTeamId: match.teamAId,
    });
    expect(forfeit.matches.find((m) => m.id === matchId)).toMatchObject({
      statusType: 'forfeit',
      abandonedTeamId: match.teamAId,
      winnerTeamId: match.teamBId,
    });
    expect(forfeit.standings.find((row) => row.teamId === match.teamBId)?.wins).toBe(1);
    void leagueId;

    const hof = demo.clanDetail().hallOfFame;
    expect(hof).toHaveLength(2);
    expect(hof[0]).toMatchObject({ season: '34회', championTeamName: '계전기 조', pointsKingNickname: '길현(나)' });
    const updated = demo.addHallOfFame({
      season: ' 35회 ',
      championTeamName: ' 차단기헌터 조 ',
      championCaptainNickname: '차단기헌터',
      mvpNickname: '배선장인',
      pointsKingNickname: '길현(나)',
      pointsKingPoints: 41,
      members: [{ nickname: '차단기헌터' }, { nickname: '배선장인' }, { nickname: '  ' }],
    });
    expect(updated).toHaveLength(3);
    expect(updated[0]).toMatchObject({
      season: '35회',
      championTeamName: '차단기헌터 조',
      championCaptainNickname: '차단기헌터',
      pointsKingPoints: 41,
    });
    expect(updated[0]!.members.map((m) => m.nickname)).toEqual(['차단기헌터', '배선장인']);
    expect(demo.clanDetail().hallOfFame[0]!.season).toBe('35회');
  });
});

describe('7단계 체험 모드 — 포스트시즌 엔트리 선별 · 세트/에결 · 지각 · 베네핏/패널티', () => {
  function setupCompletedDemo() {
    const nowMs = Date.parse('2026-12-27T09:00:00.000Z');
    const demo = new LocalClanDemo({ now: () => nowMs, rng: () => 0.42 });
    let league = demo.startDefaultLeague();
    demo.toggleCaptain(DEMO_ME_ID);
    demo.toggleCaptain('demo-m2');
    demo.toggleCaptain('demo-m3');
    league = demo.startDraft();
    while (league.status === 'DRAFTING') league = demo.draftPick(league.draft.pool[0]!.userId);
    const slotOf = new Map(league.teams.map((team) => [team.id, team.slot]));
    for (const match of league.matches) {
      const aWins = (slotOf.get(match.teamAId) ?? 0) < (slotOf.get(match.teamBId) ?? 0);
      league = demo.recordMatchResult(match.id, aWins ? 100 : 60, aWins ? 60 : 100);
    }
    expect(league.status).toBe('COMPLETED');
    return { demo, league };
  }

  it('포스트시즌 시작 → 조장 엔트리 선별 → 세트 결과(지각/베네핏) → 결승 → 포스트시즌 우승 확정', () => {
    const { demo, league } = setupCompletedDemo();
    const [team0, team1, team2] = league.teams;

    const before = demo.postseasonView();
    expect(before).toMatchObject({
      started: false,
      status: 'NOT_STARTED',
      formatLabel: '커스텀 5판 3선',
      maxSets: 5,
      winsRequired: 3,
      minGamesForPostseason: 7,
      voiceChatRequired: true,
      canManage: true,
      canStart: true,
      myCaptainTeamIds: [team0!.id],
    });
    expect(before.voiceChatNotice).toContain('화공');
    expect(before.eligibility).toHaveLength(8);
    expect(before.eligibility.every((row) => row.gamesPlayed === 2 && row.eligible === false)).toBe(true);

    // 리그가 종료되지 않았으면 시작 불가
    const fresh = new LocalClanDemo({ now: () => Date.parse('2026-12-27T09:00:00.000Z') });
    fresh.startDefaultLeague();
    expect(() => fresh.startPostseason()).toThrow(/종료/);

    // 3개 조 → 2위 vs 3위 준결승 1시리즈 (1위는 결승 직행)
    const ps = demo.startPostseason({ allowIneligiblePlayers: true });
    expect(ps).toMatchObject({ started: true, status: 'ACTIVE', allowIneligiblePlayers: true });
    expect(ps.series).toHaveLength(1);
    const semi = ps.series[0]!;
    expect(semi).toMatchObject({
      stage: 'semifinal',
      teamARank: 2,
      teamBRank: 3,
      teamAId: team1!.id,
      teamBId: team2!.id,
      totalRounds: 2,
      status: 'SCHEDULED',
      voiceChatRequired: true,
    });
    expect(ps.modifiers).not.toBeNull();
    expect(ps.modifiers!.applied).toBe(false);
    expect(ps.modifiers!.teams.find((team) => team.rank === 1)).toMatchObject({
      benefitPoints: 100,
      bannedCombosMemo: '2개 조합 금지',
    });
    expect(ps.modifiers!.teams.find((team) => team.rank === 3)!.penaltySetNumbers).toHaveLength(3);

    // 중복 시작 거부
    expect(() => demo.startPostseason()).toThrow(/이미/);

    // 조장 엔트리: 팀 2(배선장인 팀 = 3위) 조원 m3·m6·m7 — 같은 세트 중복 불가, 시리즈 내 중복은 기본 차단
    expect(() =>
      demo.submitPostseasonLineup(semi.id, {
        teamId: team2!.id,
        sets: [
          { setNumber: 1, playerIds: ['demo-m3', 'demo-m6'] },
          { setNumber: 2, playerIds: ['demo-m3', 'demo-m7'] },
        ],
      }),
    ).toThrow(/중복 출전/);
    const withLineup = demo.submitPostseasonLineup(semi.id, {
      teamId: team2!.id,
      sets: [{ setNumber: 1, playerIds: ['demo-m3', 'demo-m6'] }],
    });
    const lineupView = withLineup.series[0]!.lineups.find((entry) => entry.teamId === team2!.id)!;
    expect(lineupView).toMatchObject({ submitted: true, proxy: true });
    expect(lineupView.sets[0]).toMatchObject({ playerNames: ['배선장인', '계전기박사'] });

    // 베네핏/패널티 적용: 1등조(길현(나) 팀) 세트 2 +100, 3등조 랜덤 패널티는 비워서 세트 결과를 고정
    const withMods = demo.applyPostseasonModifiers(semi.id, {
      applied: true,
      teams: [
        { teamId: team0!.id, benefitSetNumbers: [2], benefitPoints: 100, bannedCombosMemo: '2개 조합 금지' },
        { teamId: team1!.id, benefitSetNumbers: [], penaltySetNumbers: [], allGamesPenalty: 0 },
        { teamId: team2!.id, benefitSetNumbers: [], penaltySetNumbers: [], allGamesPenalty: 0 },
      ],
    });
    expect(withMods.modifiers).toMatchObject({ applied: true });

    // 준결승 세트 1: 팀 3위 승 / 세트 2: 팀 A 5분 지각 -100 → 팀 B 승 / 세트 3: 팀 B 승 → 3승 → 결승 자동 생성
    demo.recordPostseasonSetResult(semi.id, 1, { scoreA: 60, scoreB: 100 });
    const late = demo.recordPostseasonSetResult(semi.id, 2, {
      scoreA: 100,
      scoreB: 200,
      lateMinutes: 5,
      lateTeamId: team1!.id,
    });
    expect(late.series[0]!.sets[1]).toMatchObject({
      lateMinutes: 5,
      lateAdjustment: -100,
      effectiveScoreA: 0,
      effectiveScoreB: 200,
      winnerTeamId: team2!.id,
    });
    const afterSemi = demo.recordPostseasonSetResult(semi.id, 3, { scoreA: 60, scoreB: 100 });
    expect(afterSemi.series[0]).toMatchObject({ status: 'COMPLETED', winsB: 3, winnerTeamName: team2!.name });
    expect(afterSemi.series).toHaveLength(2);
    const final = afterSemi.series[1]!;
    expect(final).toMatchObject({
      stage: 'final',
      title: '포스트시즌 결승',
      teamAId: team0!.id,
      teamBId: team2!.id,
      teamARank: 1,
      teamBRank: 3,
      status: 'SCHEDULED',
    });
    expect(afterSemi.status).toBe('ACTIVE');

    // 결승: 1등조(팀 A) 베네핏 세트 2 +100 → 세트 1 팀 B, 세트 2·3·4 팀 A → 3승 → 포스트시즌 우승
    demo.recordPostseasonSetResult(final.id, 1, { scoreA: 60, scoreB: 100 });
    const finalSet2 = demo.recordPostseasonSetResult(final.id, 2, { scoreA: 100, scoreB: 120 });
    expect(finalSet2.series[1]!.sets[1]).toMatchObject({
      modifierAdjustmentA: 100,
      effectiveScoreA: 200,
      effectiveScoreB: 120,
      winnerTeamId: team0!.id,
    });
    demo.recordPostseasonSetResult(final.id, 3, { scoreA: 100, scoreB: 80 });
    const done = demo.recordPostseasonSetResult(final.id, 4, { scoreA: 100, scoreB: 70 });
    expect(done.status).toBe('COMPLETED');
    expect(done.championTeamId).toBe(team0!.id);
    expect(done.championTeamName).toBe('길현(나) 팀');
    expect(done.series[1]).toMatchObject({ status: 'COMPLETED', winsA: 3, winsB: 1, winnerTeamName: team0!.name });
    expect(done.series[1]!.scoreLabel).toBe(`${team0!.name} 3 : 1 ${team2!.name} (커스텀 5판 3선)`);
    // 종료 후 추가 결과 입력 불가
    expect(() => demo.recordPostseasonSetResult(final.id, 5, { scoreA: 100, scoreB: 0 })).toThrow(/종료/);
  });

  it('AppController 체험 모드: 리그 종료 → startPostseason → 엔트리 제출 → 세트 결과 → 베네핏 적용이 상태에 반영된다', async () => {
    const { AppController } = await import('../src/state/appController');
    const controller = new AppController();
    await controller.init();
    controller.startClanDemo();
    const leagueId = controller.store.getState().clan.detail!.leagues[0]!.id;
    await controller.openLeague(leagueId);
    expect(controller.store.getState().clan.postseason).toMatchObject({ started: false, status: 'NOT_STARTED' });

    await controller.setLeagueCaptain(DEMO_ME_ID, true);
    await controller.setLeagueCaptain('demo-m2', true);
    await controller.setLeagueCaptain('demo-m3', true);
    await controller.startLeagueDraft();
    let league = controller.store.getState().clan.league!;
    let guard = 0;
    while (league.status === 'DRAFTING') {
      await controller.draftLeaguePick(league.draft.pool[0]!.userId);
      league = controller.store.getState().clan.league!;
      guard += 1;
      if (guard > 20) throw new Error('draft runaway');
    }
    const slotOf = new Map(league.teams.map((team) => [team.id, team.slot]));
    for (const match of league.matches) {
      const aWins = (slotOf.get(match.teamAId) ?? 0) < (slotOf.get(match.teamBId) ?? 0);
      await controller.recordLeagueMatchResult(match.id, aWins ? 100 : 60, aWins ? 60 : 100);
    }
    league = controller.store.getState().clan.league!;
    expect(league.status).toBe('COMPLETED');
    expect(controller.store.getState().clan.postseason).toMatchObject({ started: false, canStart: true });

    // 최소 판수 0으로 시작 (체험용)
    const started = await controller.startPostseason({ minGamesForPostseason: 0 });
    expect(started).toBe(true);
    let postseason = controller.store.getState().clan.postseason!;
    expect(postseason.started).toBe(true);
    expect(postseason.series).toHaveLength(1);
    const semi = postseason.series[0]!;
    expect(postseason.eligibility.every((row) => row.eligible)).toBe(true);

    const [team0, , team2] = league.teams;
    const lineupSaved = await controller.submitPostseasonLineup(semi.id, {
      teamId: team2!.id,
      sets: [{ setNumber: 1, playerIds: ['demo-m3', 'demo-m6'] }],
    });
    expect(lineupSaved).toBe(true);
    postseason = controller.store.getState().clan.postseason!;
    expect(postseason.series[0]!.lineups.find((entry) => entry.teamId === team2!.id)!.submitted).toBe(true);

    const modsSaved = await controller.applyPostseasonModifiers(semi.id, {
      applied: true,
      teams: [
        { teamId: team0!.id, benefitSetNumbers: [1], benefitPoints: 100 },
        { teamId: team2!.id, benefitSetNumbers: [], penaltySetNumbers: [], allGamesPenalty: 0 },
      ],
    });
    expect(modsSaved).toBe(true);
    expect(controller.store.getState().clan.postseason!.modifiers!.applied).toBe(true);

    const setSaved = await controller.recordPostseasonSetResult(semi.id, 1, { scoreA: 60, scoreB: 100 });
    expect(setSaved).toBe(true);
    postseason = controller.store.getState().clan.postseason!;
    expect(postseason.series[0]!.sets[0]).toMatchObject({ status: 'completed', effectiveScoreA: 60, effectiveScoreB: 100, winnerTeamId: team2!.id });

    // 오류(중복 출전)는 공지로 안내되고 상태는 유지된다
    const dup = await controller.submitPostseasonLineup(semi.id, {
      teamId: team2!.id,
      sets: [
        { setNumber: 1, playerIds: ['demo-m3', 'demo-m6'] },
        { setNumber: 2, playerIds: ['demo-m3', 'demo-m7'] },
      ],
    });
    expect(dup).toBe(false);
    expect(controller.store.getState().notice?.kind).toBe('error');
    expect(controller.store.getState().notice?.text).toContain('중복 출전');
  });
});
