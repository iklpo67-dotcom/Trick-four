/**
 * 로컬 인메모리 MatchStore 구현.
 * - 외부 DB 없이 바로 서버를 기동할 수 있게 한다.
 * - finalizeMatch는 matchId 기준 멱등: 두 번째 호출은 변경 없이 기존 결과를 돌려준다.
 */

import { INITIAL_RATING } from '@trickfour/game-engine';
import type {
  AccountDeletionResult,
  FinalizeOutcome,
  FinalizeSettlement,
  LeaderboardRow,
  MatchRecord,
  MatchStore,
  RatingEventRecord,
  RatingRecord,
  StoreKind,
} from './types.js';

/** 탈퇴자 익명화 시 남기는 닉네임 (SQL delete_account 와 동일 문구) */
export const DELETED_USER_NICKNAME = '탈퇴한 사용자';

/**
 * 스냅샷에서 한 프로필의 개인 정보를 제거한다 (SQL delete_account 와 같은 규칙).
 * - ratings / ratingEvents 삭제
 * - matches / finalized 정산안의 match_players 익명화 (profileId null, 닉네임 '탈퇴한 사용자')
 * - 정산안(outcome)의 레이팅 이벤트에서 해당 프로필 제거 (멱등 마커는 유지)
 * 반환값: 익명화한 매치 참가 기록 수
 */
export function scrubProfileFromSnapshot(snapshot: StoreSnapshot, profileId: string): number {
  let anonymized = 0;
  delete snapshot.ratings[profileId];
  snapshot.ratingEvents = snapshot.ratingEvents.filter((event) => event.profileId !== profileId);

  for (const match of Object.values(snapshot.matches)) {
    for (const player of match.players) {
      if (player.profileId === profileId) {
        player.profileId = null;
        player.nickname = DELETED_USER_NICKNAME;
        anonymized += 1;
      }
    }
  }
  for (const settlement of Object.values(snapshot.finalized)) {
    settlement.events = settlement.events.filter((event) => event.profileId !== profileId);
    for (const player of settlement.players) {
      if (player.profileId === profileId) {
        player.profileId = null;
        player.nickname = DELETED_USER_NICKNAME;
      }
    }
  }
  return anonymized;
}

export interface StoreSnapshot {
  ratings: Record<string, RatingRecord>;
  matches: Record<string, MatchRecord>;
  ratingEvents: RatingEventRecord[];
  finalized: Record<string, FinalizeSettlement>;
  nextEventId: number;
}

export function emptySnapshot(): StoreSnapshot {
  return { ratings: {}, matches: {}, ratingEvents: [], finalized: {}, nextEventId: 1 };
}

export class InMemoryMatchStore implements MatchStore {
  readonly kind: StoreKind = 'memory';
  protected snapshot: StoreSnapshot;

  constructor(snapshot?: StoreSnapshot) {
    this.snapshot = snapshot ?? emptySnapshot();
  }

  protected persist(): void {
    // 인메모리 구현은 저장할 곳이 없다. JsonFileMatchStore가 덮어쓴다.
  }

  getRating(profileId: string): RatingRecord {
    const existing = this.snapshot.ratings[profileId];
    if (existing) return { ...existing };
    return {
      profileId,
      mmr: INITIAL_RATING,
      gamesPlayed: 0,
      wins: 0,
      peakMmr: INITIAL_RATING,
      updatedAt: new Date(0).toISOString(),
    };
  }

  saveRating(rating: RatingRecord): void {
    this.snapshot.ratings[rating.profileId] = { ...rating };
    this.persist();
  }

  getLeaderboard(limit = 50): LeaderboardRow[] {
    return Object.values(this.snapshot.ratings)
      .map((rating) => ({
        profileId: rating.profileId,
        mmr: rating.mmr,
        gamesPlayed: rating.gamesPlayed,
        wins: rating.wins,
        peakMmr: rating.peakMmr,
      }))
      .sort((a, b) => b.mmr - a.mmr || b.wins - a.wins || a.profileId.localeCompare(b.profileId))
      .slice(0, limit);
  }

