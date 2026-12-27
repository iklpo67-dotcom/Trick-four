/**
 * 매치 정산 — 팀 Elo + 탈주/봇/보호 규칙 반영 (멱등)
 *
 * docs/ARCHITECTURE.md §8.2, §8.4, §8.5 규칙:
 *  - 랭크전(ranked)만 Elo 반영 (커스텀/캐주얼은 전적 기록만 남기고 MMR 변동 없음)
 *  - 봇은 레이팅이 없고(고정 1200으로 팀 평균 계산), 봇 포함 매치는 사람 변동 계수 ×0.5
 *  - 탈주자: 해당 매치 패배 처리 + 추가 감점(−10)
 *  - 같은 팀 팀원: 패배 시 MMR 감소 50% 완화(최소 −1), 승리 시 정상
 *  - 탈주 상대 팀: 승리 보상 상한 +16
 *  - match_id 기준 멱등: 두 번 정산해도 레이팅은 1회만 변동
 */

import {
  DEFAULT_ELO_CONFIG,
  type EloConfig,
  INITIAL_RATING,
  MIN_RATING,
  type PlayerRating,
  type Seat,
  type Team,
  applyTeamElo,
  expectedScore,
  kFactorFor,
  otherTeam,
  teamOf,
} from '@trickfour/game-engine';
import type {
  FinalizeOutcome,
  FinalizeSettlement,
  MatchPlayerRecord,
  MatchRecord,
  MatchStore,
  RatingEventRecord,
  RatingRecord,
} from './types.js';

export interface SettlementPolicy {
  elo: Partial<EloConfig>;
  /** 봇 포함 매치의 사람 MMR 변동 계수 */
  botMatchFactor: number;
  /** 탈주자 추가 감점 (양수 크기) */
  abandonPenalty: number;
  /** 탈주 발생 팀의 팀원 패배 시 감소 완화 계수 */
  teammateLossFactor: number;
  /** 탈주 상대 팀의 승리 보상 상한 */
  opponentWinCap: number;
  /** 봇 고정 레이팅 */
  botRating: number;
}

export const DEFAULT_SETTLEMENT_POLICY: SettlementPolicy = {
  elo: {},
  botMatchFactor: 0.5,
  abandonPenalty: 10,
  teammateLossFactor: 0.5,
  opponentWinCap: 16,
  botRating: INITIAL_RATING,
};

export interface SettlementInput {
  match: MatchRecord;
  /** 사람 플레이어의 현재 레이팅 (키: profileId) */
  ratings: ReadonlyMap<string, RatingRecord>;
  endedAt: string;
  finalizedAt: string;
  policy?: Partial<SettlementPolicy>;
}

function defaultRating(profileId: string): RatingRecord {
  return {
    profileId,
    mmr: INITIAL_RATING,
    gamesPlayed: 0,
    wins: 0,
    peakMmr: INITIAL_RATING,
    updatedAt: new Date(0).toISOString(),
  };
}

