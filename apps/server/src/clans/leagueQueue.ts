/**
 * 6단계 — 리그 전용 자동 2:2 페어 매칭 큐
 *
 * - 혼자 대기(solo): 같은 조의 혼자 대기 멤버 2명이 모이면 자동으로 2인 페어 결성
 * - 2인 페어 대기(pair): 이미 짝을 맞춘 같은 조 2명이 함께 큐 등록
 * - 같은 조끼리는 절대 상대 매칭 금지
 * - 선대기 우선권(FIFO): 더 오래 기다린 페어부터 우선 매칭, priorityQueueMinutes(기본 15분) 기준 표시
 * - 도감 경기 태그(isDexMatch): 양해/도감 목적 경기 표시
 * - 깐부 하루 제한(KST 00:00 리셋): block 이면 3회째 조합 차단, penalty 면 경고와 함께 허용
 * - 개인 최대 판수 제한: block 이면 도달 시 차단, penalty 면 경고와 함께 허용
 * - 매칭 성사 시 리그 경기 레코드(startedAt)를 만들고 onMatched 로 2:2 게임 방 생성을 요청한다.
 * - 방이 끝나면 handleRoomFinalized 가 일반/탈주 결과를 자동 기록한다.
 */

import {
  countPartnerGamesOnDate,
  countPlayerGamesPlayed,
  getLeagueRules,
  kstDateKey,
  type LeagueState,
} from '@trickfour/game-engine';
import type { MatchRecord } from '../persistence/types.js';
import type { SessionUser } from '../auth/types.js';
import { ClanError, type ClanService } from './service.js';

export type LeagueQueueMode = 'solo' | 'pair';

export interface LeagueQueueMatchInfo {
  leagueId: string;
  matchId: string;
  roomId: string | null;
  teamAId: string;
  teamBId: string;
  teamAName: string;
  teamBName: string;
  teamAPlayerIds: [string, string];
  teamBPlayerIds: [string, string];
  teamAPlayerNicknames: [string, string];
  teamBPlayerNicknames: [string, string];
  isDexMatch: boolean;
  startedAt: string;
  warnings: string[];
}

export interface LeagueQueuePairView {
  pairKey: string;
  teamId: string;
  teamName: string;
  userIds: [string, string];
  nicknames: [string, string];
  isDexMatch: boolean;
  enqueuedAt: string;
  waitedMs: number;
  waitedLabel: string;
  priority: boolean;
  blocked: boolean;
  blockReasons: string[];
  warnings: string[];
}

export interface LeagueQueueSoloView {
  userId: string;
  nickname: string;
  teamId: string;
  teamName: string;
  isDexMatch: boolean;
  enqueuedAt: string;
  waitedMs: number;
  waitedLabel: string;
  blocked: boolean;
  blockReason: string | null;
}

export interface LeagueQueueJoinResult {
  queue: LeagueQueueSnapshot;
  matched: LeagueQueueMatchInfo[];
  warnings: string[];
}

export interface LeagueQueueSnapshot {
  leagueId: string;
  now: string;
  priorityQueueMinutes: number;
  rules: { maxGamesPerPartnerPerDay: number | null; maxGamesPerPlayer: number | null };
  pairs: LeagueQueuePairView[];
  solos: LeagueQueueSoloView[];
  myEntry:
    | {
        mode: LeagueQueueMode;
        pairKey: string | null;
        isDexMatch: boolean;
        enqueuedAt: string;
        blocked: boolean;
        blockReasons: string[];
        warnings: string[];
      }
    | null;
}

interface QueueMember {
  userId: string;
  nickname: string;
  teamId: string;
  teamName: string;
  joinedAt: number;
}

interface SoloEntry extends QueueMember {
  isDexMatch: boolean;
  blockReason: string | null;
}

interface QueuePair {
  pairKey: string;
  leagueId: string;
  teamId: string;
  teamName: string;
  members: [QueueMember, QueueMember];
  isDexMatch: boolean;
  enqueuedAt: number;
}

