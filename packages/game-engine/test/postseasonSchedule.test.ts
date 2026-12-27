/**
 * 포스트시즌 일정·체크인·자동 지각(0·4·5·14·15분 / 수동 우선) · 블라인드 엔트리 동시 공개 ·
 * 사다리타기/핀볼 시드 추첨 테스트
 */

import { describe, expect, it } from 'vitest';

import {
  LeagueError,
  applyPostseasonModifiers,
  buildLeagueDetail,
  buildPostseasonView,
  calculateLateMinutes,
  checkInPostseasonSet,
  createLeagueState,
  draftPick,
  drawPostseasonBenefit,
  evaluatePostseasonLate,
  formatPostseasonLateLabel,
  generateBenefitDraw,
  joinLeague,
  normalizePostseasonDateTime,
  recordMatchResult,
  recordPostseasonSetResult,
  setPostseasonSchedule,
  startDraft,
  startPostseason,
  submitPostseasonLineup,
  toggleCaptain,
  type LeagueRules,
  type LeagueState,
} from '../src/clanLeague';
import { createSeededRng } from '../src/rng';

const NOW = '2026-12-27T09:00:00.000Z';
/** 2026-12-28 20:00 KST = 2026-12-28T11:00:00.000Z */
const KST_SCHEDULE = '2026-12-28 20:00';
const SCHED_ISO = '2026-12-28T11:00:00.000Z';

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

