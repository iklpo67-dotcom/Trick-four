/**
 * 5단계 — 클랜/내전 리그 화면 렌더 스모크 + BottomNav 클랜 탭 + 오프라인 안내
 * (react-dom/server + react-native-web, 실제 상태는 appController.store 로 설정)
 */

import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));

vi.mock('expo-clipboard', () => ({
  setStringAsync: async () => true,
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  SafeAreaProvider: ({ children }: { children: ReactNode }) => children,
}));

import { BottomNav } from '../src/components/BottomNav';
import { ClanScreen } from '../src/screens/ClanScreen';
import { LeagueScreen } from '../src/screens/LeagueScreen';
import { appController } from '../src/state/appController';
import { createInitialState } from '../src/state/appState';
import { DEMO_ME_ID } from '../src/state/localClanDemo';

async function resetToOfflineClan(): Promise<void> {
  const base = createInitialState('');
  appController.store.setState({ ...base, hydrated: true, route: 'clan' });
}

beforeAll(() => {
  const g = globalThis as { __DEV__?: boolean };
  g.__DEV__ = false;
});

afterEach(async () => {
  await resetToOfflineClan();
});

describe('BottomNav — 클랜 탭 포함 4개 탭', () => {
  it('홈 · 랭킹 · 클랜 · 설정 탭을 렌더하고 클랜 탭이 활성 상태를 표시한다', () => {
    const html = renderToStaticMarkup(<BottomNav active="clan" />);
    expect(html).toContain('홈');
    expect(html).toContain('랭킹');
    expect(html).toContain('클랜');
    expect(html).toContain('설정');
    expect(html).toContain('🛡️');
    // 클랜 탭이 활성(선택) 스타일이 적용되고, 비활성 탭과 구분된다
    const homeTab = html.split('aria-label="홈"')[1]?.split('aria-label="랭킹"')[0] ?? '';
    const clanTab = html.split('aria-label="클랜"')[1]?.split('aria-label="설정"')[0] ?? '';
    expect(clanTab).toContain('r-backgroundColor-5d7v52');
    expect(homeTab).not.toContain('r-backgroundColor-5d7v52');
  });
});

describe('ClanScreen — 오프라인 체험 안내', () => {
  it('서버 미설정이면 체험 모드 안내와 시작 버튼을 보여 준다', () => {
    const html = renderToStaticMarkup(<ClanScreen />);
    expect(html).toContain('클랜');
    expect(html).toContain('클랜 · 드래프트 내전 리그 체험');
    expect(html).toContain('클랜·드래프트 체험 모드 시작');
    expect(html).toContain('샘플 멤버 8명');
    expect(html).toContain('팀당 인원 상한 없음');
    expect(html).toContain('진행 중 새 클랜원 추가');
  });
});

