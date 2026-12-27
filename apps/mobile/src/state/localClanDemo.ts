/**
 * 5단계 — 클랜·드래프트 체험 모드 (서버 없이 100% 로컬 동작)
 *
 * 샘플 클랜(클랜장 = 나 + 샘플 멤버 7명 = 8명, 대기 중 가입 신청 1명)을 만들고
 * @trickfour/game-engine 의 공용 순수 로직(스네이크 드래프트 · 라운드 로빈 대진표 · 순위표)을
 * 그대로 실행한다. 서버가 연결되면 appController 가 실제 REST API 로 투명하게 전환한다.
 */

import {
  addTeamMember as engineAddTeamMember,
  applyPostseasonModifiers as engineApplyPostseasonModifiers,
  buildLeagueDetail,
  buildPostseasonView,
  checkInPostseasonSet as engineCheckInPostseasonSet,
  completeLeague as engineCompleteLeague,
  countPartnerGamesOnDate,
  countPlayerGamesPlayed,
  createLeagueState,
  draftPick as engineDraftPick,
  drawPostseasonBenefit as engineDrawPostseasonBenefit,
  getLeagueRules,
  joinLeague as engineJoinLeague,
  kstDateKey,
  recordMatchResult as engineRecordMatchResult,
  recordPostseasonSetResult as engineRecordPostseasonSetResult,
  resolveLeagueMatch as engineResolveLeagueMatch,
  sanitizeOneLine,
  setPostseasonSchedule as engineSetPostseasonSchedule,
  startAutoLeagueMatch as engineStartAutoLeagueMatch,
  startDraft as engineStartDraft,
  startPostseason as engineStartPostseason,
  submitPostseasonLineup as engineSubmitPostseasonLineup,
  summarizeLeague,
  toggleCaptain as engineToggleCaptain,
  updateLeagueSettings as engineUpdateLeagueSettings,
  CLAN_NOTICE_MAX,
  CLAN_ROLE_LABELS,
  type ClanRole,
  type HallOfFameEntry,
  type LeagueDetail,
  type LeagueState,
  type LeagueSummary,
  type PostseasonState,
  type PostseasonView,
} from '@trickfour/game-engine';

import type {
  AddHallOfFameRequest,
  ApplyPostseasonModifiersRequest,
  CheckInPostseasonSetRequest,
  ClanDetail,
  ClanJoinRequestInfo,
  ClanMemberInfo,
  ClanRole as ClanRoleType,
  CreateLeagueRequest,
  DrawPostseasonBenefitRequest,
  JoinLeagueQueueRequest,
  LeagueQueueMatchInfo,
  LeagueQueueSnapshot,
  RecordPostseasonSetRequest,
  ResolveLeagueMatchRequest,
  SetPostseasonScheduleRequest,
  StartPostseasonRequest,
  SubmitPostseasonLineupRequest,
} from '../net/clanProtocol';

export interface DemoMember {
  userId: string;
  nickname: string;
  role: ClanRole;
  mmr: number;
  joinedAt: string;
}

export interface DemoClanInfo {
  id: string;
  name: string;
  tag: string;
  description: string;
  notice: string;
  inviteCode: string;
  joinPolicy: 'open' | 'approval';
  leaderId: string;
  createdAt: string;
}

interface DemoQueueSolo {
  userId: string;
  nickname: string;
  teamId: string;
  teamName: string;
  joinedAt: number;
  isDexMatch: boolean;
  blockReason: string | null;
}

interface DemoQueuePair {
  pairKey: string;
  teamId: string;
  teamName: string;
  members: [DemoQueueSolo, DemoQueueSolo];
  isDexMatch: boolean;
  enqueuedAt: number;
}

export const DEMO_ME_ID = 'demo-me';
export const DEMO_CLAN_NAME = '전기 실무 클랜';
export const DEMO_CLAN_TAG = 'DEMO';
export const DEMO_INVITE_CODE = 'DEMO24';

const SAMPLE_MEMBERS: readonly { userId: string; nickname: string; mmr: number }[] = [
  { userId: DEMO_ME_ID, nickname: '길현(나)', mmr: 1320 },
  { userId: 'demo-m2', nickname: '불꽃전기', mmr: 1410 },
  { userId: 'demo-m3', nickname: '배선장인', mmr: 1285 },
  { userId: 'demo-m4', nickname: '차단기헌터', mmr: 1350 },
  { userId: 'demo-m5', nickname: '접지요정', mmr: 1190 },
  { userId: 'demo-m6', nickname: '계전기박사', mmr: 1440 },
  { userId: 'demo-m7', nickname: '변압기맨', mmr: 1260 },
  { userId: 'demo-m8', nickname: '케이블러', mmr: 1310 },
];