function finishSchedule(state: LeagueState): void {
  const slotOf = new Map(state.teams.map((team) => [team.id, team.slot]));
  for (const match of state.matches) {
    if (match.status === 'completed') continue;
    const aWins = (slotOf.get(match.teamAId) ?? 0) < (slotOf.get(match.teamBId) ?? 0);
    recordMatchResult(state, match.id, aWins ? 100 : 60, aWins ? 60 : 100, 'admin', NOW);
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

/** 2개 조 결승 시리즈 (1위 vs 2위) — 자동 지각·체크인 테스트용 */
function setupFinal() {
  const state = makeLeague(2, 4);
  finishSchedule(state);
  const ps = startPostseason(state, 'admin', NOW, { minGamesForPostseason: 0, rng: createSeededRng(2) });
  const series = ps.series[0]!;
  const teamA = state.teams.find((team) => team.id === series.teamAId)!;
  const teamB = state.teams.find((team) => team.id === series.teamBId)!;
  return { state, ps, series, teamA, teamB };
}

function plusMinutes(iso: string, minutes: number, seconds = 0): string {
  return new Date(Date.parse(iso) + minutes * 60000 + seconds * 1000).toISOString();
}

describe('포스트시즌 지각 계산 helper — 0·4·5·14·15분 경계', () => {
  it('calculateLateMinutes: 분 단위 내림, 음수는 0, 시각 누락은 null', () => {
    expect(calculateLateMinutes(SCHED_ISO, SCHED_ISO)).toBe(0);
    expect(calculateLateMinutes(SCHED_ISO, plusMinutes(SCHED_ISO, 0, 59))).toBe(0);
    expect(calculateLateMinutes(SCHED_ISO, plusMinutes(SCHED_ISO, 4, 59))).toBe(4);
    expect(calculateLateMinutes(SCHED_ISO, plusMinutes(SCHED_ISO, 5))).toBe(5);
    expect(calculateLateMinutes(SCHED_ISO, plusMinutes(SCHED_ISO, 14, 59))).toBe(14);
    expect(calculateLateMinutes(SCHED_ISO, plusMinutes(SCHED_ISO, 15))).toBe(15);
    expect(calculateLateMinutes(SCHED_ISO, plusMinutes(SCHED_ISO, -10))).toBe(0);
    expect(calculateLateMinutes(null, SCHED_ISO)).toBeNull();
    expect(calculateLateMinutes(SCHED_ISO, null)).toBeNull();
  });

  it('evaluatePostseasonLate / formatPostseasonLateLabel: 정상 / 지각 N분 (-100점) / 지각 N분 (탈주패)', () => {
    expect(formatPostseasonLateLabel(0)).toBe('정상');
    expect(formatPostseasonLateLabel(4)).toBe('정상');
    expect(formatPostseasonLateLabel(5)).toBe('지각 5분 (-100점)');
    expect(formatPostseasonLateLabel(14)).toBe('지각 14분 (-100점)');
    expect(formatPostseasonLateLabel(15)).toBe('지각 15분 (탈주패)');
    expect(formatPostseasonLateLabel(18)).toBe('지각 18분 (탈주패)');
    expect(evaluatePostseasonLate(4)).toMatchObject({ verdict: 'normal', adjustment: 0, forfeit: false });
    expect(evaluatePostseasonLate(5)).toMatchObject({ verdict: 'penalty', adjustment: -100, forfeit: false });
    expect(evaluatePostseasonLate(14)).toMatchObject({ verdict: 'penalty', adjustment: -100, forfeit: false });
    expect(evaluatePostseasonLate(15)).toMatchObject({ verdict: 'forfeit', adjustment: 0, forfeit: true });
    expect(evaluatePostseasonLate(null)).toMatchObject({ verdict: null, adjustment: 0, forfeit: false, label: '지각 없음' });
  });

  it('normalizePostseasonDateTime: KST 로컬 입력 → UTC ISO, ISO 8601 유지, 잘못된 입력 거부', () => {
    expect(normalizePostseasonDateTime(KST_SCHEDULE, '예정 시각')).toBe(SCHED_ISO);
    expect(normalizePostseasonDateTime('2026-12-28T20:00', '예정 시각')).toBe(SCHED_ISO);
    expect(normalizePostseasonDateTime('2026-12-28T20:00:30+09:00', '예정 시각')).toBe('2026-12-28T11:00:30.000Z');
    expect(normalizePostseasonDateTime('2026-12-28T11:00:00.000Z', '예정 시각')).toBe(SCHED_ISO);
    expect(normalizePostseasonDateTime(null, '예정 시각')).toBeNull();
    expect(normalizePostseasonDateTime('', '예정 시각')).toBeNull();
    expect(() => normalizePostseasonDateTime('2026-13-40 20:00', '예정 시각')).toThrow(LeagueError);
    expect(() => normalizePostseasonDateTime('tomorrow 8pm', '예정 시각')).toThrow(LeagueError);
    expect(() => normalizePostseasonDateTime(12345, '예정 시각')).toThrow(LeagueError);
  });
});

describe('포스트시즌 일정 설정 — setPostseasonSchedule (관리자 / 양 팀 조장 합의)', () => {
  it('관리자는 시리즈 기본(KST 입력)과 특정 세트 예정 시각을 설정·수정·해제한다', () => {
    const { state, ps, series, teamA } = setupFinal();

    // 시리즈 기본 예정 시각 (KST 로컬 입력 → UTC ISO 저장)
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE }, 'admin', NOW, { canManage: true });
    expect(series.scheduledAt).toBe(SCHED_ISO);
    expect(series.sets.every((set) => set.scheduledAt === null)).toBe(true);
    expect(ps.updatedAt).toBe(NOW);

    // 특정 세트 예정 시각은 시리즈 기본값을 덮어쓴다
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: '2026-12-29 19:30', setNumber: 2 }, 'admin', NOW, {
      canManage: true,
    });
    expect(series.sets[1]!.scheduledAt).toBe('2026-12-29T10:30:00.000Z');
    expect(series.sets[0]!.scheduledAt).toBeNull();

    const view = buildPostseasonView(state, ps, { viewerId: 'p1', viewerRole: 'member', now: NOW });
    const seriesView = view.series[0]!;
    expect(seriesView.scheduledAt).toBe(SCHED_ISO);
    expect(seriesView.sets[0]!.scheduledAt).toBe(SCHED_ISO);
    expect(seriesView.sets[0]!.ownScheduledAt).toBeNull();
    expect(seriesView.sets[1]!.scheduledAt).toBe('2026-12-29T10:30:00.000Z');
    expect(seriesView.sets[1]!.ownScheduledAt).toBe('2026-12-29T10:30:00.000Z');

    // 수정과 해제
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: '2026-12-30 21:00', setNumber: 2 }, 'admin', NOW, {
      canManage: true,
    });
    expect(series.sets[1]!.scheduledAt).toBe('2026-12-30T12:00:00.000Z');
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: null, setNumber: 2 }, 'admin', NOW, { canManage: true });
    expect(series.sets[1]!.scheduledAt).toBeNull();
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: '', setNumber: 2 }, 'admin', NOW, { canManage: true });
    expect(series.sets[1]!.scheduledAt).toBeNull();

    // 예정 시각을 지운 뒤에는 미리보기가 '일정 미설정'
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: null }, 'admin', NOW, { canManage: true });
    expect(series.scheduledAt).toBeNull();
    const cleared = buildPostseasonView(state, ps, { viewerId: teamA.captainId, viewerRole: 'member', now: NOW });
    expect(cleared.series[0]!.sets[0]!.latePreview.label).toBe('일정 미설정');
  });

  it('권한: 일반 멤버·조장 단독은 FORBIDDEN, 양 팀 조장 합의(captainsAgreed)면 조장 허용', () => {
    const { state, ps, series, teamA, teamB } = setupFinal();
    const memberA = teamA.members.find((member) => member.userId !== teamA.captainId)!.userId;
    expectLeagueError(
      () => setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE }, memberA, NOW),
      'FORBIDDEN',
    );
    // 조장이지만 양 팀 합의 옵션이 없으면 거부
    expectLeagueError(
      () => setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE }, teamA.captainId, NOW),
      'FORBIDDEN',
    );
    // 양 팀 조장 합의 시 조장이 설정 가능
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE }, teamA.captainId, NOW, {
      captainsAgreed: true,
    });
    expect(series.scheduledAt).toBe(SCHED_ISO);
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: '2026-12-29 20:00', setNumber: 1 }, teamB.captainId, NOW, {
      captainsAgreed: true,
    });
    expect(series.sets[0]!.scheduledAt).toBe('2026-12-29T11:00:00.000Z');
  });

  it('검증: 잘못된 시각(INVALID_INPUT) · 세트 번호 범위(INVALID_SET_NUMBER) · 없는 시리즈(SERIES_NOT_FOUND) · 결과 입력된 세트/종료 시리즈 차단', () => {
    const { state, ps, series } = setupFinal();
    expectLeagueError(
      () => setPostseasonSchedule(state, ps, series.id, { scheduledAt: 'not-a-date' }, 'admin', NOW, { canManage: true }),
      'INVALID_INPUT',
    );
    expectLeagueError(
      () => setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE, setNumber: 9 }, 'admin', NOW, { canManage: true }),
      'INVALID_SET_NUMBER',
    );
    expectLeagueError(
      () => setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE, setNumber: 0 }, 'admin', NOW, { canManage: true }),
      'INVALID_SET_NUMBER',
    );
    expectLeagueError(
      () => setPostseasonSchedule(state, ps, 'nope', { scheduledAt: KST_SCHEDULE }, 'admin', NOW, { canManage: true }),
      'SERIES_NOT_FOUND',
    );
    // 결과가 입력된 세트는 예정 시각 수정 불가
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE }, 'admin', NOW, { canManage: true });
    recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 100, scoreB: 60 }, 'admin', NOW);
    expectLeagueError(
      () => setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE, setNumber: 1 }, 'admin', NOW, { canManage: true }),
      'INVALID_STATUS',
    );
  });
});

