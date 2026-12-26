/**
 * 팀전 Elo 레이팅 계산 (트릭포 랭크전용)
 *
 * - 4인 2:2 팀전이므로 "내 레이팅 vs 상대 팀 평균 레이팅"으로 개인별 기대 승률을 계산한다.
 * - 신규(배치) 플레이어는 더 큰 K(기본 64)를 사용해 빠르게 실력 구간을 찾아간다.
 * - 팀 승패는 동일하게 반영되며, 무승부(양 팀 1000점 동시 도달 동점 등)는 0.5로 처리한다.
 */

export interface PlayerRating {
  rating: number;
  gamesPlayed: number;
}

export interface EloConfig {
  k: number;
  provisionalK: number;
  provisionalGames: number;
  divisor: number;
  minRating: number;
  rounding: 'round' | 'floor' | 'none';
}

export const INITIAL_RATING = 1200;
export const MIN_RATING = 100;

export const DEFAULT_ELO_CONFIG: EloConfig = {
  k: 32,
  provisionalK: 64,
  provisionalGames: 10,
  divisor: 400,
  minRating: MIN_RATING,
  rounding: 'round',
};

/** 기대 승률 E = 1 / (1 + 10^((R_opp - R_me) / divisor)) */
export function expectedScore(playerRating: number, opponentAvgRating: number, divisor = 400): number {
  return 1 / (1 + 10 ** ((opponentAvgRating - playerRating) / divisor));
}

export function kFactorFor(player: PlayerRating, config: Pick<EloConfig, 'k' | 'provisionalK' | 'provisionalGames'> = DEFAULT_ELO_CONFIG): number {
  return player.gamesPlayed < config.provisionalGames ? config.provisionalK : config.k;
}

export type MatchWinner = 'TEAM_A' | 'TEAM_B' | 'DRAW';

export interface TeamEloInput {
  teamA: [PlayerRating, PlayerRating];
  teamB: [PlayerRating, PlayerRating];
  winner: MatchWinner;
  config?: Partial<EloConfig>;
}

export interface TeamEloResult {
  teamA: [PlayerRating, PlayerRating];
  teamB: [PlayerRating, PlayerRating];
  deltas: {
    teamA: [number, number];
    teamB: [number, number];
  };
}

function applyRounding(value: number, rounding: EloConfig['rounding']): number {
  if (rounding === 'round') return Math.round(value);
  if (rounding === 'floor') return Math.floor(value);
  return value;
}

export function applyTeamElo(input: TeamEloInput): TeamEloResult {
  const config: EloConfig = { ...DEFAULT_ELO_CONFIG, ...(input.config ?? {}) };
  const avgA = (input.teamA[0].rating + input.teamA[1].rating) / 2;
  const avgB = (input.teamB[0].rating + input.teamB[1].rating) / 2;
  const scoreA = input.winner === 'TEAM_A' ? 1 : input.winner === 'TEAM_B' ? 0 : 0.5;
  const scoreB = 1 - scoreA;

  const updatePlayer = (player: PlayerRating, opponentAvg: number, score: number): [PlayerRating, number] => {
    const expected = expectedScore(player.rating, opponentAvg, config.divisor);
    const k = kFactorFor(player, config);
    const delta = applyRounding(k * (score - expected), config.rounding);
    const rating = Math.max(config.minRating, Math.round(player.rating + delta));
    return [{ rating, gamesPlayed: player.gamesPlayed + 1 }, rating - player.rating];
  };

  const [a0, dA0] = updatePlayer(input.teamA[0], avgB, scoreA);
  const [a1, dA1] = updatePlayer(input.teamA[1], avgB, scoreA);
  const [b0, dB0] = updatePlayer(input.teamB[0], avgA, scoreB);
  const [b1, dB1] = updatePlayer(input.teamB[1], avgA, scoreB);

  return {
    teamA: [a0, a1],
    teamB: [b0, b1],
    deltas: {
      teamA: [dA0, dA1],
      teamB: [dB0, dB1],
    },
  };
}

/**
 * 매치메이킹 큐 허용 레이팅 폭 (대기 시간에 따라 점점 넓힘).
 * 예: 기본 100, 대기 1초마다 +10, 최대 600.
 */
export function matchmakingTolerance(
  waitedSeconds: number,
  options: { base?: number; growthPerSecond?: number; max?: number } = {},
): number {
  const base = options.base ?? 100;
  const growth = options.growthPerSecond ?? 10;
  const max = options.max ?? 600;
  const waited = Math.max(0, waitedSeconds);
  return Math.min(max, base + Math.floor(waited * growth));
}
