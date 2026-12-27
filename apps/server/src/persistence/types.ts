/** 랭크·전적 정산 저장소 공개 타입 */

import type { Seat, Team } from '@trickfour/game-engine';
import type { GameMode } from '../protocol.js';

export interface RatingRecord {
  profileId: string;
  mmr: number;
  gamesPlayed: number;
  wins: number;
  peakMmr: number;
  updatedAt: string;
}

export interface MatchPlayerRecord {
  seat: Seat;
  profileId: string | null;
  nickname: string;
  isBot: boolean;
  abandoned: boolean;
  mmrBefore: number | null;
  mmrAfter: number | null;
  mmrDelta: number | null;
}

export type MatchStatus = 'in_progress' | 'completed' | 'abandoned';

export interface MatchRecord {
  id: string;
  mode: GameMode;
  rulesetVersion: string;
  status: MatchStatus;
  winnerTeam: Team | null;
  scoreTeam0: number;
  scoreTeam1: number;
  roundsPlayed: number;
  isBotMatch: boolean;
  /** 시드/덱 해시 (리플레이 감사용, 덱 자체는 비공개) */
  seedHash: string | null;
  startedAt: string;
  endedAt: string | null;
  finalizedAt: string | null;
  players: MatchPlayerRecord[];
}

export interface RatingEventRecord {
  id: number;
  profileId: string;
  matchId: string;
  mode: GameMode;
  mmrBefore: number;
  mmrAfter: number;
  delta: number;
  createdAt: string;
}

/** 멱등 Elo 정산 입력 (match_id 기준 1회만 반영) */
export interface FinalizeSettlement {
  matchId: string;
  mode: GameMode;
  rulesetVersion: string;
  isBotMatch: boolean;
  seedHash: string | null;
  startedAt: string;
  endedAt: string;
  finalizedAt: string;
  winnerTeam: Team | null;
  scoreTeam0: number;
  scoreTeam1: number;
  roundsPlayed: number;
  /** 좌석 4개 전체 (봇/비랭크는 mmr 필드 null) */
  players: MatchPlayerRecord[];
  /** 랭크 반영된 사람 플레이어의 레이팅 변동 이력 */
  events: Omit<RatingEventRecord, 'id'>[];
}

export interface FinalizeOutcome {
  /** true면 이미 정산된 매치여서 아무것도 변경하지 않음 */
  alreadyFinalized: boolean;
  settlement: FinalizeSettlement;
}

export interface LeaderboardRow {
  profileId: string;
  mmr: number;
  gamesPlayed: number;
  wins: number;
  peakMmr: number;
}

export interface MatchStore {
  getRating(profileId: string): RatingRecord;
  saveRating(rating: RatingRecord): void;
  getLeaderboard(limit?: number): LeaderboardRow[];
  getMatch(matchId: string): MatchRecord | null;
  listMatches(profileId?: string): MatchRecord[];
  /** 매치 기록 생성/갱신 (정산 전 in_progress 포함) */
  saveMatch(match: MatchRecord): void;
  /** 멱등 Elo 정산 — 같은 matchId로 두 번 호출해도 레이팅은 1회만 반영된다 */
  finalizeMatch(settlement: FinalizeSettlement): FinalizeOutcome;
  getFinalizeOutcome(matchId: string): FinalizeOutcome | null;
  getRatingEvents(profileId: string): RatingEventRecord[];
}