describe('포스트시즌 체크인 — checkInPostseasonSet & 자동 지각 (0·4·5·14·15분)', () => {
  function runThreshold(lateMinutes: number) {
    const { state, ps, series, teamA, teamB } = setupFinal();
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE }, 'admin', NOW, { canManage: true });
    const teamBId = teamB.members[1]!.userId;
    // 팀 A 조장이 지각 도착, 팀 B 멤버는 정시 도착
    const checkedA = checkInPostseasonSet(
      state,
      ps,
      series.id,
      1,
      { teamId: teamA.id, checkedInAt: plusMinutes(SCHED_ISO, lateMinutes) },
      teamA.captainId,
      plusMinutes(SCHED_ISO, lateMinutes),
    );
    const checkedB = checkInPostseasonSet(
      state,
      ps,
      series.id,
      1,
      { teamId: teamB.id, checkedInAt: SCHED_ISO },
      teamBId,
      SCHED_ISO,
    );
    expect(checkedA.lateMinutes).toBe(lateMinutes);
    expect(checkedB.lateMinutes).toBe(0);
    expect(checkedB.lateLabel).toBe('정상');
    const set = series.sets[0]!;
    expect(set.teamACheckInAt).toBe(plusMinutes(SCHED_ISO, lateMinutes));
    expect(set.teamBCheckInAt).toBe(SCHED_ISO);
    // 양 팀 체크인 → 실제 시작 시각은 더 늦은 체크인 시각
    expect(set.actualStartedAt).toBe(plusMinutes(SCHED_ISO, lateMinutes));

    // 결과 입력 전 미리보기
    const pendingView = buildPostseasonView(state, ps, { viewerId: teamA.captainId, viewerRole: 'member', now: NOW });
    const pendingSet = pendingView.series[0]!.sets[0]!;
    expect(pendingSet.teamACheckInAt).toBe(plusMinutes(SCHED_ISO, lateMinutes));
    expect(pendingSet.teamBCheckInAt).toBe(SCHED_ISO);
    expect(pendingSet.actualStartedAt).toBe(plusMinutes(SCHED_ISO, lateMinutes));
    expect(pendingSet.lateTeamA.lateMinutes).toBe(lateMinutes);
    expect(pendingSet.lateTeamB.lateMinutes).toBe(0);
    expect(pendingSet.lateTeamB.label).toBe('정상');

    // 수동 지각값 없이 결과 입력 → 체크인 기준 자동 계산
    recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 100, scoreB: 90 }, 'admin', plusMinutes(SCHED_ISO, 30));
    expect(set.autoLateSource).toBe('checkin');
    expect(set.lateMinutes).toBe(lateMinutes);
    if (lateMinutes < 5) {
      expect(set.lateTeamId).toBeNull();
      expect(set.lateAdjustment).toBe(0);
      expect(set.lateForfeit).toBe(false);
      expect(set.effectiveScoreA).toBe(100);
      expect(set.winnerTeamId).toBe(teamA.id);
    } else if (lateMinutes < 15) {
      expect(set.lateTeamId).toBe(teamA.id);
      expect(set.lateAdjustment).toBe(-100);
      expect(set.lateForfeit).toBe(false);
      expect(set.effectiveScoreA).toBe(0);
      expect(set.winnerTeamId).toBe(teamB.id);
    } else {
      expect(set.lateTeamId).toBe(teamA.id);
      expect(set.lateAdjustment).toBe(0);
      expect(set.lateForfeit).toBe(true);
      expect(set.winnerTeamId).toBe(teamB.id);
    }

    const doneView = buildPostseasonView(state, ps, { viewerId: teamA.captainId, viewerRole: 'member', now: NOW });
    const doneSet = doneView.series[0]!.sets[0]!;
    expect(doneSet.autoLateSource).toBe('checkin');
    expect(doneSet.latePreview.source).toBe('checkin');
    expect(doneSet.latePreview.lateMinutes).toBe(lateMinutes);
    expect(doneSet.latePreview.label).toBe(formatPostseasonLateLabel(lateMinutes));
    expect(doneSet.lateTeamA.label).toBe(formatPostseasonLateLabel(lateMinutes));
    expect(doneSet.lateTeamB.label).toBe('정상');
    return { state, ps, series, teamA, teamB };
  }

  it.each([0, 4, 5, 14, 15])('체크인 지각 %i분 → 자동 판정·점수·미리보기 라벨이 규정대로 반영된다', (minutes) => {
    const { series } = runThreshold(minutes);
    expect(series.sets[0]!.lateMinutes).toBe(minutes);
  });

  it('두 팀 모두 늦으면 더 늦은 팀 기준으로 적용하고, 양 팀 지각 내역(lateTeamA/lateTeamB)은 모두 표시한다', () => {
    const { state, ps, series, teamA, teamB } = setupFinal();
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE }, 'admin', NOW, { canManage: true });
    checkInPostseasonSet(
      state,
      ps,
      series.id,
      1,
      { teamId: teamA.id, checkedInAt: plusMinutes(SCHED_ISO, 7) },
      teamA.captainId,
      plusMinutes(SCHED_ISO, 7),
    );
    checkInPostseasonSet(
      state,
      ps,
      series.id,
      1,
      { teamId: teamB.id, checkedInAt: plusMinutes(SCHED_ISO, 16) },
      teamB.captainId,
      plusMinutes(SCHED_ISO, 16),
    );
    const pending = buildPostseasonView(state, ps, { viewerId: 'p1', viewerRole: 'member', now: NOW }).series[0]!.sets[0]!;
    expect(pending.latePreview).toMatchObject({
      source: 'checkin',
      lateTeamId: teamB.id,
      lateMinutes: 16,
      forfeit: true,
      label: '지각 16분 (탈주패)',
    });
    expect(pending.lateTeamA.lateMinutes).toBe(7);
    expect(pending.lateTeamB.lateMinutes).toBe(16);

    recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 200, scoreB: 200 }, 'admin', NOW);
    const set = series.sets[0]!;
    expect(set.autoLateSource).toBe('checkin');
    expect(set.lateTeamId).toBe(teamB.id);
    expect(set.lateMinutes).toBe(16);
    expect(set.lateForfeit).toBe(true);
    expect(set.winnerTeamId).toBe(teamA.id);

    const done = buildPostseasonView(state, ps, { viewerId: 'p1', viewerRole: 'member', now: NOW }).series[0]!.sets[0]!;
    expect(done.lateTeamA).toMatchObject({ lateMinutes: 7, verdict: 'penalty', adjustment: 0, label: '지각 7분' });
    expect(done.lateTeamB).toMatchObject({ lateMinutes: 16, verdict: 'forfeit', adjustment: 0, forfeit: true, label: '지각 16분 (탈주패)' });
  });

  it('수동 lateMinutes 가 있으면 자동 계산보다 우선한다 (autoLateSource = manual, 0 이면 지각 없음 고정)', () => {
    const { state, ps, series, teamA } = setupFinal();
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE }, 'admin', NOW, { canManage: true });
    // 팀 A가 10분 늦게 체크인했지만 관리자가 4분으로 수동 조정
    checkInPostseasonSet(
      state,
      ps,
      series.id,
      1,
      { teamId: teamA.id, checkedInAt: plusMinutes(SCHED_ISO, 10) },
      teamA.captainId,
      plusMinutes(SCHED_ISO, 10),
    );
    recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 100, scoreB: 90, lateMinutes: 4, lateTeamId: teamA.id }, 'admin', NOW);
    expect(series.sets[0]).toMatchObject({
      autoLateSource: 'manual',
      lateMinutes: 4,
      lateTeamId: teamA.id,
      lateAdjustment: 0,
      lateForfeit: false,
      effectiveScoreA: 100,
    });

    // 수동 0 → 지각 없음으로 고정 (체크인 지각이 있어도 적용 안 함)
    recordPostseasonSetResult(state, ps, series.id, 2, { scoreA: 100, scoreB: 90, lateMinutes: 0 }, 'admin', NOW);
    expect(series.sets[1]).toMatchObject({
      autoLateSource: 'manual',
      lateMinutes: 0,
      lateTeamId: null,
      lateAdjustment: 0,
      lateForfeit: false,
      effectiveScoreA: 100,
      winnerTeamId: teamA.id,
    });

    // 수동 15분 → 탈주패 우선
    recordPostseasonSetResult(state, ps, series.id, 3, { scoreA: 200, scoreB: 10, lateMinutes: 15, lateTeamId: teamA.id }, 'admin', NOW);
    expect(series.sets[2]).toMatchObject({ autoLateSource: 'manual', lateMinutes: 15, lateForfeit: true, winnerTeamId: series.teamBId });
  });

  it('체크인 권한·검증: 해당 조 조장/멤버·관리자만 가능, 상대 조원 FORBIDDEN, 완료 세트·잘못된 팀/세트 거부', () => {
    const { state, ps, series, teamA, teamB } = setupFinal();
    const memberA = teamA.members.find((member) => member.userId !== teamA.captainId)!.userId;
    // 팀 A 멤버 → 가능
    checkInPostseasonSet(state, ps, series.id, 1, { teamId: teamA.id, checkedInAt: SCHED_ISO }, memberA, NOW);
    expect(series.sets[0]!.teamACheckInAt).toBe(SCHED_ISO);
    // 재호출해도 첫 체크인 시각 유지
    checkInPostseasonSet(state, ps, series.id, 1, { teamId: teamA.id, checkedInAt: plusMinutes(SCHED_ISO, 3) }, memberA, NOW);
    expect(series.sets[0]!.teamACheckInAt).toBe(SCHED_ISO);
    // 팀 B 조장이 팀 A 로 체크인 시도 → FORBIDDEN
    expectLeagueError(
      () => checkInPostseasonSet(state, ps, series.id, 2, { teamId: teamA.id }, teamB.captainId, NOW),
      'FORBIDDEN',
    );
    // 세트에 없는 팀 → INVALID_INPUT
    expectLeagueError(() => checkInPostseasonSet(state, ps, series.id, 2, { teamId: 'nope' }, memberA, NOW), 'INVALID_INPUT');
    // 없는 세트/범위 밖 → SET_NOT_FOUND
    expectLeagueError(() => checkInPostseasonSet(state, ps, series.id, 9, { teamId: teamA.id }, memberA, NOW), 'SET_NOT_FOUND');
    // 관리자는 대리 체크인 가능 (checkedInAt 생략 시 now)
    const adminCheck = checkInPostseasonSet(state, ps, series.id, 3, { teamId: teamB.id }, 'admin', NOW, { canManage: true });
    expect(adminCheck.checkedInAt).toBe(NOW);
    expect(adminCheck.lateLabel).toBe('일정 미설정');
    expect(adminCheck.lateMinutes).toBeNull();
    // 잘못된 체크인 시각
    expectLeagueError(
      () => checkInPostseasonSet(state, ps, series.id, 4, { teamId: teamA.id, checkedInAt: 'bad' }, memberA, NOW),
      'INVALID_INPUT',
    );
    // 결과가 입력된 세트는 체크인 불가
    recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 100, scoreB: 60 }, 'admin', NOW);
    expectLeagueError(
      () => checkInPostseasonSet(state, ps, series.id, 1, { teamId: teamB.id }, teamB.captainId, NOW),
      'INVALID_STATUS',
    );
  });

  it('체크인이 없으면 자동 계산하지 않는다 (예정 시각만 있고 체크인 기록 없음 → 지각 없음)', () => {
    const { state, ps, series, teamA } = setupFinal();
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE }, 'admin', NOW, { canManage: true });
    recordPostseasonSetResult(state, ps, series.id, 1, { scoreA: 100, scoreB: 80 }, 'admin', plusMinutes(SCHED_ISO, 40));
    expect(series.sets[0]).toMatchObject({
      autoLateSource: null,
      lateMinutes: null,
      lateTeamId: null,
      lateAdjustment: 0,
      lateForfeit: false,
      winnerTeamId: teamA.id,
    });
    // actualStartedAt 을 직접 넘기면 그것으로 자동 계산
    recordPostseasonSetResult(
      state,
      ps,
      series.id,
      2,
      { scoreA: 100, scoreB: 80, actualStartedAt: plusMinutes(SCHED_ISO, 18) },
      'admin',
      NOW,
    );
    expect(series.sets[1]).toMatchObject({
      autoLateSource: 'checkin',
      lateMinutes: 18,
      lateTeamId: series.teamAId,
      lateForfeit: true,
    });
  });

  it('예정 시각이 지났는데 아직 체크인하지 않으면 현재 시각 기준 잠정 지각 미리보기를 보여 준다', () => {
    const { state, ps, series, teamA, teamB } = setupFinal();
    setPostseasonSchedule(state, ps, series.id, { scheduledAt: KST_SCHEDULE }, 'admin', NOW, { canManage: true });
    // 예정 시각 2분 경과 — 아무도 체크인 안 함 → 체크인 대기
    const before = buildPostseasonView(state, ps, {
      viewerId: teamA.captainId,
      viewerRole: 'member',
      now: plusMinutes(SCHED_ISO, 2),
    }).series[0]!.sets[0]!;
    expect(before.latePreview.label).toBe('체크인 대기');
    expect(before.lateTeamA.provisional).toBe(true);

    // 예정 시각 6분 경과 — 아무도 체크인 안 함 → 잠정 '지각 6분 (-100점)'
    const after = buildPostseasonView(state, ps, {
      viewerId: teamA.captainId,
      viewerRole: 'member',
      now: plusMinutes(SCHED_ISO, 6),
    }).series[0]!.sets[0]!;
    expect(after.latePreview).toMatchObject({
      source: 'checkin',
      lateMinutes: 6,
      adjustment: -100,
      provisional: true,
      label: '지각 6분 (-100점)',
    });

    // 팀 B만 정시 체크인 → 팀 A는 6분 경과 잠정 지각
    checkInPostseasonSet(state, ps, series.id, 1, { teamId: teamB.id, checkedInAt: SCHED_ISO }, teamB.captainId, SCHED_ISO);
    const mixed = buildPostseasonView(state, ps, {
      viewerId: teamA.captainId,
      viewerRole: 'member',
      now: plusMinutes(SCHED_ISO, 6),
    }).series[0]!.sets[0]!;
    expect(mixed.lateTeamB).toMatchObject({ lateMinutes: 0, verdict: 'normal', provisional: false, label: '정상' });
    expect(mixed.lateTeamA).toMatchObject({ lateMinutes: 6, verdict: 'penalty', provisional: true, adjustment: -100 });
    expect(mixed.latePreview.lateTeamId).toBe(teamA.id);

    // 예정 시각 이전(now < scheduled) → 정상
    const future = buildPostseasonView(state, ps, {
      viewerId: teamA.captainId,
      viewerRole: 'member',
      now: plusMinutes(SCHED_ISO, -30),
    }).series[0]!.sets[0]!;
    expect(future.lateTeamA.provisional).toBe(false);
    expect(future.lateTeamA.lateMinutes).toBeNull();
  });
});