interface LeagueQueueBucket {
  solos: Map<string, SoloEntry>;
  pairs: Map<string, QueuePair>;
}

interface Eligibility {
  blocked: boolean;
  blockReasons: string[];
  warnings: string[];
}

export interface LeagueMatchmakingQueueOptions {
  clans: ClanService;
  now?: () => number;
  onMatched?: (match: LeagueQueueMatchInfo) => string | null | void;
  onError?: (code: string, error: unknown) => void;
}

function waitedLabel(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}분 ${s}초` : `${s}초`;
}

function pairKeyOf(teamId: string, a: string, b: string): string {
  return `${teamId}:${[a, b].sort().join('+')}`;
}

export class LeagueMatchmakingQueue {
  private readonly clans: ClanService;
  private readonly now: () => number;
  private readonly onMatched?: (match: LeagueQueueMatchInfo) => string | null | void;
  private readonly onError?: (code: string, error: unknown) => void;
  private readonly buckets = new Map<string, LeagueQueueBucket>();
  private readonly roomBindings = new Map<string, LeagueQueueMatchInfo>();

  constructor(options: LeagueMatchmakingQueueOptions) {
    this.clans = options.clans;
    this.now = options.now ?? (() => Date.now());
    this.onMatched = options.onMatched;
    this.onError = options.onError;
  }

  private bucket(leagueId: string): LeagueQueueBucket {
    let bucket = this.buckets.get(leagueId);
    if (!bucket) {
      bucket = { solos: new Map(), pairs: new Map() };
      this.buckets.set(leagueId, bucket);
    }
    return bucket;
  }

  private requireActiveLeague(leagueId: string): LeagueState {
    const league = this.clans.getLeagueSnapshot(leagueId);
    if (league.status !== 'ACTIVE') {
      throw new ClanError(409, 'INVALID_STATUS', '진행 중(ACTIVE)인 리그에서만 자동 매칭을 이용할 수 있습니다.');
    }
    if (league.endsAt && Number.isFinite(Date.parse(league.endsAt)) && this.now() > Date.parse(league.endsAt)) {
      throw new ClanError(409, 'LEAGUE_ENDED', '리그 종료 시각이 지나 자동 매칭을 이용할 수 없습니다.');
    }
    return league;
  }

  private teamOfUser(league: LeagueState, userId: string) {
    return league.teams.find((team) => team.members.some((m) => m.userId === userId)) ?? null;
  }

  /** 페어가 지금 매칭될 수 있는지 — 깐부 하루 제한 · 개인 최대 판수 제한 */
  private eligibility(league: LeagueState, teamId: string, userIds: [string, string]): Eligibility {
    const rules = getLeagueRules(league);
    const nowMs = this.now();
    const dateKey = kstDateKey(nowMs);
    const blockReasons: string[] = [];
    const warnings: string[] = [];
    const [u1, u2] = userIds;

    if (rules.maxGamesPerPartnerPerDay !== null) {
      const todayCount = countPartnerGamesOnDate(league, u1, u2, dateKey);
      if (todayCount >= rules.maxGamesPerPartnerPerDay) {
        const next = todayCount + 1;
        if (rules.partnerLimitMode === 'block') {
          blockReasons.push(
            `깐부 하루 ${rules.maxGamesPerPartnerPerDay}회 제한 도달 — ${next}회째 조합은 매칭할 수 없습니다.`,
          );
        } else {
          warnings.push(
            `깐부 ${next}회째 조합 — 승 ${rules.partnerPenaltyWinPoints} / 패 ${rules.partnerPenaltyLossPoints} 페널티가 적용됩니다.`,
          );
        }
      }
    }

    if (rules.maxGamesPerPlayer !== null) {
      for (const userId of userIds) {
        const played = countPlayerGamesPlayed(league, userId);
        if (played >= rules.maxGamesPerPlayer) {
          const next = played + 1;
          const nickname = league.participants.find((p) => p.userId === userId)?.nickname ?? userId;
          if (rules.maxGamesMode === 'block') {
            blockReasons.push(`${nickname} 개인 최대 ${rules.maxGamesPerPlayer}판 도달 — ${next}판째 매칭이 차단됩니다.`);
          } else {
            warnings.push(`${nickname} 최대 판수 초과(${next}판째) — 1판당 ${rules.maxGamesExcessPenalty} 페널티가 적용됩니다.`);
          }
        }
      }
    }

    void teamId;
    return { blocked: blockReasons.length > 0, blockReasons, warnings };
  }

  private toPairView(league: LeagueState, pair: QueuePair): LeagueQueuePairView {
    const rules = getLeagueRules(league);
    const nowMs = this.now();
    const elig = this.eligibility(league, pair.teamId, [pair.members[0].userId, pair.members[1].userId]);
    const waitedMs = Math.max(0, nowMs - pair.enqueuedAt);
    return {
      pairKey: pair.pairKey,
      teamId: pair.teamId,
      teamName: pair.teamName,
      userIds: [pair.members[0].userId, pair.members[1].userId],
      nicknames: [pair.members[0].nickname, pair.members[1].nickname],
      isDexMatch: pair.isDexMatch,
      enqueuedAt: new Date(pair.enqueuedAt).toISOString(),
      waitedMs,
      waitedLabel: waitedLabel(waitedMs),
      priority: waitedMs >= rules.priorityQueueMinutes * 60_000,
      blocked: elig.blocked,
      blockReasons: elig.blockReasons,
      warnings: elig.warnings,
    };
  }

  private toSoloView(entry: SoloEntry): LeagueQueueSoloView {
    const nowMs = this.now();
    const waitedMs = Math.max(0, nowMs - entry.joinedAt);
    return {
      userId: entry.userId,
      nickname: entry.nickname,
      teamId: entry.teamId,
      teamName: entry.teamName,
      isDexMatch: entry.isDexMatch,
      enqueuedAt: new Date(entry.joinedAt).toISOString(),
      waitedMs,
      waitedLabel: waitedLabel(waitedMs),
      blocked: entry.blockReason !== null,
      blockReason: entry.blockReason,
    };
  }

  snapshot(leagueId: string, viewerId?: string | null): LeagueQueueSnapshot {
    const league = this.clans.getLeagueSnapshot(leagueId);
    const rules = getLeagueRules(league);
    const bucket = this.bucket(leagueId);
    const pairViews = [...bucket.pairs.values()]
      .sort((a, b) => a.enqueuedAt - b.enqueuedAt || a.pairKey.localeCompare(b.pairKey))
      .map((pair) => this.toPairView(league, pair));
    const soloViews = [...bucket.solos.values()]
      .sort((a, b) => a.joinedAt - b.joinedAt || a.userId.localeCompare(b.userId))
      .map((entry) => this.toSoloView(entry));

    let myEntry: LeagueQueueSnapshot['myEntry'] = null;
    if (viewerId) {
      const pair = pairViews.find((p) => p.userIds.includes(viewerId));
      if (pair) {
        myEntry = {
          mode: 'pair',
          pairKey: pair.pairKey,
          isDexMatch: pair.isDexMatch,
          enqueuedAt: pair.enqueuedAt,
          blocked: pair.blocked,
          blockReasons: pair.blockReasons,
          warnings: pair.warnings,
        };
      } else {
        const solo = bucket.solos.get(viewerId);
        if (solo) {
          const view = this.toSoloView(solo);
          myEntry = {
            mode: 'solo',
            pairKey: null,
            isDexMatch: solo.isDexMatch,
            enqueuedAt: view.enqueuedAt,
            blocked: solo.blockReason !== null,
            blockReasons: solo.blockReason ? [solo.blockReason] : [],
            warnings: [],
          };
        }
      }
    }

    return {
      leagueId,
      now: new Date(this.now()).toISOString(),
      priorityQueueMinutes: rules.priorityQueueMinutes,
      rules: {
        maxGamesPerPartnerPerDay: rules.maxGamesPerPartnerPerDay,
        maxGamesPerPlayer: rules.maxGamesPerPlayer,
      },
      pairs: pairViews,
      solos: soloViews,
      myEntry,
    };
  }

  /** 큐에서 한 사람을 제거한다. 깨진 페어의 남은 한 명은 혼자 대기(solo)로 돌려보낸다. */
  leave(actor: SessionUser, leagueId: string): LeagueQueueSnapshot {
    this.removeUser(leagueId, actor.userId);
    return this.snapshot(leagueId, actor.userId);
  }

  private removeUser(leagueId: string, userId: string): void {
    const bucket = this.bucket(leagueId);
    bucket.solos.delete(userId);
    for (const pair of [...bucket.pairs.values()]) {
      if (!pair.members.some((m) => m.userId === userId)) continue;
      bucket.pairs.delete(pair.pairKey);
      const other = pair.members.find((m) => m.userId !== userId);
      if (other) {
        bucket.solos.set(other.userId, {
          ...other,
          isDexMatch: pair.isDexMatch,
          blockReason: null,
        });
      }
    }
  }

  join(
    actor: SessionUser,
    leagueId: string,
    input: { mode?: unknown; partnerId?: unknown; isDexMatch?: unknown },
  ): LeagueQueueJoinResult {
    const mode = input.mode;
    if (mode !== 'solo' && mode !== 'pair') {
      throw new ClanError(400, 'INVALID_INPUT', "대기 방식(mode)은 'solo' 또는 'pair' 여야 합니다.");
    }
    const isDexMatch = input.isDexMatch === true;
    const league = this.requireActiveLeague(leagueId);
    const team = this.teamOfUser(league, actor.userId);
    if (!team) {
      throw new ClanError(403, 'NOT_LEAGUE_TEAM_MEMBER', '리그 팀에 배정된 클랜원만 자동 매칭에 참여할 수 있습니다.');
    }
    const bucket = this.bucket(leagueId);
    const nowMs = this.now();
    let warnings: string[] = [];

    // 이미 큐에 있으면 기존 등록을 정리한다 (모드 변경 포함)
    this.removeUser(leagueId, actor.userId);

    if (mode === 'solo') {
      bucket.solos.set(actor.userId, {
        userId: actor.userId,
        nickname: actor.nickname,
        teamId: team.id,
        teamName: team.name,
        joinedAt: nowMs,
        isDexMatch,
        blockReason: null,
      });
      this.formSoloPairs(league, bucket);
    } else {
      if (typeof input.partnerId !== 'string' || input.partnerId.length === 0) {
        throw new ClanError(400, 'INVALID_INPUT', '2인 페어 대기에는 같은 조 파트너(partnerId)가 필요합니다.');
      }
      if (input.partnerId === actor.userId) {
        throw new ClanError(400, 'INVALID_INPUT', '본인을 파트너로 지정할 수 없습니다.');
      }
      const partner = team.members.find((m) => m.userId === input.partnerId);
      if (!partner) {
        throw new ClanError(400, 'INVALID_PAIR_PARTNER', '같은 조 소속 클랜원만 2인 페어로 대기할 수 있습니다.');
      }
      this.removeUser(leagueId, partner.userId);
      const memberA: QueueMember = {
        userId: actor.userId,
        nickname: actor.nickname,
        teamId: team.id,
        teamName: team.name,
        joinedAt: nowMs,
      };
      const memberB: QueueMember = {
        userId: partner.userId,
        nickname: partner.nickname,
        teamId: team.id,
        teamName: team.name,
        joinedAt: nowMs,
      };
      const userIds: [string, string] = [actor.userId, partner.userId];
      const elig = this.eligibility(league, team.id, userIds);
      if (elig.blocked) {
        const code = elig.blockReasons[0]?.includes('최대') ? 'MAX_GAMES_REACHED' : 'PARTNER_LIMIT_EXCEEDED';
        throw new ClanError(409, code, elig.blockReasons.join(' '));
      }
      warnings = elig.warnings;
      const key = pairKeyOf(team.id, actor.userId, partner.userId);
      bucket.pairs.set(key, {
        pairKey: key,
        leagueId,
        teamId: team.id,
        teamName: team.name,
        members: [memberA, memberB],
        isDexMatch,
        enqueuedAt: nowMs,
      });
    }

    const matched = this.matchmake(leagueId);
    return { queue: this.snapshot(leagueId, actor.userId), matched, warnings };
  }

  /** 같은 조 혼자 대기(solo) 2명을 자동으로 2인 페어로 묶는다 (오래 기다린 순) */
  private formSoloPairs(league: LeagueState, bucket: LeagueQueueBucket): void {
    const byTeam = new Map<string, SoloEntry[]>();
    for (const solo of bucket.solos.values()) {
      const list = byTeam.get(solo.teamId) ?? [];
      list.push(solo);
      byTeam.set(solo.teamId, list);
    }
    for (const solos of byTeam.values()) {
      solos.sort((a, b) => a.joinedAt - b.joinedAt || a.userId.localeCompare(b.userId));
      const used = new Set<string>();
      for (let i = 0; i < solos.length; i += 1) {
        const a = solos[i]!;
        if (used.has(a.userId)) continue;
        let paired = false;
        let lastBlock: string | null = null;
        for (let j = i + 1; j < solos.length; j += 1) {
          const b = solos[j]!;
          if (used.has(b.userId)) continue;
          const elig = this.eligibility(league, a.teamId, [a.userId, b.userId]);
          if (elig.blocked) {
            lastBlock = elig.blockReasons.join(' ') || lastBlock;
            continue;
          }
          used.add(a.userId);
          used.add(b.userId);
          bucket.solos.delete(a.userId);
          bucket.solos.delete(b.userId);
          const key = pairKeyOf(a.teamId, a.userId, b.userId);
          bucket.pairs.set(key, {
            pairKey: key,
            leagueId: league.id,
            teamId: a.teamId,
            teamName: a.teamName,
            members: [a, b],
            isDexMatch: a.isDexMatch || b.isDexMatch,
            enqueuedAt: Math.min(a.joinedAt, b.joinedAt),
          });
          paired = true;
          break;
        }
        if (!paired) {
          const current = bucket.solos.get(a.userId);
          if (current) current.blockReason = lastBlock;
        }
      }
    }
  }

  /** 선대기 FIFO 로 서로 다른 조의 페어를 매칭하고 게임 방 생성을 요청한다 */
  private matchmake(leagueId: string): LeagueQueueMatchInfo[] {
    const league = this.clans.getLeagueSnapshot(leagueId);
    if (league.status !== 'ACTIVE') return [];
    if (league.endsAt && Number.isFinite(Date.parse(league.endsAt)) && this.now() > Date.parse(league.endsAt)) {
      return [];
    }
    const bucket = this.bucket(leagueId);
    const matched: LeagueQueueMatchInfo[] = [];
    let progress = true;

    while (progress) {
      progress = false;
      const pairs = [...bucket.pairs.values()].sort(
        (a, b) => a.enqueuedAt - b.enqueuedAt || a.pairKey.localeCompare(b.pairKey),
      );
      for (const a of pairs) {
        if (!bucket.pairs.has(a.pairKey)) continue;
        const aUserIds: [string, string] = [a.members[0].userId, a.members[1].userId];
        const aElig = this.eligibility(league, a.teamId, aUserIds);
        if (aElig.blocked) continue;

        for (const b of pairs) {
          if (b.pairKey === a.pairKey) continue;
          if (!bucket.pairs.has(b.pairKey)) continue;
          if (a.teamId === b.teamId) continue; // 같은 조끼리는 절대 상대 매칭 금지
          const bUserIds: [string, string] = [b.members[0].userId, b.members[1].userId];
          const bElig = this.eligibility(league, b.teamId, bUserIds);
          if (bElig.blocked) continue;

          const isDexMatch = a.isDexMatch || b.isDexMatch;
          let match;
          try {
            match = this.clans.startAutoLeagueMatch(leagueId, {
              teamAId: a.teamId,
              teamBId: b.teamId,
              teamAPlayerIds: aUserIds,
              teamBPlayerIds: bUserIds,
              isDexMatch,
            });
          } catch (error) {
            this.onError?.('league_auto_match_start_failed', error);
            continue;
          }
          bucket.pairs.delete(a.pairKey);
          bucket.pairs.delete(b.pairKey);
          for (const member of [...a.members, ...b.members]) bucket.solos.delete(member.userId);

          const info: LeagueQueueMatchInfo = {
            leagueId,
            matchId: match.id,
            roomId: null,
            teamAId: a.teamId,
            teamBId: b.teamId,
            teamAName: a.teamName,
            teamBName: b.teamName,
            teamAPlayerIds: aUserIds,
            teamBPlayerIds: bUserIds,
            teamAPlayerNicknames: [a.members[0].nickname, a.members[1].nickname],
            teamBPlayerNicknames: [b.members[0].nickname, b.members[1].nickname],
            isDexMatch,
            startedAt: match.startedAt ?? this.isoNow(),
            warnings: [...aElig.warnings, ...bElig.warnings],
          };
          try {
            const roomId = this.onMatched?.(info);
            if (typeof roomId === 'string' && roomId.length > 0) {
              info.roomId = roomId;
              this.roomBindings.set(roomId, info);
            }
          } catch (error) {
            this.onError?.('league_auto_match_room_failed', error);
          }
          matched.push(info);
          progress = true;
          break;
        }
        if (progress) break;
      }
    }
    return matched;
  }

  private isoNow(): string {
    return new Date(this.now()).toISOString();
  }

  /** 룸 종료(정산) 시 자동 매칭 리그 경기 결과를 기록한다 */
  handleRoomFinalized(roomId: string, record: MatchRecord): boolean {
    const info = this.roomBindings.get(roomId);
    if (!info) return false;
    this.roomBindings.delete(roomId);
    try {
      const league = this.clans.getLeagueSnapshot(info.leagueId);
      const existing = league.matches.find((m) => m.id === info.matchId);
      if (!existing || existing.status === 'completed') return false;
      const abandonedTeamId = record.players.some(
        (p) => p.abandoned && (p.seat === 0 || p.seat === 2),
      )
        ? info.teamAId
        : record.players.some((p) => p.abandoned && (p.seat === 1 || p.seat === 3))
          ? info.teamBId
          : null;
      const nowIso = record.endedAt ?? this.isoNow();
      if (abandonedTeamId) {
        this.clans.resolveLeagueMatchInternal(
          info.leagueId,
          info.matchId,
          {
            type: 'forfeit',
            abandonedTeamId,
            scoreA: record.scoreTeam0,
            scoreB: record.scoreTeam1,
          },
          'auto-match',
          nowIso,
        );
      } else {
        this.clans.resolveLeagueMatchInternal(
          info.leagueId,
          info.matchId,
          { type: 'normal', scoreA: record.scoreTeam0, scoreB: record.scoreTeam1 },
          'auto-match',
          nowIso,
        );
      }
      return true;
    } catch (error) {
      this.onError?.('league_auto_match_resolve_failed', error);
      return false;
    }
  }

  /** 테스트/디버그용 방 바인딩 조회 */
  bindingForRoom(roomId: string): LeagueQueueMatchInfo | undefined {
    return this.roomBindings.get(roomId);
  }

  stats(): { queuedUsers: number; pairs: number; solos: number } {
    let pairs = 0;
    let solos = 0;
    for (const bucket of this.buckets.values()) {
      pairs += bucket.pairs.size;
      solos += bucket.solos.size;
    }
    return { queuedUsers: pairs * 2 + solos, pairs, solos };
  }
}