const PENDING_APPLICANT = { userId: 'demo-m9', nickname: '현장신입', mmr: 1180 };

const ROLE_ORDER: Record<ClanRole, number> = { leader: 0, officer: 1, member: 2 };

function isoDate(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10);
}

export interface LocalClanDemoOptions {
  now?: () => number;
  /** 랜덤 베네핏/패널티 세트 번호 선택용 (테스트에서 고정 가능) */
  rng?: () => number;
}

export class LocalClanDemo {
  readonly me = { userId: DEMO_ME_ID, nickname: '길현(나)', mmr: 1320 };
  readonly clan: DemoClanInfo;
  readonly members: DemoMember[];
  readonly requests: ClanJoinRequestInfo[] = [];
  readonly leagues: LeagueState[] = [];
  readonly hallOfFameEntries: HallOfFameEntry[] = [];
  private activeLeagueId: string | null = null;
  private leagueSeq = 0;
  private hallOfFameSeq = 0;
  private queueLeagueId: string | null = null;
  private queueSolos = new Map<string, DemoQueueSolo>();
  private queuePairs = new Map<string, DemoQueuePair>();
  /** 7단계: leagueId → 포스트시즌 상태 */
  private postseasonByLeague = new Map<string, PostseasonState>();
  private readonly now: () => number;
  private readonly rng: () => number;

  constructor(options: LocalClanDemoOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.rng = options.rng ?? (() => Math.random());
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    this.clan = {
      id: 'demo-clan',
      name: DEMO_CLAN_NAME,
      tag: DEMO_CLAN_TAG,
      description: '체험 모드 — 샘플 멤버 8명과 함께 조장 선정부터 스네이크 드래프트, 대진표·순위표까지 직접 해 보세요.',
      notice: '체험 모드: 조장 3명을 지정하고 드래프트를 시작해 보세요. (팀당 인원 제한 없음)',
      inviteCode: DEMO_INVITE_CODE,
      joinPolicy: 'approval',
      leaderId: DEMO_ME_ID,
      createdAt: nowIso,
    };
    this.members = SAMPLE_MEMBERS.map((member, index) => ({
      ...member,
      role: index === 0 ? 'leader' : 'member',
      joinedAt: nowIso,
    }));
    this.requests.push({
      id: 'demo-req-1',
      clanId: this.clan.id,
      userId: PENDING_APPLICANT.userId,
      nickname: PENDING_APPLICANT.nickname,
      mmr: PENDING_APPLICANT.mmr,
      message: '체험 모드 가입 신청입니다. 승인하면 리그에 추가할 수 있어요.',
      status: 'pending',
      createdAt: nowIso,
    });
    this.seedHallOfFame(nowMs);
  }

  private seedHallOfFame(nowMs: number): void {
    const day = 24 * 60 * 60 * 1000;
    this.hallOfFameEntries.push(
      {
        id: 'demo-hof-2',
        clanId: this.clan.id,
        leagueId: null,
        season: '34회',
        championTeamId: null,
        championTeamName: '계전기 조',
        championCaptainId: null,
        championCaptainNickname: '계전기박사',
        mvpUserId: null,
        mvpNickname: '배선장인',
        pointsKingUserId: null,
        pointsKingNickname: '길현(나)',
        pointsKingPoints: 39,
        members: [
          { userId: 'demo-m6', nickname: '계전기박사' },
          { userId: 'demo-m3', nickname: '배선장인' },
          { userId: DEMO_ME_ID, nickname: '길현(나)' },
        ],
        recordedBy: DEMO_ME_ID,
        recordedAt: new Date(nowMs - 7 * day).toISOString(),
      },
      {
        id: 'demo-hof-1',
        clanId: this.clan.id,
        leagueId: null,
        season: '33회',
        championTeamId: null,
        championTeamName: '차단기 조',
        championCaptainId: null,
        championCaptainNickname: '불꽃전기',
        mvpUserId: null,
        mvpNickname: '변압기맨',
        pointsKingUserId: null,
        pointsKingNickname: '접지요정',
        pointsKingPoints: 36,
        members: [
          { userId: 'demo-m2', nickname: '불꽃전기' },
          { userId: 'demo-m7', nickname: '변압기맨' },
          { userId: 'demo-m5', nickname: '접지요정' },
        ],
        recordedBy: DEMO_ME_ID,
        recordedAt: new Date(nowMs - 21 * day).toISOString(),
      },
    );
    this.hallOfFameSeq = 34;
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private roleLabel(role: ClanRole): string {
    return CLAN_ROLE_LABELS[role];
  }

  private memberInfos(): ClanMemberInfo[] {
    return [...this.members]
      .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.joinedAt.localeCompare(b.joinedAt))
      .map((member) => ({
        userId: member.userId,
        nickname: member.nickname,
        role: member.role,
        roleLabel: this.roleLabel(member.role),
        mmr: member.mmr,
        joinedAt: member.joinedAt,
      }));
  }