describe('포스트시즌 블라인드 엔트리 — 양 팀 제출 시 동시 공개', () => {
  function setup() {
    const { state, ps, series, teamA, teamB } = setupFinal();
    const a = teamA.members.map((member) => member.userId);
    const b = teamB.members.map((member) => member.userId);
    return { state, ps, series, teamA, teamB, a, b };
  }

  it('한 팀만 제출하면 상대 조회자에게는 명단을 완전히 마스킹하고, 제출 팀·관리자는 볼 수 있다', () => {
    const { state, ps, series, teamA, a, b } = setup();
    submitPostseasonLineup(
      state,
      ps,
      series.id,
      a[0]!,
      { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [a[0]!, a[1]!] }] },
      NOW,
    );
    expect(series.revealedAt).toBeNull();

    // 상대 팀 조장(팀 B) → 팀 A 엔트리는 hidden + 빈 배열
    const enemyView = buildPostseasonView(state, ps, { viewerId: b[0], viewerRole: 'member', now: NOW });
    const enemySeries = enemyView.series[0]!;
    expect(enemySeries.isRevealed).toBe(false);
    expect(enemySeries.revealedAt).toBeNull();
    const hiddenA = enemySeries.lineups.find((lineup) => lineup.teamId === teamA.id)!;
    expect(hiddenA).toMatchObject({
      submitted: true,
      hidden: true,
      isRevealed: false,
      sets: [],
      acePlayerIds: [],
      acePlayerNames: [],
      duplicatePlayers: [],
      warnings: [],
      submittedBy: null,
      submittedByName: null,
      canSubmit: false,
    });
    expect(JSON.stringify(hiddenA)).not.toContain(a[1]!);
    // 상대 팀 조원(팀 B 멤버)에게도 마스킹
    const enemyMemberView = buildPostseasonView(state, ps, { viewerId: b[1], viewerRole: 'member', now: NOW });
    expect(enemyMemberView.series[0]!.lineups.find((lineup) => lineup.teamId === teamA.id)!.hidden).toBe(true);
    // 비로그인 조회자도 마스킹
    const anonView = buildPostseasonView(state, ps, { viewerId: null, viewerRole: null, now: NOW });
    expect(anonView.series[0]!.lineups.find((lineup) => lineup.teamId === teamA.id)!.hidden).toBe(true);
    // 클랜원이지만 어느 조에도 속하지 않은 조회자도 마스킹
    const outsiderView = buildPostseasonView(state, ps, { viewerId: 'outsider', viewerRole: 'member', now: NOW });
    expect(outsiderView.series[0]!.lineups.find((lineup) => lineup.teamId === teamA.id)!.hidden).toBe(true);

    // 제출한 본인 팀 조장·멤버와 관리자는 볼 수 있다
    const ownCaptainView = buildPostseasonView(state, ps, { viewerId: a[0], viewerRole: 'member', now: NOW });
    const ownCaptainLineup = ownCaptainView.series[0]!.lineups.find((lineup) => lineup.teamId === teamA.id)!;
    expect(ownCaptainLineup).toMatchObject({ submitted: true, hidden: false, isRevealed: false });
    expect(ownCaptainLineup.sets[0]!.playerNames).toHaveLength(2);
    const ownMemberView = buildPostseasonView(state, ps, { viewerId: a[2], viewerRole: 'member', now: NOW });
    expect(ownMemberView.series[0]!.lineups.find((lineup) => lineup.teamId === teamA.id)!.hidden).toBe(false);
    const managerView = buildPostseasonView(state, ps, { viewerId: 'admin', viewerRole: 'leader', now: NOW });
    expect(managerView.series[0]!.lineups.find((lineup) => lineup.teamId === teamA.id)!.hidden).toBe(false);
    expect(managerView.series[0]!.lineups.find((lineup) => lineup.teamId === teamA.id)!.sets[0]!.playerNames).toHaveLength(2);
  });

  it('양 팀이 모두 제출하면 revealedAt 이 기록되고 isRevealed = true 로 양 팀 전체가 공개된다', () => {
    const { state, ps, series, teamA, teamB, a, b } = setup();
    submitPostseasonLineup(
      state,
      ps,
      series.id,
      a[0]!,
      { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [a[0]!, a[1]!] }] },
      NOW,
    );
    const later = '2026-12-27T09:30:00.000Z';
    submitPostseasonLineup(
      state,
      ps,
      series.id,
      b[0]!,
      { teamId: teamB.id, sets: [{ setNumber: 1, playerIds: [b[0]!, b[1]!] }] },
      later,
    );
    expect(series.revealedAt).toBe(later);
    expect(series.status).toBe('IN_PROGRESS');

    const enemyView = buildPostseasonView(state, ps, { viewerId: b[0], viewerRole: 'member', now: NOW });
    const enemySeries = enemyView.series[0]!;
    expect(enemySeries.isRevealed).toBe(true);
    expect(enemySeries.revealedAt).toBe(later);
    const lineupA = enemySeries.lineups.find((lineup) => lineup.teamId === teamA.id)!;
    expect(lineupA).toMatchObject({ submitted: true, hidden: false, isRevealed: true });
    expect(lineupA.sets[0]!.playerNames).toHaveLength(2);
    expect(enemySeries.lineups.every((lineup) => !lineup.hidden && lineup.isRevealed && lineup.sets.length > 0)).toBe(true);

    // 공개 후 엔트리를 수정해도 공개 상태는 유지된다
    submitPostseasonLineup(
      state,
      ps,
      series.id,
      a[0]!,
      { teamId: teamA.id, sets: [{ setNumber: 1, playerIds: [a[2]!, a[3]!] }] },
      '2026-12-27T10:00:00.000Z',
    );
    expect(series.revealedAt).toBe(later);
    const enemyAfter = buildPostseasonView(state, ps, { viewerId: b[0], viewerRole: 'member', now: NOW });
    expect(enemyAfter.series[0]!.isRevealed).toBe(true);
    expect(enemyAfter.series[0]!.lineups.find((lineup) => lineup.teamId === teamA.id)!.sets[0]!.playerNames).toHaveLength(2);
  });
});