/** 매치 기록 → 정산안 계산 (저장소 변경 없음, 순수 함수) */
export function computeSettlement(input: SettlementInput): FinalizeSettlement {
  const policy: SettlementPolicy = {
    ...DEFAULT_SETTLEMENT_POLICY,
    ...(input.policy ?? {}),
    elo: { ...(input.policy?.elo ?? {}) },
  };
  const { match } = input;
  const eloConfig: EloConfig = { ...DEFAULT_ELO_CONFIG, ...policy.elo };
  const ranked = match.mode === 'ranked';

  const players: MatchPlayerRecord[] = match.players
    .map((p) => ({ ...p, mmrBefore: null, mmrAfter: null, mmrDelta: null }))
    .sort((a, b) => a.seat - b.seat);
  const events: Omit<RatingEventRecord, 'id'>[] = [];

  if (ranked) {
    const bySeat = new Map<Seat, MatchPlayerRecord>();
    for (const p of players) bySeat.set(p.seat, p);

    const ratingRecordFor = (seat: Seat): RatingRecord => {
      const p = bySeat.get(seat);
      if (!p || p.isBot || p.profileId === null) return defaultRating(`bot-${seat}`);
      return input.ratings.get(p.profileId) ?? defaultRating(p.profileId);
    };
    const playerRating = (seat: Seat): PlayerRating => {
      const record = ratingRecordFor(seat);
      const p = bySeat.get(seat);
      if (!p || p.isBot || p.profileId === null) {
        return { rating: policy.botRating, gamesPlayed: 0 };
      }
      return { rating: record.mmr, gamesPlayed: record.gamesPlayed };
    };

    const teamA: [PlayerRating, PlayerRating] = [playerRating(0), playerRating(2)];
    const teamB: [PlayerRating, PlayerRating] = [playerRating(1), playerRating(3)];
    const winner = match.winnerTeam === 0 ? 'TEAM_A' : match.winnerTeam === 1 ? 'TEAM_B' : 'DRAW';
    const elo = applyTeamElo({ teamA, teamB, winner, config: policy.elo });
    const baseDelta: Record<Seat, number> = {
      0: elo.deltas.teamA[0],
      1: elo.deltas.teamB[0],
      2: elo.deltas.teamA[1],
      3: elo.deltas.teamB[1],
    };

    const teamAvg = (team: Team): number => {
      const seats: [Seat, Seat] = team === 0 ? [0, 2] : [1, 3];
      return (playerRating(seats[0]).rating + playerRating(seats[1]).rating) / 2;
    };
    const abandonerSeats = players.filter((p) => !p.isBot && p.abandoned).map((p) => p.seat);

    for (const p of players) {
      if (p.isBot || p.profileId === null) continue;
      const current = ratingRecordFor(p.seat);
      const team = teamOf(p.seat);
      let delta = baseDelta[p.seat];

      const teamHasAbandoner = abandonerSeats.some((seat) => teamOf(seat) === team);
      const opponentHasAbandoner = abandonerSeats.some((seat) => teamOf(seat) !== team);

      if (p.abandoned) {
        // 탈주자 본인: 결과와 무관하게 패배 처리
        const oppAvg = teamAvg(otherTeam(team));
        const expected = expectedScore(current.mmr, oppAvg, eloConfig.divisor);
        const k = kFactorFor({ rating: current.mmr, gamesPlayed: current.gamesPlayed }, eloConfig);
        delta = Math.round(k * (0 - expected));
      } else if (teamHasAbandoner && match.winnerTeam !== team && delta < 0) {
        // 팀원 보호: 패배 감소 50% 완화 (최소 −1)
        delta = Math.min(-1, Math.round(delta * policy.teammateLossFactor));
      }

      if (!p.abandoned && opponentHasAbandoner && match.winnerTeam === team) {
        // 탈주 상대에게서 얻는 보상 상한
        delta = Math.min(delta, policy.opponentWinCap);
      }
      if (match.isBotMatch) {
        delta = Math.round(delta * policy.botMatchFactor);
      }
      if (p.abandoned) {
        delta -= policy.abandonPenalty;
      }

      const after = Math.max(eloConfig.minRating ?? MIN_RATING, current.mmr + delta);
      const finalDelta = after - current.mmr;
      p.mmrBefore = current.mmr;
      p.mmrAfter = after;
      p.mmrDelta = finalDelta;
      events.push({
        profileId: p.profileId,
        matchId: match.id,
        mode: match.mode,
        mmrBefore: current.mmr,
        mmrAfter: after,
        delta: finalDelta,
        createdAt: input.finalizedAt,
      });
    }
  }

  return {
    matchId: match.id,
    mode: match.mode,
    rulesetVersion: match.rulesetVersion,
    isBotMatch: match.isBotMatch,
    seedHash: match.seedHash,
    startedAt: match.startedAt,
    endedAt: input.endedAt,
    finalizedAt: input.finalizedAt,
    winnerTeam: match.winnerTeam,
    scoreTeam0: match.scoreTeam0,
    scoreTeam1: match.scoreTeam1,
    roundsPlayed: match.roundsPlayed,
    players,
    events,
  };
}

export interface FinalizeMatchInput {
  match: MatchRecord;
  endedAt: string;
  finalizedAt: string;
  policy?: Partial<SettlementPolicy>;
}

/**
 * 저장소에 매치를 확정하고 Elo를 반영한다 (멱등).
 * 이미 정산된 matchId면 저장소의 기존 결과를 그대로 돌려주고 아무것도 바꾸지 않는다.
 */
export function finalizeMatchRecord(store: MatchStore, input: FinalizeMatchInput): FinalizeOutcome {
  const prior = store.getFinalizeOutcome(input.match.id);
  if (prior) return prior;

  const ratings = new Map<string, RatingRecord>();
  for (const p of input.match.players) {
    if (!p.isBot && p.profileId !== null && !ratings.has(p.profileId)) {
      ratings.set(p.profileId, store.getRating(p.profileId));
    }
  }
  const settlement = computeSettlement({
    match: input.match,
    ratings,
    endedAt: input.endedAt,
    finalizedAt: input.finalizedAt,
    policy: input.policy,
  });
  if (!store.getMatch(input.match.id)) {
    store.saveMatch({ ...input.match, endedAt: input.endedAt });
  }
  return store.finalizeMatch(settlement);
}