describe('ClanScreen / LeagueScreen — 체험 모드 흐름 렌더', () => {
  it('체험 모드 클랜 화면: 클랜 정보·초대 코드·가입 신청·멤버 8명·리그 카드', () => {
    appController.startClanDemo();
    const html = renderToStaticMarkup(<ClanScreen />);
    expect(html).toContain('클랜·드래프트 체험 모드');
    expect(html).toContain('전기 실무 클랜');
    expect(html).toContain('DEMO');
    expect(html).toContain('DEMO24');
    expect(html).toContain('가입 신청 (1)');
    expect(html).toContain('현장신입');
    expect(html).toContain('클랜원 (8)');
    expect(html).toContain('길현(나)');
    expect(html).toContain('클랜장');
    expect(html).toContain('내전 리그 (1)');
    expect(html).toContain('12월 전기인 내전 리그 (체험)');
    expect(html).toContain('모집 중');
    expect(html).toContain('새 클랜원 추가 비허용');
  });

  it('리그 모집 중 화면: 참가 8명·조장 0/3·시작 버튼 비활성', async () => {
    appController.startClanDemo();
    const leagueId = appController.store.getState().clan.detail!.leagues[0]!.id;
    await appController.openLeague(leagueId);
    const html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('모집 중');
    expect(html).toContain('참가 신청 (8명)');
    expect(html).toContain('조장 선정 (0/3)');
    expect(html).toContain('3명 더 지정 필요');
    expect(html).toContain('조장 3명을 지정하면 시작');
    expect(html).toContain('스네이크 드래프트');
    expect(html).toContain('진행 중 새 클랜원 추가: 비허용');
  });

  it('드래프트 화면: 현재 차례 배너·순서 칩·남은 풀·팀 로스터', async () => {
    appController.startClanDemo();
    const leagueId = appController.store.getState().clan.detail!.leagues[0]!.id;
    await appController.openLeague(leagueId);
    await appController.setLeagueCaptain(DEMO_ME_ID, true);
    await appController.setLeagueCaptain('demo-m2', true);
    await appController.setLeagueCaptain('demo-m3', true);
    await appController.startLeagueDraft();
    const html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('지금은 길현(나) 팀 차례');
    expect(html).toContain('픽 #1/5');
    expect(html).toContain('드래프트 순서');
    expect(html).toContain('남은 선수 풀 (5명)');
    expect(html).toContain('지명 →');
    expect(html).toContain('실시간 팀 로스터 (3명 배정 · 인원 제한 없음)');
    expect(html).toContain('길현(나) 팀');
  });

  it('진행 중 화면(6단계): 자동 매칭·개인 승점·도감·규정/포스트시즌 카드와 자동 매칭 경기 결과 입력 버튼', async () => {
    appController.startClanDemo();
    const leagueId = appController.store.getState().clan.detail!.leagues[0]!.id;
    await appController.openLeague(leagueId);
    await appController.setLeagueCaptain(DEMO_ME_ID, true);
    await appController.setLeagueCaptain('demo-m2', true);
    await appController.setLeagueCaptain('demo-m3', true);
    await appController.startLeagueDraft();
    let league = appController.store.getState().clan.league!;
    let guard = 0;
    while (league.status === 'DRAFTING') {
      await appController.draftLeaguePick(league.draft.pool[0]!.userId);
      league = appController.store.getState().clan.league!;
      guard += 1;
      if (guard > 20) throw new Error('draft runaway');
    }

    let html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('🤝 자동 2:2 페어 매칭');
    expect(html).toContain('혼자 대기');
    expect(html).toContain('2인 페어 대기');
    expect(html).toContain('도감 경기 태그');
    expect(html).toContain('선대기 기준 15분');
    expect(html).toContain('내 개인 판수');
    expect(html).toContain('/80판');
    expect(html).toContain('도감 진행도');
    expect(html).toContain('오늘 깐부(파트너) 잔여 횟수');
    expect(html).toContain('/2회');
    expect(html).toContain('현재 선대기 큐 현황');
    expect(html).toContain('🏅 개인 승점·도감 현황');
    expect(html).toContain('조별 규정 승점 합산');
    expect(html).toContain('📜 규정');
    expect(html).toContain('포스트시즌');
    expect(html).toContain('포스트시즌 자동 포맷 · 참가 8명');
    expect(html).toContain('커스텀/모집 중 안내');
    expect(html).toContain('도감 완성 +10점');
    expect(html).toContain('패교 중 선스티 금지');
    expect(html).toContain('욕설 / 사칭 / 화공(화력 공격)·마이크 / 개인톡 깐부 금지');

    const joined = await appController.joinLeagueQueue({ mode: 'solo', isDexMatch: true });
    expect(joined).toBe(true);
    html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('자동 매칭으로 성사된 경기 (1)');
    expect(html).toContain('도감');
    expect(html).toContain('결과 입력');
    expect(html).toContain('길현(나)');
  });

  it('ClanScreen 명예의 전당: 체험 모드 예시 기록(회차·우승 조·조장·MVP·승점왕·조원·기록일)과 등록 버튼', () => {
    appController.startClanDemo();
    const html = renderToStaticMarkup(<ClanScreen />);
    expect(html).toContain('🏆 명예의 전당 (2)');
    expect(html).toContain('34회 · 계전기 조');
    expect(html).toContain('우승 조장 · 계전기박사');
    expect(html).toContain('MVP · 배선장인 · 승점왕 · 길현(나) (39점)');
    expect(html).toContain('조원 · 계전기박사 · 배선장인 · 길현(나)');
    expect(html).toContain('기록일');
    expect(html).toContain('명예의 전당 등록');
  });

  it('진행 중 화면: 순위표·대진표·결과 입력·새 클랜원 추가 비허용 → 허용 토글', async () => {
    appController.startClanDemo();
    const leagueId = appController.store.getState().clan.detail!.leagues[0]!.id;
    await appController.openLeague(leagueId);
    await appController.setLeagueCaptain(DEMO_ME_ID, true);
    await appController.setLeagueCaptain('demo-m2', true);
    await appController.setLeagueCaptain('demo-m3', true);
    await appController.startLeagueDraft();
    let league = appController.store.getState().clan.league!;
    let guard = 0;
    while (league.status === 'DRAFTING') {
      await appController.draftLeaguePick(league.draft.pool[0]!.userId);
      league = appController.store.getState().clan.league!;
      guard += 1;
      if (guard > 20) throw new Error('draft runaway');
    }
    await appController.recordLeagueMatchResult(league.matches[0]!.id, 100, 80);

    let html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('진행 중');
    expect(html).toContain('🏁 팀 순위표');
    expect(html).toContain('대진표 (1/3)');
    expect(html).toContain('라운드 1');
    expect(html).toContain('100');
    expect(html).toContain('결과 입력');
    expect(html).toContain('결과 수정');
    expect(html).toContain('팀 로스터 (인원 제한 없음)');
    expect(html).toContain('새 클랜원 추가 비허용');
    expect(html).not.toContain('허용됨 —');

    await appController.setAllowMidLeagueJoin(true);
    html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('허용됨 —');
    expect(html).toContain('클랜원 추가');

    // 종료 후 우승 배너·수정 불가 안내
    await appController.completeLeague();
    html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('종료');
    expect(html).toContain('종료된 리그입니다');
    expect(html).not.toContain('리그 조기 종료');
  });
});