  private leagueSummaries(): LeagueSummary[] {
    return this.leagues.map((league) => summarizeLeague(league)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  clanDetail(): ClanDetail {
    const members = this.memberInfos();
    const me = this.members.find((m) => m.userId === this.me.userId);
    return {
      id: this.clan.id,
      name: this.clan.name,
      tag: this.clan.tag,
      description: this.clan.description,
      notice: this.clan.notice,
      joinPolicy: this.clan.joinPolicy,
      inviteCode: this.clan.inviteCode,
      leaderId: this.clan.leaderId,
      leaderNickname: this.members.find((m) => m.userId === this.clan.leaderId)?.nickname ?? '클랜장',
      memberCount: members.length,
      createdAt: this.clan.createdAt,
      members,
      requests: this.requests.filter((request) => request.status === 'pending'),
      leagues: this.leagueSummaries(),
      hallOfFame: this.hallOfFameList(),
      myRole: me?.role ?? null,
      isMember: me !== undefined,
    };
  }

  private requireLeague(leagueId?: string | null): LeagueState {
    const id = leagueId ?? this.activeLeagueId;
    const league = id ? this.leagues.find((entry) => entry.id === id) : undefined;
    if (!league) throw new Error('체험 리그를 찾을 수 없습니다.');
    return league;
  }

  leagueDetail(leagueId?: string | null): LeagueDetail {
    const league = this.requireLeague(leagueId);
    const me = this.members.find((m) => m.userId === this.me.userId);
    return buildLeagueDetail(league, { viewerId: this.me.userId, viewerRole: me?.role ?? null });
  }

  activeLeagueDetail(): LeagueDetail | null {
    if (!this.activeLeagueId) return null;
    return this.leagueDetail(this.activeLeagueId);
  }

  /** 새 체험 리그 생성 — 샘플 멤버 전원이 자동으로 참가 신청된 상태로 시작 */
  createLeague(input: CreateLeagueRequest): LeagueDetail {
    this.leagueSeq += 1;
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const state = createLeagueState({
      id: `demo-league-${this.leagueSeq}`,
      clanId: this.clan.id,
      title: input.title,
      description: input.description ?? '',
      startDate: input.startDate,
      endDate: input.endDate,
      teamCount: input.teamCount,
      draftMode: input.draftMode ?? 'snake',
      allowMidLeagueJoin: input.allowMidLeagueJoin === true,
      ...(input.rules !== undefined ? { rules: input.rules } : {}),
      ...(input.draftLastRoundStartTeamIndex !== undefined
        ? { draftLastRoundStartTeamIndex: input.draftLastRoundStartTeamIndex }
        : {}),
      ...(input.endsAt !== undefined ? { endsAt: input.endsAt } : {}),
      createdBy: this.me.userId,
      now: nowIso,
    });
    for (const member of this.members) {
      engineJoinLeague(state, { userId: member.userId, nickname: member.nickname, mmr: member.mmr }, nowIso);
    }
    this.leagues.push(state);
    this.activeLeagueId = state.id;
    return this.leagueDetail(state.id);
  }

  /** 기본 체험 리그(3팀 · 스네이크 · 인원 상한 없음)를 바로 준비 */
  startDefaultLeague(): LeagueDetail {
    const nowMs = this.now();
    return this.createLeague({
      title: '12월 전기인 내전 리그 (체험)',
      description: '팀당 인원 제한 없음 · 스네이크 드래프트',
      startDate: isoDate(nowMs),
      endDate: isoDate(nowMs + 14 * 24 * 60 * 60 * 1000),
      teamCount: 3,
      draftMode: 'snake',
      allowMidLeagueJoin: false,
    });
  }

  openLeague(leagueId: string): LeagueDetail {
    this.requireLeague(leagueId);
    this.activeLeagueId = leagueId;
    return this.leagueDetail(leagueId);
  }

  toggleCaptain(userId: string): LeagueDetail {
    const league = this.requireLeague();
    engineToggleCaptain(league, userId, this.nowIso());
    return this.leagueDetail();
  }

  startDraft(): LeagueDetail {
    const league = this.requireLeague();
    engineStartDraft(league, this.nowIso());
    return this.leagueDetail();
  }

  /** 체험 모드에서는 현재 차례 조장이 대신 지명한다 (탭한 선수를 즉시 지명) */
  draftPick(userId: string): LeagueDetail {
    const league = this.requireLeague();
    const view = this.leagueDetail();
    const captainId = view.draft.currentCaptainId;
    if (!captainId) throw new Error('드래프트가 진행 중이 아닙니다.');
    engineDraftPick(league, captainId, userId, this.nowIso(), { allowProxy: false });
    return this.leagueDetail();
  }

  recordMatchResult(matchId: string, scoreA: number, scoreB: number): LeagueDetail {
    const league = this.requireLeague();
    engineRecordMatchResult(league, matchId, scoreA, scoreB, this.me.userId, this.nowIso());
    return this.leagueDetail();
  }

  completeLeague(): LeagueDetail {
    const league = this.requireLeague();
    engineCompleteLeague(league, this.nowIso());
    return this.leagueDetail();
  }

  setAllowMidLeagueJoin(allow: boolean): LeagueDetail {
    const league = this.requireLeague();
    engineUpdateLeagueSettings(league, { allowMidLeagueJoin: allow }, this.nowIso());
    return this.leagueDetail();
  }

  updateLeagueSettings(patch: Parameters<typeof engineUpdateLeagueSettings>[1]): LeagueDetail {
    const league = this.requireLeague();
    engineUpdateLeagueSettings(league, patch, this.nowIso());
    return this.leagueDetail();
  }

  addMemberToTeam(teamId: string, userId: string): LeagueDetail {
    const league = this.requireLeague();
    const member = this.members.find((entry) => entry.userId === userId);
    if (!member) throw new Error('클랜원을 찾을 수 없습니다.');
    engineAddTeamMember(
      league,
      teamId,
      { userId: member.userId, nickname: member.nickname, mmr: member.mmr },
      this.nowIso(),
    );
    return this.leagueDetail();
  }

  // -------------------------------------------------------------------------
  // 6단계 체험 모드 — 자동 2:2 매칭·깐부 제한·최대 판수·재난 판정·명예의 전당
  // -------------------------------------------------------------------------

  private ensureQueueLeague(league: LeagueState): void {
    if (this.queueLeagueId === league.id) return;
    this.queueLeagueId = league.id;
    this.queueSolos.clear();
    this.queuePairs.clear();
  }

  private queueTeamOf(league: LeagueState, userId: string) {
    return league.teams.find((team) => team.members.some((m) => m.userId === userId)) ?? null;
  }

  private queuePairKey(teamId: string, a: string, b: string): string {
    return `${teamId}:${[a, b].sort().join('+')}`;
  }

  private queueEligibility(
    league: LeagueState,
    userIds: [string, string],
  ): { blocked: boolean; blockReasons: string[]; warnings: string[] } {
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
    return { blocked: blockReasons.length > 0, blockReasons, warnings };
  }

  private removeQueueUser(userId: string): void {
    this.queueSolos.delete(userId);
    for (const pair of [...this.queuePairs.values()]) {
      if (!pair.members.some((m) => m.userId === userId)) continue;
      this.queuePairs.delete(pair.pairKey);
      const other = pair.members.find((m) => m.userId !== userId);
      if (other) {
        this.queueSolos.set(other.userId, { ...other, isDexMatch: pair.isDexMatch, blockReason: null });
      }
    }
  }

  /** 체험용 상대 대기열 — 다른 조 2개에서 이미 기다리던 페어를 준비한다 (첫 페어는 17분 선대기) */
  private seedDemoOpponents(league: LeagueState): void {
    const myTeam = this.queueTeamOf(league, this.me.userId);
    if (!myTeam) return;
    const otherTeams = league.teams.filter((team) => team.id !== myTeam.id && team.members.length >= 2);
    if (otherTeams.length === 0) return;
    // 체험 모드에서는 상대 조 대기 페어를 한 팀만(1페어) 준비해 내 페어와 바로 매칭되게 한다
    if (
      [...this.queuePairs.values()].some((pair) => pair.teamId !== myTeam.id) ||
      [...this.queueSolos.values()].some((solo) => solo.teamId !== myTeam.id)
    ) {
      return;
    }
    const represented = new Set<string>();
    const nowMs = this.now();
    const offsets = [17];
    let seeded = 0;
    for (const team of otherTeams) {
      if (represented.has(team.id)) continue;
      const a = team.members[0]!;
      const b = team.members[1]!;
      const key = this.queuePairKey(team.id, a.userId, b.userId);
      this.queuePairs.set(key, {
        pairKey: key,
        teamId: team.id,
        teamName: team.name,
        members: [
          { userId: a.userId, nickname: a.nickname, teamId: team.id, teamName: team.name, joinedAt: nowMs, isDexMatch: false, blockReason: null },
          { userId: b.userId, nickname: b.nickname, teamId: team.id, teamName: team.name, joinedAt: nowMs, isDexMatch: false, blockReason: null },
        ],
        isDexMatch: false,
        enqueuedAt: nowMs - (offsets[seeded] ?? 1) * 60_000,
      });
      represented.add(team.id);
      seeded += 1;
      if (seeded >= 1) break;
    }
  }

  private formDemoSoloPairs(league: LeagueState): void {
    const byTeam = new Map<string, DemoQueueSolo[]>();
    for (const solo of this.queueSolos.values()) {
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
          const elig = this.queueEligibility(league, [a.userId, b.userId]);
          if (elig.blocked) {
            lastBlock = elig.blockReasons.join(' ') || lastBlock;
            continue;
          }
          used.add(a.userId);
          used.add(b.userId);
          this.queueSolos.delete(a.userId);
          this.queueSolos.delete(b.userId);
          const key = this.queuePairKey(a.teamId, a.userId, b.userId);
          this.queuePairs.set(key, {
            pairKey: key,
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
          const current = this.queueSolos.get(a.userId);
          if (current) current.blockReason = lastBlock;
        }
      }
    }
  }

  private matchmakeDemo(league: LeagueState): LeagueQueueMatchInfo[] {
    const matched: LeagueQueueMatchInfo[] = [];
    let progress = true;
    while (progress) {
      progress = false;
      const pairs = [...this.queuePairs.values()].sort(
        (a, b) => a.enqueuedAt - b.enqueuedAt || a.pairKey.localeCompare(b.pairKey),
      );
      for (const a of pairs) {
        if (!this.queuePairs.has(a.pairKey)) continue;
        const aIds: [string, string] = [a.members[0].userId, a.members[1].userId];
        const aElig = this.queueEligibility(league, aIds);
        if (aElig.blocked) continue;
        for (const b of pairs) {
          if (b.pairKey === a.pairKey || !this.queuePairs.has(b.pairKey)) continue;
          if (a.teamId === b.teamId) continue;
          const bIds: [string, string] = [b.members[0].userId, b.members[1].userId];
          const bElig = this.queueEligibility(league, bIds);
          if (bElig.blocked) continue;
          const isDexMatch = a.isDexMatch || b.isDexMatch;
          const match = engineStartAutoLeagueMatch(
            league,
            {
              teamAId: a.teamId,
              teamBId: b.teamId,
              teamAPlayerIds: aIds,
              teamBPlayerIds: bIds,
              isDexMatch,
            },
            this.nowIso(),
          );
          this.queuePairs.delete(a.pairKey);
          this.queuePairs.delete(b.pairKey);
          for (const m of [...a.members, ...b.members]) this.queueSolos.delete(m.userId);
          matched.push({
            leagueId: league.id,
            matchId: match.id,
            roomId: null,
            teamAId: a.teamId,
            teamBId: b.teamId,
            teamAName: a.teamName,
            teamBName: b.teamName,
            teamAPlayerIds: aIds,
            teamBPlayerIds: bIds,
            teamAPlayerNicknames: [a.members[0].nickname, a.members[1].nickname],
            teamBPlayerNicknames: [b.members[0].nickname, b.members[1].nickname],
            isDexMatch,
            startedAt: match.startedAt ?? this.nowIso(),
            warnings: [...aElig.warnings, ...bElig.warnings],
          });
          progress = true;
          break;
        }
        if (progress) break;
      }
    }
    return matched;
  }

  leagueQueueSnapshot(leagueId?: string | null): LeagueQueueSnapshot {
    const league = this.requireLeague(leagueId);
    this.ensureQueueLeague(league);
    const rules = getLeagueRules(league);
    const nowMs = this.now();
    const waitedLabel = (ms: number) => {
      const sec = Math.max(0, Math.floor(ms / 1000));
      return sec >= 60 ? `${Math.floor(sec / 60)}분 ${sec % 60}초` : `${sec}초`;
    };
    const pairs = [...this.queuePairs.values()]
      .sort((a, b) => a.enqueuedAt - b.enqueuedAt || a.pairKey.localeCompare(b.pairKey))
      .map((pair) => {
        const waitedMs = Math.max(0, nowMs - pair.enqueuedAt);
        const userIds: [string, string] = [pair.members[0].userId, pair.members[1].userId];
        const elig = this.queueEligibility(league, userIds);
        return {
          pairKey: pair.pairKey,
          teamId: pair.teamId,
          teamName: pair.teamName,
          userIds,
          nicknames: [pair.members[0].nickname, pair.members[1].nickname] as [string, string],
          isDexMatch: pair.isDexMatch,
          enqueuedAt: new Date(pair.enqueuedAt).toISOString(),
          waitedMs,
          waitedLabel: waitedLabel(waitedMs),
          priority: waitedMs >= rules.priorityQueueMinutes * 60_000,
          blocked: elig.blocked,
          blockReasons: elig.blockReasons,
          warnings: elig.warnings,
        };
      });
    const solos = [...this.queueSolos.values()]
      .sort((a, b) => a.joinedAt - b.joinedAt || a.userId.localeCompare(b.userId))
      .map((solo) => {
        const waitedMs = Math.max(0, nowMs - solo.joinedAt);
        return {
          userId: solo.userId,
          nickname: solo.nickname,
          teamId: solo.teamId,
          teamName: solo.teamName,
          isDexMatch: solo.isDexMatch,
          enqueuedAt: new Date(solo.joinedAt).toISOString(),
          waitedMs,
          waitedLabel: waitedLabel(waitedMs),
          blocked: solo.blockReason !== null,
          blockReason: solo.blockReason,
        };
      });
    const myPair = pairs.find((p) => p.userIds.includes(this.me.userId));
    const mySolo = this.queueSolos.get(this.me.userId);
    const myEntry: LeagueQueueSnapshot['myEntry'] = myPair
      ? {
          mode: 'pair',
          pairKey: myPair.pairKey,
          isDexMatch: myPair.isDexMatch,
          enqueuedAt: myPair.enqueuedAt,
          blocked: myPair.blocked,
          blockReasons: myPair.blockReasons,
          warnings: myPair.warnings,
        }
      : mySolo
        ? {
            mode: 'solo',
            pairKey: null,
            isDexMatch: mySolo.isDexMatch,
            enqueuedAt: new Date(mySolo.joinedAt).toISOString(),
            blocked: mySolo.blockReason !== null,
            blockReasons: mySolo.blockReason ? [mySolo.blockReason] : [],
            warnings: [],
          }
        : null;
    return {
      leagueId: league.id,
      now: new Date(nowMs).toISOString(),
      priorityQueueMinutes: rules.priorityQueueMinutes,
      rules: {
        maxGamesPerPartnerPerDay: rules.maxGamesPerPartnerPerDay,
        maxGamesPerPlayer: rules.maxGamesPerPlayer,
      },
      pairs,
      solos,
      myEntry,
    };
  }

  joinLeagueQueue(input: JoinLeagueQueueRequest): {
    league: LeagueDetail;
    queue: LeagueQueueSnapshot;
    matched: LeagueQueueMatchInfo[];
    warnings: string[];
  } {
    const league = this.requireLeague();
    if (league.status !== 'ACTIVE') throw new Error('진행 중(ACTIVE)인 리그에서만 자동 매칭을 이용할 수 있습니다.');
    if (league.endsAt && this.now() > Date.parse(league.endsAt)) throw new Error('리그 종료 시각이 지났습니다.');
    this.ensureQueueLeague(league);
    const myTeam = this.queueTeamOf(league, this.me.userId);
    if (!myTeam) throw new Error('리그 팀에 배정된 클랜원만 자동 매칭에 참여할 수 있습니다.');
    this.removeQueueUser(this.me.userId);
    this.seedDemoOpponents(league);
    const nowMs = this.now();
    let warnings: string[] = [];

    if (input.mode === 'solo') {
      const mySolo: DemoQueueSolo = {
        userId: this.me.userId,
        nickname: this.me.nickname,
        teamId: myTeam.id,
        teamName: myTeam.name,
        joinedAt: nowMs,
        isDexMatch: input.isDexMatch === true,
        blockReason: null,
      };
      // 같은 조에서 함께 혼자 대기 중인 샘플 멤버(또는 새로 대기하는 것처럼 시뮬레이션할 팀원) 1명
      const waitingMate = [...this.queueSolos.values()].find(
        (s) => s.teamId === myTeam.id && s.userId !== mySolo.userId,
      );
      const mate = waitingMate
        ? null
        : myTeam.members.find(
            (m) =>
              m.userId !== this.me.userId &&
              !this.queueSolos.has(m.userId) &&
              ![...this.queuePairs.values()].some((p) => p.members.some((mm) => mm.userId === m.userId)),
          );
      const candidateId = waitingMate?.userId ?? mate?.userId ?? null;
      if (candidateId) {
        const elig = this.queueEligibility(league, [mySolo.userId, candidateId]);
        if (elig.blocked) throw new Error(elig.blockReasons.join(' '));
        warnings = elig.warnings;
      }
      this.queueSolos.set(mySolo.userId, mySolo);
      if (mate) {
        this.queueSolos.set(mate.userId, {
          userId: mate.userId,
          nickname: mate.nickname,
          teamId: myTeam.id,
          teamName: myTeam.name,
          joinedAt: nowMs,
          isDexMatch: false,
          blockReason: null,
        });
      }
      this.formDemoSoloPairs(league);
      const blocked = this.queueSolos.get(this.me.userId)?.blockReason;
      if (blocked) {
        this.removeQueueUser(this.me.userId);
        throw new Error(blocked);
      }
    } else if (input.mode === 'pair') {
      if (!input.partnerId) throw new Error('2인 페어 대기에는 같은 조 파트너가 필요합니다.');
      if (input.partnerId === this.me.userId) throw new Error('본인을 파트너로 지정할 수 없습니다.');
      const partner = myTeam.members.find((m) => m.userId === input.partnerId);
      if (!partner) throw new Error('같은 조 소속 클랜원만 2인 페어로 대기할 수 있습니다.');
      this.removeQueueUser(partner.userId);
      const userIds: [string, string] = [this.me.userId, partner.userId];
      const elig = this.queueEligibility(league, userIds);
      if (elig.blocked) throw new Error(elig.blockReasons.join(' '));
      warnings = elig.warnings;
      const key = this.queuePairKey(myTeam.id, this.me.userId, partner.userId);
      const base = { teamId: myTeam.id, teamName: myTeam.name, joinedAt: nowMs, isDexMatch: false, blockReason: null };
      this.queuePairs.set(key, {
        pairKey: key,
        teamId: myTeam.id,
        teamName: myTeam.name,
        members: [
          { ...base, userId: this.me.userId, nickname: this.me.nickname, isDexMatch: input.isDexMatch === true },
          { ...base, userId: partner.userId, nickname: partner.nickname, isDexMatch: input.isDexMatch === true },
        ],
        isDexMatch: input.isDexMatch === true,
        enqueuedAt: nowMs,
      });
    } else {
      throw new Error("대기 방식은 'solo' 또는 'pair' 여야 합니다.");
    }

    const matched = this.matchmakeDemo(league);
    return {
      league: this.leagueDetail(),
      queue: this.leagueQueueSnapshot(),
      matched,
      warnings,
    };
  }

  leaveLeagueQueue(): { league: LeagueDetail; queue: LeagueQueueSnapshot } {
    const league = this.requireLeague();
    this.ensureQueueLeague(league);
    this.removeQueueUser(this.me.userId);
    return { league: this.leagueDetail(), queue: this.leagueQueueSnapshot() };
  }

  resolveLeagueMatch(matchId: string, input: ResolveLeagueMatchRequest): LeagueDetail {
    const league = this.requireLeague();
    engineResolveLeagueMatch(league, matchId, input, this.me.userId, this.nowIso());
    return this.leagueDetail();
  }

  hallOfFameList(): HallOfFameEntry[] {
    return [...this.hallOfFameEntries].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  }

  addHallOfFame(input: AddHallOfFameRequest): HallOfFameEntry[] {
    const season = sanitizeOneLine(input.season, 40);
    const championTeamName = sanitizeOneLine(input.championTeamName, 40);
    if (!season || !championTeamName) throw new Error('회차와 우승 조는 필수입니다.');
    this.hallOfFameSeq += 1;
    const entry: HallOfFameEntry = {
      id: `demo-hof-${this.hallOfFameSeq}`,
      clanId: this.clan.id,
      leagueId: input.leagueId ?? null,
      season,
      championTeamId: null,
      championTeamName,
      championCaptainId: null,
      championCaptainNickname: sanitizeOneLine(input.championCaptainNickname ?? '', 24),
      mvpUserId: null,
      mvpNickname: sanitizeOneLine(input.mvpNickname ?? '', 24),
      pointsKingUserId: null,
      pointsKingNickname: sanitizeOneLine(input.pointsKingNickname ?? '', 24),
      pointsKingPoints: input.pointsKingPoints ?? null,
      members: (input.members ?? [])
        .map((member) => ({
          userId: member.userId ?? '',
          nickname: sanitizeOneLine(member.nickname, 24),
          ...(member.teamName ? { teamName: sanitizeOneLine(member.teamName, 40) } : {}),
        }))
        .filter((member) => member.nickname.length > 0),
      recordedBy: this.me.userId,
      recordedAt: this.nowIso(),
    };
    this.hallOfFameEntries.push(entry);
    return this.hallOfFameList();
  }

  // -------------------------------------------------------------------------
  // 7단계 체험 모드 — 포스트시즌 엔트리 선별 · 세트/에결 시리즈 · 지각/베네핏/패널티
  // -------------------------------------------------------------------------

  private requirePostseasonState(league: LeagueState): PostseasonState {
    const ps = this.postseasonByLeague.get(league.id);
    if (!ps) throw new Error('아직 포스트시즌이 시작되지 않았습니다. 클랜 관리자가 먼저 포스트시즌을 시작하세요.');
    return ps;
  }

  postseasonView(leagueId?: string | null): PostseasonView {
    const league = this.requireLeague(leagueId);
    const ps = this.postseasonByLeague.get(league.id) ?? null;
    return buildPostseasonView(league, ps, { viewerId: this.me.userId, viewerRole: this.myRole(), now: this.nowIso() });
  }

  startPostseason(input: StartPostseasonRequest = {}): PostseasonView {
    const league = this.requireLeague();
    if (this.postseasonByLeague.has(league.id)) throw new Error('이미 포스트시즌이 시작된 리그입니다.');
    const ps = engineStartPostseason(league, this.me.userId, this.nowIso(), { ...input, rng: this.rng });
    this.postseasonByLeague.set(league.id, ps);
    return this.postseasonView(league.id);
  }

  submitPostseasonLineup(seriesId: string, input: SubmitPostseasonLineupRequest): PostseasonView {
    const league = this.requireLeague();
    const ps = this.requirePostseasonState(league);
    const role = this.myRole();
    engineSubmitPostseasonLineup(league, ps, seriesId, this.me.userId, input, this.nowIso(), {
      canManage: role === 'leader' || role === 'officer',
    });
    return this.postseasonView(league.id);
  }

  recordPostseasonSetResult(seriesId: string, setNumber: number, input: RecordPostseasonSetRequest): PostseasonView {
    const league = this.requireLeague();
    const ps = this.requirePostseasonState(league);
    engineRecordPostseasonSetResult(league, ps, seriesId, setNumber, input, this.me.userId, this.nowIso());
    return this.postseasonView(league.id);
  }

  applyPostseasonModifiers(seriesId: string, input: ApplyPostseasonModifiersRequest): PostseasonView {
    const league = this.requireLeague();
    const ps = this.requirePostseasonState(league);
    engineApplyPostseasonModifiers(league, ps, seriesId, input, this.me.userId, this.nowIso());
    return this.postseasonView(league.id);
  }

  /** 시리즈/세트 예정 시각 설정 (체험 모드에서는 항상 클랜 관리자) */
  setPostseasonSchedule(seriesId: string, input: SetPostseasonScheduleRequest): PostseasonView {
    const league = this.requireLeague();
    const ps = this.requirePostseasonState(league);
    engineSetPostseasonSchedule(league, ps, seriesId, { scheduledAt: input.scheduledAt, setNumber: input.setNumber }, this.me.userId, this.nowIso(), {
      canManage: this.myRole() === 'leader' || this.myRole() === 'officer',
    });
    return this.postseasonView(league.id);
  }

  /** 세트 체크인 */
  checkInPostseasonSet(seriesId: string, setNumber: number, input: CheckInPostseasonSetRequest): PostseasonView {
    const league = this.requireLeague();
    const ps = this.requirePostseasonState(league);
    const role = this.myRole();
    engineCheckInPostseasonSet(league, ps, seriesId, setNumber, { teamId: input.teamId, checkedInAt: input.checkedInAt }, this.me.userId, this.nowIso(), {
      canManage: role === 'leader' || role === 'officer',
    });
    return this.postseasonView(league.id);
  }

  /** 사다리타기/핀볼 베네핏·패널티 세트 추첨 */
  drawPostseasonBenefit(seriesId: string, input: DrawPostseasonBenefitRequest): PostseasonView {
    const league = this.requireLeague();
    const ps = this.requirePostseasonState(league);
    engineDrawPostseasonBenefit(league, ps, seriesId, { method: input.method, seed: input.seed }, this.me.userId, this.nowIso());
    return this.postseasonView(league.id);
  }

  updateNotice(notice: string): void {
    this.clan.notice = sanitizeOneLine(notice, CLAN_NOTICE_MAX);
  }

  approveRequest(requestId: string): void {
    const request = this.requests.find((entry) => entry.id === requestId && entry.status === 'pending');
    if (!request) throw new Error('처리할 가입 신청이 없습니다.');
    request.status = 'approved';
    if (!this.members.some((member) => member.userId === request.userId)) {
      this.members.push({
        userId: request.userId,
        nickname: request.nickname,
        role: 'member',
        mmr: request.mmr,
        joinedAt: this.nowIso(),
      });
    }
  }

  rejectRequest(requestId: string): void {
    const request = this.requests.find((entry) => entry.id === requestId && entry.status === 'pending');
    if (!request) throw new Error('처리할 가입 신청이 없습니다.');
    request.status = 'rejected';
  }

  /** 체험 클랜의 내 역할 (체험에서는 항상 클랜장) */
  myRole(): ClanRoleType {
    return this.members.find((member) => member.userId === this.me.userId)?.role ?? 'member';
  }
}
