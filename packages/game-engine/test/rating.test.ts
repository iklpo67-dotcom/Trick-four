import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ELO_CONFIG,
  INITIAL_RATING,
  applyTeamElo,
  expectedScore,
  kFactorFor,
  matchmakingTolerance,
  type PlayerRating,
} from '../src';

const established = (rating: number): PlayerRating => ({ rating, gamesPlayed: DEFAULT_ELO_CONFIG.provisionalGames });
const rookie = (rating: number): PlayerRating => ({ rating, gamesPlayed: 0 });

describe('Elo 기대 승률/ K-factor', () => {
  it('같은 레이팅이면 기대 승률 0.5', () => {
    expect(expectedScore(1200, 1200)).toBeCloseTo(0.5, 10);
    expect(INITIAL_RATING).toBe(1200);
  });

  it('400점 우세면 기대 승률 ≈ 0.909', () => {
    expect(expectedScore(1600, 1200)).toBeCloseTo(10 / 11, 5);
    expect(expectedScore(1200, 1600)).toBeCloseTo(1 / 11, 5);
  });

  it('배치(<10판)는 K=64, 정규는 K=32', () => {
    expect(kFactorFor(rookie(1200))).toBe(64);
    expect(kFactorFor({ rating: 1200, gamesPlayed: 9 })).toBe(64);
    expect(kFactorFor(established(1200))).toBe(32);
  });
});

describe('applyTeamElo — 4인 2:2 팀전', () => {
  it('동일 레이팅 정규 플레이어: 승리 팀 +16, 패배 팀 -16', () => {
    const result = applyTeamElo({
      teamA: [established(1200), established(1200)],
      teamB: [established(1200), established(1200)],
      winner: 'TEAM_A',
    });
    expect(result.deltas.teamA).toEqual([16, 16]);
    expect(result.deltas.teamB).toEqual([-16, -16]);
    expect(result.teamA.map((p) => p.rating)).toEqual([1216, 1216]);
    expect(result.teamB.map((p) => p.rating)).toEqual([1184, 1184]);
    expect(result.teamA[0].gamesPlayed).toBe(DEFAULT_ELO_CONFIG.provisionalGames + 1);
  });

  it('배치 플레이어(K=64)는 승리 시 +32', () => {
    const result = applyTeamElo({
      teamA: [rookie(1200), rookie(1200)],
      teamB: [rookie(1200), rookie(1200)],
      winner: 'TEAM_B',
    });
    expect(result.deltas.teamA).toEqual([-32, -32]);
    expect(result.deltas.teamB).toEqual([32, 32]);
  });

  it('업셋: 1000 vs 1400, 약체가 이기면 약체 +29, 강자 -29 (K=32)', () => {
    const result = applyTeamElo({
      teamA: [established(1000), established(1000)],
      teamB: [established(1400), established(1400)],
      winner: 'TEAM_A',
    });
    // E_A = 1/(1+10^(400/400)) = 0.0909 → delta = 32*(1-0.0909)=29.09 → 29
    expect(result.deltas.teamA).toEqual([29, 29]);
    expect(result.deltas.teamB).toEqual([-29, -29]);
  });

  it('무승부는 0.5점 처리 — 동점이면 변동 0, 약체는 소폭 상승', () => {
    const even = applyTeamElo({
      teamA: [established(1200), established(1200)],
      teamB: [established(1200), established(1200)],
      winner: 'DRAW',
    });
    expect(even.deltas.teamA).toEqual([0, 0]);
    expect(even.deltas.teamB).toEqual([0, 0]);

    const underdogDraw = applyTeamElo({
      teamA: [established(1000), established(1000)],
      teamB: [established(1400), established(1400)],
      winner: 'DRAW',
    });
    expect(underdogDraw.deltas.teamA[0]).toBeGreaterThan(0);
    expect(underdogDraw.deltas.teamB[0]).toBeLessThan(0);
  });

  it('최소 레이팅 아래로는 내려가지 않는다', () => {
    const result = applyTeamElo({
      teamA: [established(105), established(2000)],
      teamB: [established(300), established(300)],
      winner: 'TEAM_B',
    });
    // 105 vs 300: 기대 승률 ≈ 0.246 → delta ≈ -8 → 97 → 최소 100으로 보정, 실제 변동 -5
    expect(result.teamA[0].rating).toBe(DEFAULT_ELO_CONFIG.minRating);
    expect(result.deltas.teamA[0]).toBe(-5);
  });

  it('커스텀 설정을 부분 적용할 수 있다', () => {
    const result = applyTeamElo({
      teamA: [established(1200), established(1200)],
      teamB: [established(1200), established(1200)],
      winner: 'TEAM_A',
      config: { k: 16 },
    });
    expect(result.deltas.teamA).toEqual([8, 8]);
  });
});

describe('매치메이킹 허용 폭', () => {
  it('대기 시간이 길수록 완화되고 최대치에서 멈춘다', () => {
    expect(matchmakingTolerance(0)).toBe(100);
    expect(matchmakingTolerance(30)).toBe(400);
    expect(matchmakingTolerance(10_000)).toBe(600);
    expect(matchmakingTolerance(-5)).toBe(100);
  });
});