  getMatch(matchId: string): MatchRecord | null {
    const match = this.snapshot.matches[matchId];
    return match ? structuredClone(match) : null;
  }

  listMatches(profileId?: string): MatchRecord[] {
    const all = Object.values(this.snapshot.matches)
      .filter((match) => !profileId || match.players.some((p) => p.profileId === profileId))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return structuredClone(all);
  }

  saveMatch(match: MatchRecord): void {
    const existing = this.snapshot.matches[match.id];
    if (existing?.finalizedAt) {
      // 이미 정산된 매치 기록은 덮어쓰지 않는다
      return;
    }
    this.snapshot.matches[match.id] = structuredClone(match);
    this.persist();
  }

  finalizeMatch(settlement: FinalizeSettlement): FinalizeOutcome {
    const prior = this.snapshot.finalized[settlement.matchId];
    if (prior) {
      return { alreadyFinalized: true, settlement: structuredClone(prior) };
    }

    const players = settlement.players.map((p) => ({ ...p }));
    for (const player of players) {
      if (player.profileId === null || player.mmrBefore === null || player.mmrAfter === null || player.mmrDelta === null) {
        continue;
      }
      if (player.isBot) continue;
      const current = this.getRating(player.profileId);
      const updated: RatingRecord = {
        profileId: player.profileId,
        mmr: player.mmrAfter,
        gamesPlayed: current.gamesPlayed + 1,
        wins: current.wins + (player.abandoned ? 0 : settlement.winnerTeam !== null && isWinnerSeat(settlement.winnerTeam, player.seat) ? 1 : 0),
        peakMmr: Math.max(current.peakMmr, player.mmrAfter),
        updatedAt: settlement.finalizedAt,
      };
      this.snapshot.ratings[player.profileId] = updated;
    }

    for (const event of settlement.events) {
      this.snapshot.ratingEvents.push({
        ...event,
        id: this.snapshot.nextEventId,
      });
      this.snapshot.nextEventId += 1;
    }

    const existing = this.snapshot.matches[settlement.matchId];
    const matchRecord: MatchRecord = {
      id: settlement.matchId,
      mode: settlement.mode,
      rulesetVersion: settlement.rulesetVersion,
      status: 'completed',
      winnerTeam: settlement.winnerTeam,
      scoreTeam0: settlement.scoreTeam0,
      scoreTeam1: settlement.scoreTeam1,
      roundsPlayed: settlement.roundsPlayed,
      isBotMatch: settlement.isBotMatch,
      seedHash: settlement.seedHash,
      startedAt: settlement.startedAt,
      endedAt: settlement.endedAt,
      finalizedAt: settlement.finalizedAt,
      players,
    };
    this.snapshot.matches[settlement.matchId] = existing ? { ...existing, ...matchRecord } : matchRecord;

    const stored = structuredClone(settlement);
    this.snapshot.finalized[settlement.matchId] = stored;
    this.persist();
    return { alreadyFinalized: false, settlement: structuredClone(stored) };
  }

  getFinalizeOutcome(matchId: string): FinalizeOutcome | null {
    const prior = this.snapshot.finalized[matchId];
    if (!prior) return null;
    return { alreadyFinalized: true, settlement: structuredClone(prior) };
  }

  getRatingEvents(profileId: string): RatingEventRecord[] {
    return this.snapshot.ratingEvents.filter((event) => event.profileId === profileId).map((event) => ({ ...event }));
  }

  /** 계정 삭제 — 레이팅·이력 삭제 + 매치 참가 기록 익명화 (SQL delete_account 와 동일 규칙) */
  async deleteAccount(profileId: string): Promise<AccountDeletionResult> {
    const anonymizedMatches = scrubProfileFromSnapshot(this.snapshot, profileId);
    this.persist();
    return {
      deleted: true,
      profileId,
      deletedAt: new Date().toISOString(),
      anonymizedMatches,
    };
  }

  /** 테스트/디버그용 스냅샷 복사 */
  exportSnapshot(): StoreSnapshot {
    return structuredClone(this.snapshot);
  }
}

function isWinnerSeat(winnerTeam: number, seat: number): boolean {
  return seat % 2 === winnerTeam;
}