describe('LeagueScreen 7단계 — 🔥 포스트시즌 (엔트리·스코어보드·베네핏/패널티·화공 필수)', () => {
  async function completeDemoLeague() {
    appController.startClanDemo();
    const leagueId = appController.store.getState().clan.detail!.leagues[0]!.id;
    await appController.openLeague(leagueId);
    await appController.setLeagueCaptain(DEMO_ME_ID, true);
    await appController.setLeagueCaptain('demo-m2', true);
    await appController.setLeagueCaptain('demo-m3', true);
    await appController.startLeagueDraft();
    let league = appController.store.getState().clan.league!;
    let guard = 0;
    while (league.status === 'DRAFTING') {
      await appController.draftLeaguePick(league.draft.pool[0]!.userId);
      league = appController.store.getState().clan.league!;
      guard += 1;
      if (guard > 20) throw new Error('draft runaway');
    }
    const slotOf = new Map(league.teams.map((team) => [team.id, team.slot]));
    for (const match of league.matches) {
      const aWins = (slotOf.get(match.teamAId) ?? 0) < (slotOf.get(match.teamBId) ?? 0);
      await appController.recordLeagueMatchResult(match.id, aWins ? 100 : 60, aWins ? 60 : 100);
    }
    return appController.store.getState().clan.league!;
  }

  it('리그 종료 후 포스트시즌 시작 전: 🔥 포스트시즌 카드·화공 필수·최소 출전 7판 자격 현황·포스트시즌 시작 버튼', async () => {
    await completeDemoLeague();
    const html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('🔥 포스트시즌');
    expect(html).toContain('포스트시즌 시작');
    expect(html).toContain('포스트시즌 자동 포맷 · 참가 8명');
    expect(html).toContain('커스텀 5판 3선');
    expect(html).toContain('화공');
    expect(html).toContain('필수');
    expect(html).toContain('최소 출전 7판 자격');
    expect(html).toContain('최소 출전 자격 현황 (0/8명');
    expect(html).toContain('기준 7판');
    expect(html).toContain('⚠️');
    expect(html).toContain('(2판)');
  });

  it('시작 후: 시리즈 스코어보드·엔트리 선별·세트 결과(지각/보정)·순위별 베네핏/패널티 카드·우승 확정', async () => {
    const league = await completeDemoLeague();
    const [team0, team1, team2] = league.teams;
    expect(await appController.startPostseason({ minGamesForPostseason: 0 })).toBe(true);
    let postseason = appController.store.getState().clan.postseason!;
    const semi = postseason.series[0]!;
    expect(semi.teamAId).toBe(team1!.id);
    expect(semi.teamBId).toBe(team2!.id);

    let html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('🔥 포스트시즌');
    expect(html).toContain('진행 중');
    expect(html).toContain('포스트시즌 준결승 · 준결승');
    expect(html).toContain('불꽃전기 팀 0 : 0 배선장인 팀 (커스텀 5판 3선)');
    expect(html).toContain('선승 3');
    expect(html).toContain('엔트리 선별');
    expect(html).toContain('엔트리 미제출');
    expect(html).toContain('결과 입력');
    expect(html).toContain('🎯 최소 출전 자격 현황 (기준 0판)');
    expect(html).toContain('자격 충족 (2판)');
    expect(html).toContain('🎁 순위별 베네핏/패널티');
    expect(html).toContain('확인·적용');
    expect(html).toContain('🥇 1등조');
    expect(html).toContain('2개 조합 금지');
    expect(html).toContain('랜덤 2게임 +100점');
    expect(html).toContain('🥉 3등조');
    expect(html).toContain('랜덤 3게임 -100점');

    // 조장 엔트리 제출 (관리자 대리) — 세트 1: 배선장인 + 계전기박사
    expect(
      await appController.submitPostseasonLineup(semi.id, {
        teamId: team2!.id,
        sets: [{ setNumber: 1, playerIds: ['demo-m3', 'demo-m6'] }],
      }),
    ).toBe(true);
    html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('엔트리 제출됨');
    expect(html).toContain('엔트리 수정');
    expect(html).toContain('세트 1: 배선장인 + 계전기박사');
    expect(html).toContain('제출: 길현(나) (관리자 대리)');

    // 세트 결과: 5분 지각 -100점 (팀 A 지각) → 60-100 = -40 : 100 → 팀 B 승
    expect(
      await appController.recordPostseasonSetResult(semi.id, 1, {
        scoreA: 60,
        scoreB: 100,
        lateMinutes: 5,
        lateTeamId: team1!.id,
      }),
    ).toBe(true);
    html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('불꽃전기 팀 0 : 1 배선장인 팀 (커스텀 5판 3선)');
    expect(html).toContain('-40 : 100');
    expect(html).toContain('5분 지각 -100점');
    expect(html).toContain('배선장인 팀 승');
    expect(html).toContain('수정');

    // 베네핏/패널티 적용 → 적용됨 표시 (난수 초안 대신 세트 결과가 고정되도록 명시 적용)
    expect(
      await appController.applyPostseasonModifiers(semi.id, {
        applied: true,
        teams: [
          { teamId: team0!.id, benefitSetNumbers: [2], benefitPoints: 100 },
          { teamId: team1!.id, benefitSetNumbers: [], penaltySetNumbers: [], allGamesPenalty: 0 },
          { teamId: team2!.id, benefitSetNumbers: [], penaltySetNumbers: [], allGamesPenalty: 0 },
        ],
      }),
    ).toBe(true);
    html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('적용됨 — 세트 결과에 베네핏/패널티가 자동 반영됩니다.');
    expect(html).toContain('확인·수정');

    // 준결승 마무리 (팀 B 3승) → 결승 자동 생성 → 결승 (팀 A 3승) → 포스트시즌 우승
    await appController.recordPostseasonSetResult(semi.id, 2, { scoreA: 10, scoreB: 1000 });
    await appController.recordPostseasonSetResult(semi.id, 3, { scoreA: 10, scoreB: 1000 });
    postseason = appController.store.getState().clan.postseason!;
    expect(postseason.series).toHaveLength(2);
    const final = postseason.series[1]!;
    expect(final.teamAId).toBe(team0!.id);
    expect(final.teamBId).toBe(team2!.id);
    await appController.recordPostseasonSetResult(final.id, 1, { scoreA: 1000, scoreB: 10 });
    await appController.recordPostseasonSetResult(final.id, 2, { scoreA: 1000, scoreB: 10 });
    await appController.recordPostseasonSetResult(final.id, 3, { scoreA: 1000, scoreB: 10 });
    postseason = appController.store.getState().clan.postseason!;
    expect(postseason.status).toBe('COMPLETED');
    expect(postseason.championTeamName).toBe('길현(나) 팀');

    html = renderToStaticMarkup(<LeagueScreen />);
    expect(html).toContain('🏆 포스트시즌 우승: 길현(나) 팀');
    expect(html).toContain('포스트시즌 결승 · 결승');
    expect(html).toContain('🏆 시리즈 우승: 길현(나) 팀');
    expect(html).toContain('길현(나) 팀 3 : 0 배선장인 팀 (커스텀 5판 3선)');
  });
});