describe('포스트시즌 베네핏/패널티 세트 추첨 — 사다리타기 / 핀볼 (시드 결정성·재현성)', () => {
  function setupWithModifiers(teamCount = 3, rules?: Partial<LeagueRules>) {
    const state = makeLeague(teamCount, 2, { rules });
    finishSchedule(state);
    const ps = startPostseason(state, 'admin', NOW, { minGamesForPostseason: 0, rng: createSeededRng(3) });
    return { state, ps, series: ps.series[0]!, modifiers: ps.modifiers! };
  }

  it('사다리타기: 같은 시드·같은 방식이면 항상 같은 가로줄·경로·당첨 세트가 나온다', () => {
    const { series, modifiers } = setupWithModifiers(3);
    const first = generateBenefitDraw(series, modifiers, 'ladder', 'trickfour2026');
    const second = generateBenefitDraw(series, modifiers, 'ladder', 'trickfour2026');
    expect(second).toEqual(first);
    expect(first).toMatchObject({ method: 'ladder', seed: 'trickfour2026', seriesId: series.id, slots: series.regularSets });
    expect(first.ladderData).not.toBeNull();
    expect(first.pinballData).toBeNull();
    const ladder = first.ladderData!;
    expect(ladder.slots).toBe(series.regularSets);
    expect(ladder.slotLabels).toEqual(Array.from({ length: series.regularSets }, (_, i) => i + 1));
    expect(ladder.rows).toBeGreaterThanOrEqual(5);
    expect(ladder.rungs.length).toBeGreaterThan(0);

    const benefitTeam = first.teams.find((team) => team.rank === 1)!;
    const penaltyTeam = first.teams.find((team) => team.rank === 3)!;
    expect(benefitTeam.benefitSetNumbers).toHaveLength(2);
    expect(new Set(benefitTeam.benefitSetNumbers).size).toBe(2);
    expect(penaltyTeam.penaltySetNumbers).toHaveLength(3);
    expect(new Set(penaltyTeam.penaltySetNumbers).size).toBe(3);
    for (const team of first.teams) {
      for (const n of [...team.benefitSetNumbers, ...team.penaltySetNumbers]) {
        expect(n).toBeGreaterThanOrEqual(1);
        expect(n).toBeLessThanOrEqual(series.regularSets);
      }
    }
    // 경로: 2(1등조 베네핏) + 3(3등조 패널티) = 5개, 각 경로의 도착 세트가 팀 결과와 일치
    expect(ladder.paths).toHaveLength(5);
    for (const path of ladder.paths) {
      const team = first.teams.find((entry) => entry.teamId === path.teamId)!;
      const bucket = path.kind === 'benefit' ? team.benefitSetNumbers : team.penaltySetNumbers;
      expect(bucket).toContain(path.setNumber);
      expect(path.setNumber).toBe(path.endCol + 1);
    }
    // 시드가 다르면 결과도 달라진다 (고정 시드 두 개 비교)
    const other = generateBenefitDraw(series, modifiers, 'ladder', 'another-seed');
    expect(other.seed).toBe('another-seed');
    expect(
      JSON.stringify(other.teams) !== JSON.stringify(first.teams) || other.ladderData!.rungs.length !== ladder.rungs.length,
    ).toBe(true);
  });

  it('핀볼: 같은 시드면 같은 핀 배치·바운스 경로·당첨 세트, 경로는 핀을 거쳐 하단 슬롯으로 떨어진다', () => {
    const { series, modifiers } = setupWithModifiers(3);
    const first = generateBenefitDraw(series, modifiers, 'pinball', 'seed-42');
    const second = generateBenefitDraw(series, modifiers, 'pinball', 'seed-42');
    expect(second).toEqual(first);
    expect(first.pinballData).not.toBeNull();
    expect(first.ladderData).toBeNull();
    const pinball = first.pinballData!;
    expect(pinball.slots).toBe(series.regularSets);
    expect(pinball.pegs).toHaveLength(pinball.slots * pinball.rows);
    expect(pinball.paths).toHaveLength(5);
    for (const path of pinball.paths) {
      expect(path.points.length).toBe(pinball.rows + 2);
      expect(path.points[0]!.y).toBe(0);
      expect(path.points[path.points.length - 1]!.y).toBe(1);
      for (const point of path.points) {
        expect(point.x).toBeGreaterThanOrEqual(0);
        expect(point.x).toBeLessThanOrEqual(1);
      }
      expect(path.setNumber).toBe(path.endCol + 1);
    }
    const benefitTeam = first.teams.find((team) => team.rank === 1)!;
    expect(benefitTeam.benefitSetNumbers).toHaveLength(2);
    expect(new Set(benefitTeam.benefitSetNumbers).size).toBe(2);
    expect(first.teams.find((team) => team.rank === 3)!.penaltySetNumbers).toHaveLength(3);
    // 사다리와 핀볼은 같은 시드라도 방식이 다르면 다른 결과를 낸다
    const ladder = generateBenefitDraw(series, modifiers, 'ladder', 'seed-42');
    expect(ladder.method).toBe('ladder');
  });

  it('2등조-3등조 규정 승점 차 100점당 3등조 패널티 세트가 +1개 (랭킹 규정 연동)', () => {
    const { series, modifiers } = setupWithModifiers(3, { winPoints: 200, drawPoints: 100, lossPoints: 0 });
    expect(modifiers.extraPenaltyGamesForGap).toBe(2);
    const draw = generateBenefitDraw(series, modifiers, 'ladder', 'gap-test');
    expect(draw.teams.find((team) => team.rank === 3)!.penaltySetNumbers).toHaveLength(5);
  });

  it('drawPostseasonBenefit: 결과를 modifiers.draw·series 에 시드와 함께 저장하고 재생(replay) 검증이 일치한다', () => {
    const { state, ps, series, modifiers } = setupWithModifiers(3);
    const saved = drawPostseasonBenefit(state, ps, series.id, { method: 'ladder', seed: 'Replay-Seed' }, 'admin', NOW);
    expect(saved.draw).not.toBeNull();
    const draw = saved.draw!;
    expect(draw).toMatchObject({
      method: 'ladder',
      seed: 'replay-seed',
      seriesId: series.id,
      drawnBy: 'admin',
      drawnAt: NOW,
    });
    expect(series.drawMethod).toBe('ladder');
    expect(series.drawSeed).toBe('replay-seed');
    expect(series.drawResult).toEqual(draw);
    expect(draw.ladderData).not.toBeNull();

    // 추첨된 세트 번호가 modifiers.teams 에 반영된다
    const benefitTeam = draw.teams.find((team) => team.rank === 1)!;
    expect(modifiers.teams.find((team) => team.rank === 1)!.benefitSetNumbers).toEqual(benefitTeam.benefitSetNumbers);
    const penaltyTeam = draw.teams.find((team) => team.rank === 3)!;
    expect(modifiers.teams.find((team) => team.rank === 3)!.penaltySetNumbers).toEqual(penaltyTeam.penaltySetNumbers);

    // 같은 시드로 다시 생성하면 저장된 사다리·당첨 세트와 완전히 같다 (누구나 재생 검증)
    const replayed = generateBenefitDraw(series, modifiers, 'ladder', draw.seed);
    expect(replayed.ladderData).toEqual(draw.ladderData);
    expect(replayed.teams).toEqual(draw.teams);
    expect(replayed.seed).toBe(draw.seed);

    // 시드를 생략하면 16자리 hex 시드가 자동 생성되어 저장된다
    const auto = drawPostseasonBenefit(state, ps, series.id, { method: 'pinball' }, 'admin', NOW);
    expect(auto.draw!.method).toBe('pinball');
    expect(auto.draw!.seed).toMatch(/^[0-9a-f]{16}$/);
    expect(auto.draw!.pinballData).not.toBeNull();
    expect(series.drawMethod).toBe('pinball');

    // 잘못된 방식·시드는 INVALID_INPUT
    expectLeagueError(() => drawPostseasonBenefit(state, ps, series.id, { method: 'roulette' }, 'admin', NOW), 'INVALID_INPUT');
    expectLeagueError(
      () => drawPostseasonBenefit(state, ps, series.id, { method: 'ladder', seed: '한글 시드' }, 'admin', NOW),
      'INVALID_INPUT',
    );
    expectLeagueError(() => drawPostseasonBenefit(state, ps, 'nope', { method: 'ladder' }, 'admin', NOW), 'SERIES_NOT_FOUND');
  });

  it('추첨 → 결과 확정 적용하면 추첨된 세트에 ±100점이 반영되고, 이미 적용된 상태에서 다시 추첨하면 소급 재계산된다', () => {
    const { state, ps, series } = setupWithModifiers(3);
    // 3개 조: 준결승은 2위 vs 3위 (teamB = 3위 조)
    expect(series.teamBRank).toBe(3);
    const draw = drawPostseasonBenefit(state, ps, series.id, { method: 'pinball', seed: 'apply-test' }, 'admin', NOW).draw!;
    const penaltySets = draw.teams.find((team) => team.rank === 3)!.penaltySetNumbers;
    const targetSet = penaltySets[0]!;

    applyPostseasonModifiers(state, ps, series.id, { applied: true }, 'admin', NOW);
    expect(ps.modifiers!.applied).toBe(true);

    // 3등조 패널티 세트는 100 : 100 동점이어도 -100 → 상대 조 승
    recordPostseasonSetResult(state, ps, series.id, targetSet, { scoreA: 100, scoreB: 100 }, 'admin', NOW);
    const set = series.sets.find((entry) => entry.setNumber === targetSet)!;
    expect(set.modifierAdjustmentB).toBe(-100);
    expect(set.effectiveScoreA).toBe(100);
    expect(set.effectiveScoreB).toBe(0);
    expect(set.winnerTeamId).toBe(series.teamAId);

    // 다른 시드로 다시 추첨 → 적용 중이면 세트 보정이 소급 재계산된다
    const redraw = drawPostseasonBenefit(state, ps, series.id, { method: 'ladder', seed: 'redraw-seed' }, 'admin', NOW).draw!;
    const newPenaltySets = redraw.teams.find((team) => team.rank === 3)!.penaltySetNumbers;
    expect(ps.modifiers!.applied).toBe(true);
    expect(ps.modifiers!.draw!.seed).toBe('redraw-seed');
    const recomputed = series.sets.find((entry) => entry.setNumber === targetSet)!;
    expect(recomputed.modifierAdjustmentB).toBe(newPenaltySets.includes(targetSet) ? -100 : 0);

    // 뷰에 추첨 결과가 노출된다
    const view = buildPostseasonView(state, ps, { viewerId: 'p1', viewerRole: 'member', now: NOW });
    expect(view.modifiers!.draw!.seed).toBe('redraw-seed');
    expect(view.modifiers!.draw!.ladderData).not.toBeNull();
    expect(view.series[0]!.drawMethod).toBe('ladder');
    expect(view.series[0]!.drawSeed).toBe('redraw-seed');
  });
});
