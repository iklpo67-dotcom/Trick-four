/**
 * 5단계 — 클랜 · 내전 리그 서비스 (비즈니스 로직)
 *
 * - 클랜 생성/가입(초대 코드 · 공개 · 승인제)/역할/추방/위임/공지
 * - 내전 리그 생성/참가/조장 지정/드래프트/대진표/결과/순위표/종료
 * - 팀당 인원 상한 없음 · 팀 수는 2 이상 자유 · 진행 중 새 클랜원 추가는 allowMidLeagueJoin 옵션(기본 false)
 */

import { randomBytes, randomUUID } from 'node:crypto';
import {
  CLAN_DESCRIPTION_MAX,
  CLAN_NOTICE_MAX,
  CLAN_ROLE_LABELS,
  LEAGUE_DESCRIPTION_MAX,
  LeagueError,
  addTeamMember as engineAddTeamMember,
  applyPostseasonModifiers as engineApplyPostseasonModifiers,
  buildLeagueDetail,
  buildPostseasonView,
  checkInPostseasonSet as engineCheckInPostseasonSet,
  completeLeague as engineCompleteLeague,
  createLeagueState,
  draftPick as engineDraftPick,
  drawPostseasonBenefit as engineDrawPostseasonBenefit,
  expireLeagueIfNeeded,
  joinLeague as engineJoinLeague,
  leaveLeague as engineLeaveLeague,
  normalizeClanInviteCode,
  normalizeClanTag,
  recordMatchResult as engineRecordMatchResult,
  recordPostseasonSetResult as engineRecordPostseasonSetResult,
  resolveLeagueMatch as engineResolveLeagueMatch,
  sanitizeClanName,
  sanitizeOneLine,
  setCaptains as engineSetCaptains,
  setPostseasonSchedule as engineSetPostseasonSchedule,
  startAutoLeagueMatch as engineStartAutoLeagueMatch,
  startDraft as engineStartDraft,
  startPostseason as engineStartPostseason,
  submitPostseasonLineup as engineSubmitPostseasonLineup,
  summarizeLeague,
  toggleCaptain as engineToggleCaptain,
  updateLeagueSettings as engineUpdateLeagueSettings,
  type ClanRole,
  type HallOfFameEntry,
  type LeagueDetail,
  type LeagueMatch,
  type LeagueRules,
  type LeagueState,
  type PostseasonState,
  type PostseasonView,
  type ResolveLeagueMatchInput,
  type StartAutoLeagueMatchInput,
} from '@trickfour/game-engine';
import type { SessionUser } from '../auth/types.js';
import type {
  ClanDetail,
  ClanJoinRequestInfo,
  ClanJoinRequestRecord,
  ClanListResponse,
  ClanMemberInfo,
  ClanMemberRecord,
  ClanRecord,
  ClanSnapshot,
  ClanStore,
  ClanSummary,
} from './types.js';

/** HTTP 상태가 붙은 서비스 오류 */
export class ClanError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ClanError';
    this.status = status;
    this.code = code;
  }
}

function mapLeagueError(error: LeagueError): ClanError {
  switch (error.code) {
    case 'NOT_FOUND':
    case 'TEAM_NOT_FOUND':
    case 'MATCH_NOT_FOUND':
    case 'SERIES_NOT_FOUND':
    case 'SET_NOT_FOUND':
      return new ClanError(404, error.code, error.message);
    case 'FORBIDDEN':
    case 'NOT_CAPTAIN':
    case 'NOT_YOUR_PICK':
      return new ClanError(403, error.code, error.message);
    case 'LEAGUE_ENDED':
    case 'SAME_TEAM_MATCH':
    case 'PARTNER_LIMIT_EXCEEDED':
    case 'MAX_GAMES_REACHED':
    case 'INVALID_STATUS':
    case 'ALREADY_JOINED':
    case 'ALREADY_ASSIGNED':
    case 'MID_LEAGUE_JOIN_DISABLED':
    case 'MATCH_LOCKED':
    case 'CAPTAIN_LIMIT':
    case 'CAPTAIN_COUNT_MISMATCH':
    case 'NOT_JOINED':
    case 'NOT_PARTICIPANT':
    case 'NOT_IN_POOL':
    case 'POOL_EMPTY':
    case 'POSTSEASON_NOT_STARTED':
    case 'POSTSEASON_ALREADY_STARTED':
    case 'SERIES_COMPLETED':
    case 'INVALID_SET_NUMBER':
    case 'DUPLICATE_SET_PLAYER':
    case 'INELIGIBLE_PLAYER':
    case 'ACE_NOT_ALLOWED':
      return new ClanError(409, error.code, error.message);
    default:
      return new ClanError(400, error.code, error.message);
  }
}

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROLE_ORDER: Record<ClanRole, number> = { leader: 0, officer: 1, member: 2 };
const JOIN_REQUEST_MESSAGE_MAX = 100;

export interface ClanServiceOptions {
  store: ClanStore;
  now?: () => number;
  /** 최신 MMR 조회 (MatchStore.getRating) */
  mmrOf?: (userId: string) => number;
  newId?: () => string;
  /** 6자리 초대 코드 생성기 (테스트에서 고정값 주입 가능) */
  newInviteCode?: () => string;
  logger?: (level: 'info' | 'warn' | 'error', message: string, detail?: unknown) => void;
}

function isoNow(ms: number): string {
  return new Date(ms).toISOString();
}

function defaultInviteCode(): string {
  const bytes = randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i += 1) code += INVITE_ALPHABET[bytes[i]! % INVITE_ALPHABET.length];
  return code;
}

export interface CreateClanInput {
  name?: unknown;
  tag?: unknown;
  description?: unknown;
  notice?: unknown;
  joinPolicy?: unknown;
}

export interface JoinClanInput {
  clanId?: unknown;
  inviteCode?: unknown;
  message?: unknown;
}

export interface UpdateClanMemberInput {
  role?: unknown;
  kick?: unknown;
}

export interface CreateLeagueInput {
  title?: unknown;
  description?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  teamCount?: unknown;
  draftMode?: unknown;
  allowMidLeagueJoin?: unknown;
  rules?: unknown;
  draftLastRoundStartTeamIndex?: unknown;
  endsAt?: unknown;
}

export interface SetCaptainsInput {
  userId?: unknown;
  isCaptain?: unknown;
  captainIds?: unknown;
}

export class ClanService {
  readonly store: ClanStore;
  private readonly now: () => number;
  private readonly mmrOf: (userId: string) => number;
  private readonly newId: () => string;
  private readonly newInviteCode: () => string;
  private readonly log: (level: 'info' | 'warn' | 'error', message: string, detail?: unknown) => void;

  constructor(options: ClanServiceOptions) {
    this.store = options.store;
    this.now = options.now ?? (() => Date.now());
    this.mmrOf =
      options.mmrOf ??
      (() => 1200);
    this.newId = options.newId ?? (() => randomUUID());
    this.newInviteCode = options.newInviteCode ?? defaultInviteCode;
    this.log = options.logger ?? (() => undefined);
  }

  // -------------------------------------------------------------------------
  // 내부 헬퍼
  // -------------------------------------------------------------------------

  private mutate<T>(fn: (db: ClanSnapshot) => T): T {
    const db = this.store.read();
    try {
      const result = fn(db);
      this.store.commit(db);
      return result;
    } catch (error) {
      if (error instanceof LeagueError) throw mapLeagueError(error);
      throw error;
    }
  }

  private readWithExpiry<T>(fn: (db: ClanSnapshot) => T): T {
    const db = this.store.read();
    let changed = false;
    if (this.expireLeagues(db)) changed = true;
    let result: T;
    try {
      result = fn(db);
    } catch (error) {
      if (error instanceof LeagueError) throw mapLeagueError(error);
      throw error;
    }
    if (changed) this.store.commit(db);
    return result;
  }

  private expireLeagues(db: ClanSnapshot): boolean {
    let changed = false;
    const nowMs = this.now();
    for (const league of Object.values(db.leagues)) {
      if (expireLeagueIfNeeded(league, nowMs)) changed = true;
    }
    return changed;
  }

  private nowIso(): string {
    return isoNow(this.now());
  }

  private safeMmr(userId: string, fallback: number): number {
    try {
      const value = this.mmrOf(userId);
      return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
    } catch {
      return fallback;
    }
  }

  private requireClan(db: ClanSnapshot, clanId: string): ClanRecord {
    const clan = db.clans[clanId];
    if (!clan) throw new ClanError(404, 'CLAN_NOT_FOUND', '존재하지 않는 클랜입니다.');
    return clan;
  }

  private membersOf(db: ClanSnapshot, clanId: string): ClanMemberRecord[] {
    return db.members[clanId] ?? [];
  }

  private findMember(db: ClanSnapshot, clanId: string, userId: string): ClanMemberRecord | undefined {
    return this.membersOf(db, clanId).find((member) => member.userId === userId);
  }

  private roleOf(db: ClanSnapshot, clanId: string, userId: string): ClanRole | null {
    return this.findMember(db, clanId, userId)?.role ?? null;
  }

  private requireMember(db: ClanSnapshot, clanId: string, userId: string): ClanMemberRecord {
    const member = this.findMember(db, clanId, userId);
    if (!member) throw new ClanError(403, 'NOT_CLAN_MEMBER', '이 클랜의 클랜원만 할 수 있는 작업입니다.');
    return member;
  }

  private requireManager(db: ClanSnapshot, clanId: string, userId: string): ClanMemberRecord {
    const member = this.requireMember(db, clanId, userId);
    if (member.role !== 'leader' && member.role !== 'officer') {
      throw new ClanError(403, 'NOT_CLAN_MANAGER', '클랜장 또는 부클랜장만 할 수 있는 작업입니다.');
    }
    return member;
  }

  private clanOfUser(db: ClanSnapshot, userId: string): { clan: ClanRecord; role: ClanRole } | null {
    for (const [clanId, members] of Object.entries(db.members)) {
      const found = members.find((member) => member.userId === userId);
      if (found && db.clans[clanId]) return { clan: db.clans[clanId]!, role: found.role };
    }
    return null;
  }

  private memberInfo(member: ClanMemberRecord): ClanMemberInfo {
    return {
      userId: member.userId,
      nickname: member.nickname,
      role: member.role,
      roleLabel: CLAN_ROLE_LABELS[member.role],
      mmr: this.safeMmr(member.userId, member.mmr),
      joinedAt: member.joinedAt,
    };
  }

  private requestInfo(request: ClanJoinRequestRecord): ClanJoinRequestInfo {
    return {
      id: request.id,
      clanId: request.clanId,
      userId: request.userId,
      nickname: request.nickname,
      mmr: this.safeMmr(request.userId, request.mmr),
      message: request.message,
      status: request.status,
      createdAt: request.createdAt,
    };
  }

  private clanSummary(db: ClanSnapshot, clan: ClanRecord): ClanSummary {
    const members = this.membersOf(db, clan.id);
    const leader = members.find((member) => member.userId === clan.leaderId);
    const leagueCount = Object.values(db.leagues).filter((league) => league.clanId === clan.id).length;
    return {
      id: clan.id,
      name: clan.name,
      tag: clan.tag,
      description: clan.description,
      joinPolicy: clan.joinPolicy,
      memberCount: members.length,
      leagueCount,
      leaderNickname: leader?.nickname ?? '클랜장',
      createdAt: clan.createdAt,
    };
  }

  private clanDetail(db: ClanSnapshot, clan: ClanRecord, viewer: SessionUser | null): ClanDetail {
    const members = [...this.membersOf(db, clan.id)].sort(
      (a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.joinedAt.localeCompare(b.joinedAt),
    );
    const myRole = viewer ? this.roleOf(db, clan.id, viewer.userId) : null;
    const isMember = myRole !== null;
    const canSeeRequests = myRole === 'leader' || myRole === 'officer';
    const requests = canSeeRequests
      ? Object.values(db.requests)
          .filter((request) => request.clanId === clan.id && request.status === 'pending')
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .map((request) => this.requestInfo(request))
      : [];
    const leagues = Object.values(db.leagues)
      .filter((league) => league.clanId === clan.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((league) => summarizeLeague(league));
    return {
      id: clan.id,
      name: clan.name,
      tag: clan.tag,
      description: clan.description,
      notice: clan.notice,
      joinPolicy: clan.joinPolicy,
      inviteCode: isMember ? clan.inviteCode : null,
      leaderId: clan.leaderId,
      leaderNickname: members.find((member) => member.userId === clan.leaderId)?.nickname ?? '클랜장',
      memberCount: members.length,
      createdAt: clan.createdAt,
      members: members.map((member) => this.memberInfo(member)),
      requests,
      leagues,
      hallOfFame: this.hallOfFameOf(db, clan.id),
      myRole,
      isMember,
    };
  }

  private requireLeague(db: ClanSnapshot, leagueId: string): LeagueState {
    const league = db.leagues[leagueId];
    if (!league) throw new ClanError(404, 'LEAGUE_NOT_FOUND', '존재하지 않는 내전 리그입니다.');
    return league;
  }

  private hallOfFameOf(db: ClanSnapshot, clanId: string): HallOfFameEntry[] {
    const entries = db.hallOfFame?.[clanId] ?? [];
    return [...entries].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  }

  private leagueDetail(
    db: ClanSnapshot,
    league: LeagueState,
    viewer: SessionUser | null,
  ): LeagueDetail {
    const viewerRole = viewer ? this.roleOf(db, league.clanId, viewer.userId) : null;
    return buildLeagueDetail(league, { viewerId: viewer?.userId ?? null, viewerRole });
  }

  private uniqueInviteCode(db: ClanSnapshot): string {
    const existing = new Set(Object.values(db.clans).map((clan) => clan.inviteCode));
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const code = normalizeClanInviteCode(this.newInviteCode());
      if (code && !existing.has(code)) return code;
    }
    throw new ClanError(503, 'INVITE_CODE_EXHAUSTED', '초대 코드를 생성하지 못했습니다. 다시 시도해 주세요.');
  }

  private cancelPendingRequests(db: ClanSnapshot, userId: string, now: string): void {
    for (const request of Object.values(db.requests)) {
      if (request.userId === userId && request.status === 'pending') {
        request.status = 'rejected';
        request.decidedAt = now;
        request.decidedBy = 'system';
      }
    }
  }

  // -------------------------------------------------------------------------
  // 클랜
  // -------------------------------------------------------------------------

  listClans(viewer: SessionUser | null, options: { q?: string; limit?: number } = {}): ClanListResponse {
    const q = (options.q ?? '').trim().toLowerCase();
    const limitRaw = options.limit ?? 50;
    const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, Math.floor(limitRaw))) : 50;
    return this.readWithExpiry((db) => {
      const clans = Object.values(db.clans)
        .filter((clan) => {
          if (!q) return true;
          return (
            clan.name.toLowerCase().includes(q) ||
            clan.tag.toLowerCase().includes(q) ||
            clan.description.toLowerCase().includes(q)
          );
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
        .map((clan) => this.clanSummary(db, clan));
      const mine = viewer ? this.clanOfUser(db, viewer.userId) : null;
      return { clans, myClanId: mine?.clan.id ?? null, myRole: mine?.role ?? null };
    });
  }

  createClan(actor: SessionUser, input: CreateClanInput): ClanDetail {
    return this.mutate((db) => {
      const name = sanitizeClanName(input.name);
      if (!name) throw new ClanError(400, 'INVALID_CLAN_NAME', '클랜 이름은 2~24자로 입력하세요.');
      const tag = normalizeClanTag(input.tag);
      if (!tag) throw new ClanError(400, 'INVALID_CLAN_TAG', '클랜 태그는 2~5자의 영문/숫자/한글입니다.');
      let joinPolicy: 'open' | 'approval' = 'open';
      if (input.joinPolicy !== undefined) {
        if (input.joinPolicy !== 'open' && input.joinPolicy !== 'approval') {
          throw new ClanError(400, 'INVALID_JOIN_POLICY', '가입 방식은 open 또는 approval 이어야 합니다.');
        }
        joinPolicy = input.joinPolicy;
      }
      const description = input.description === undefined ? '' : sanitizeOneLine(input.description, CLAN_DESCRIPTION_MAX);
      const notice = input.notice === undefined ? '' : sanitizeOneLine(input.notice, CLAN_NOTICE_MAX);
      if (this.clanOfUser(db, actor.userId)) {
        throw new ClanError(409, 'ALREADY_IN_CLAN', '이미 다른 클랜에 가입되어 있습니다. 먼저 탈퇴해 주세요.');
      }
      const lowerName = name.toLowerCase();
      for (const existing of Object.values(db.clans)) {
        if (existing.name.toLowerCase() === lowerName) {
          throw new ClanError(409, 'CLAN_NAME_TAKEN', '이미 사용 중인 클랜 이름입니다.');
        }
        if (existing.tag === tag) {
          throw new ClanError(409, 'CLAN_TAG_TAKEN', '이미 사용 중인 클랜 태그입니다.');
        }
      }
      const now = this.nowIso();
      const id = this.newId();
      const clan: ClanRecord = {
        id,
        name,
        tag,
        description,
        notice,
        joinPolicy,
        inviteCode: this.uniqueInviteCode(db),
        leaderId: actor.userId,
        createdAt: now,
        updatedAt: now,
      };
      db.clans[id] = clan;
      db.members[id] = [
        {
          clanId: id,
          userId: actor.userId,
          nickname: actor.nickname,
          role: 'leader',
          mmr: this.safeMmr(actor.userId, 1200),
          joinedAt: now,
        },
      ];
      this.cancelPendingRequests(db, actor.userId, now);
      this.log('info', `clan created: ${clan.name} (${clan.tag}) by ${actor.userId}`);
      return this.clanDetail(db, clan, actor);
    });
  }

  getClan(clanId: string, viewer: SessionUser | null): ClanDetail {
    return this.readWithExpiry((db) => {
      const clan = this.requireClan(db, clanId);
      return this.clanDetail(db, clan, viewer);
    });
  }

  joinClan(
    actor: SessionUser,
    input: JoinClanInput,
  ): { joined: boolean; request: ClanJoinRequestInfo | null; clan: ClanDetail } {
    return this.mutate((db) => {
      if (this.clanOfUser(db, actor.userId)) {
        throw new ClanError(409, 'ALREADY_IN_CLAN', '이미 다른 클랜에 가입되어 있습니다. 먼저 탈퇴해 주세요.');
      }
      const now = this.nowIso();
      let clan: ClanRecord;
      let direct: boolean;
      const hasCode = typeof input.inviteCode === 'string' && input.inviteCode.trim().length > 0;
      if (hasCode) {
        const code = normalizeClanInviteCode(input.inviteCode);
        if (!code) throw new ClanError(400, 'INVALID_INVITE_CODE', '클랜 초대 코드는 영문 대문자/숫자 6자리입니다.');
        const found = Object.values(db.clans).find((entry) => entry.inviteCode === code);
        if (!found) throw new ClanError(404, 'CLAN_NOT_FOUND', '초대 코드에 해당하는 클랜이 없습니다.');
        clan = found;
        direct = true;
      } else if (typeof input.clanId === 'string' && input.clanId.length > 0) {
        clan = this.requireClan(db, input.clanId);
        direct = clan.joinPolicy === 'open';
      } else {
        throw new ClanError(400, 'INVALID_INPUT', '초대 코드(clanId 또는 inviteCode)가 필요합니다.');
      }

      const members = (db.members[clan.id] ??= []);
      if (members.some((member) => member.userId === actor.userId)) {
        throw new ClanError(409, 'ALREADY_IN_CLAN', '이미 이 클랜의 클랜원입니다.');
      }

      if (direct) {
        this.cancelPendingRequests(db, actor.userId, now);
        members.push({
          clanId: clan.id,
          userId: actor.userId,
          nickname: actor.nickname,
          role: 'member',
          mmr: this.safeMmr(actor.userId, 1200),
          joinedAt: now,
        });
        return { joined: true, request: null, clan: this.clanDetail(db, clan, actor) };
      }

      // 승인제: 이미 대기 중인 신청이 있으면 그대로 돌려준다
      const pending = Object.values(db.requests).find(
        (request) => request.clanId === clan.id && request.userId === actor.userId && request.status === 'pending',
      );
      if (pending) {
        return { joined: false, request: this.requestInfo(pending), clan: this.clanDetail(db, clan, actor) };
      }
      const request: ClanJoinRequestRecord = {
        id: this.newId(),
        clanId: clan.id,
        userId: actor.userId,
        nickname: actor.nickname,
        mmr: this.safeMmr(actor.userId, 1200),
        message: sanitizeOneLine(input.message ?? '', JOIN_REQUEST_MESSAGE_MAX),
        status: 'pending',
        createdAt: now,
        decidedAt: null,
        decidedBy: null,
      };
      db.requests[request.id] = request;
      return { joined: false, request: this.requestInfo(request), clan: this.clanDetail(db, clan, actor) };
    });
  }

  decideJoinRequest(actor: SessionUser, clanId: string, requestId: string, action: unknown): ClanDetail {
    if (action !== 'approve' && action !== 'reject') {
      throw new ClanError(400, 'INVALID_INPUT', 'action 은 approve 또는 reject 여야 합니다.');
    }
    return this.mutate((db) => {
      const clan = this.requireClan(db, clanId);
      this.requireManager(db, clanId, actor.userId);
      const request = db.requests[requestId];
      if (!request || request.clanId !== clanId) {
        throw new ClanError(404, 'REQUEST_NOT_FOUND', '존재하지 않는 가입 신청입니다.');
      }
      if (request.status !== 'pending') {
        throw new ClanError(409, 'REQUEST_ALREADY_DECIDED', '이미 처리된 가입 신청입니다.');
      }
      const now = this.nowIso();
      if (action === 'approve') {
        if (this.clanOfUser(db, request.userId)) {
          throw new ClanError(409, 'USER_ALREADY_IN_CLAN', '이미 다른 클랜에 가입한 사용자입니다.');
        }
        const members = (db.members[clanId] ??= []);
        if (!members.some((member) => member.userId === request.userId)) {
          members.push({
            clanId,
            userId: request.userId,
            nickname: request.nickname,
            role: 'member',
            mmr: this.safeMmr(request.userId, request.mmr),
            joinedAt: now,
          });
        }
        request.status = 'approved';
      } else {
        request.status = 'rejected';
      }
      request.decidedAt = now;
      request.decidedBy = actor.userId;
      return this.clanDetail(db, clan, actor);
    });
  }

  leaveClan(actor: SessionUser, clanId: string): { left: true; dissolved: boolean } {
    return this.mutate((db) => {
      this.requireClan(db, clanId);
      const member = this.requireMember(db, clanId, actor.userId);
      const members = this.membersOf(db, clanId);
      if (member.role === 'leader' && members.length > 1) {
        throw new ClanError(409, 'LEADER_CANNOT_LEAVE', '클랜장은 부클랜장/멤버에게 클랜장을 위임한 뒤 탈퇴할 수 있습니다.');
      }
      if (members.length <= 1) {
        // 마지막 클랜원 → 클랜 해산 (가입 신청·리그도 함께 정리)
        delete db.clans[clanId];
        delete db.members[clanId];
        for (const [id, request] of Object.entries(db.requests)) {
          if (request.clanId === clanId) delete db.requests[id];
        }
        for (const [id, league] of Object.entries(db.leagues)) {
          if (league.clanId === clanId) {
            delete db.leagues[id];
            delete db.postseason?.[id];
          }
        }
        delete db.hallOfFame?.[clanId];
        return { left: true, dissolved: true };
      }
      db.members[clanId] = members.filter((entry) => entry.userId !== actor.userId);
      return { left: true, dissolved: false };
    });
  }

  updateNotice(actor: SessionUser, clanId: string, notice: unknown): ClanDetail {
    if (typeof notice !== 'string') {
      throw new ClanError(400, 'INVALID_INPUT', '공지 내용을 문자열로 입력하세요.');
    }
    return this.mutate((db) => {
      const clan = this.requireClan(db, clanId);
      this.requireManager(db, clanId, actor.userId);
      clan.notice = sanitizeOneLine(notice, CLAN_NOTICE_MAX);
      clan.updatedAt = this.nowIso();
      return this.clanDetail(db, clan, actor);
    });
  }

  updateMember(actor: SessionUser, clanId: string, targetUserId: string, patch: UpdateClanMemberInput): ClanDetail {
    return this.mutate((db) => {
      const clan = this.requireClan(db, clanId);
      const actorMember = this.requireManager(db, clanId, actor.userId);
      const target = this.findMember(db, clanId, targetUserId);
      if (!target) throw new ClanError(404, 'MEMBER_NOT_FOUND', '클랜원을 찾을 수 없습니다.');
      const now = this.nowIso();

      if (patch.kick === true) {
        if (target.userId === actor.userId) {
          throw new ClanError(400, 'CANNOT_KICK_SELF', '본인은 추방할 수 없습니다.');
        }
        if (target.role === 'leader') {
          throw new ClanError(403, 'CANNOT_KICK_LEADER', '클랜장은 추방할 수 없습니다.');
        }
        if (actorMember.role === 'officer' && target.role !== 'member') {
          throw new ClanError(403, 'FORBIDDEN', '부클랜장은 일반 멤버만 추방할 수 있습니다.');
        }
        db.members[clanId] = this.membersOf(db, clanId).filter((member) => member.userId !== targetUserId);
        return this.clanDetail(db, clan, actor);
      }

      if (patch.role !== undefined) {
        const role = patch.role;
        if (role !== 'leader' && role !== 'officer' && role !== 'member') {
          throw new ClanError(400, 'INVALID_ROLE', '역할은 leader, officer, member 중 하나입니다.');
        }
        if (role === 'leader') {
          if (actorMember.role !== 'leader') {
            throw new ClanError(403, 'LEADER_ONLY', '클랜장 위임은 클랜장만 할 수 있습니다.');
          }
          if (target.userId === actor.userId) {
            throw new ClanError(400, 'INVALID_INPUT', '이미 클랜장입니다.');
          }
          actorMember.role = 'member';
          target.role = 'leader';
          clan.leaderId = target.userId;
          clan.updatedAt = now;
          return this.clanDetail(db, clan, actor);
        }
        if (actorMember.role !== 'leader') {
          throw new ClanError(403, 'LEADER_ONLY', '역할 변경은 클랜장만 할 수 있습니다.');
        }
        if (target.role === 'leader') {
          throw new ClanError(409, 'INVALID_INPUT', '클랜장 역할은 다른 클랜원에게 위임(role: leader)으로만 넘길 수 있습니다.');
        }
        target.role = role;
        clan.updatedAt = now;
        return this.clanDetail(db, clan, actor);
      }

      throw new ClanError(400, 'INVALID_INPUT', 'role 또는 kick: true 를 지정하세요.');
    });
  }

  // -------------------------------------------------------------------------
  // 내전 리그
  // -------------------------------------------------------------------------

  createLeague(actor: SessionUser, clanId: string, input: CreateLeagueInput): LeagueDetail {
    if (input.draftMode !== undefined && input.draftMode !== 'snake' && input.draftMode !== 'linear') {
      throw new ClanError(400, 'INVALID_INPUT', '드래프트 방식은 snake 또는 linear 입니다.');
    }
    if (input.allowMidLeagueJoin !== undefined && typeof input.allowMidLeagueJoin !== 'boolean') {
      throw new ClanError(400, 'INVALID_INPUT', 'allowMidLeagueJoin 은 true/false 여야 합니다.');
    }
    return this.mutate((db) => {
      this.requireClan(db, clanId);
      this.requireManager(db, clanId, actor.userId);
      const state = createLeagueState({
        id: this.newId(),
        clanId,
        title: typeof input.title === 'string' ? input.title : '',
        description: typeof input.description === 'string' ? sanitizeOneLine(input.description, LEAGUE_DESCRIPTION_MAX) : '',
        startDate: typeof input.startDate === 'string' ? input.startDate : '',
        endDate: typeof input.endDate === 'string' ? input.endDate : '',
        teamCount: typeof input.teamCount === 'number' ? input.teamCount : Number.NaN,
        draftMode: input.draftMode === 'linear' ? 'linear' : 'snake',
        allowMidLeagueJoin: input.allowMidLeagueJoin === true,
        ...(input.rules !== undefined ? { rules: input.rules as Partial<LeagueRules> } : {}),
        ...(input.draftLastRoundStartTeamIndex !== undefined
          ? { draftLastRoundStartTeamIndex: input.draftLastRoundStartTeamIndex as number | null }
          : {}),
        ...(input.endsAt !== undefined ? { endsAt: input.endsAt as string | null } : {}),
        createdBy: actor.userId,
        now: this.nowIso(),
      });
      db.leagues[state.id] = state;
      this.log('info', `clan league created: ${state.title} (${state.id}) clan=${clanId}`);
      return this.leagueDetail(db, state, actor);
    });
  }

  getLeague(leagueId: string, viewer: SessionUser | null): LeagueDetail {
    return this.readWithExpiry((db) => {
      const league = this.requireLeague(db, leagueId);
      return this.leagueDetail(db, league, viewer);
    });
  }

  joinLeague(actor: SessionUser, leagueId: string): LeagueDetail {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireMember(db, league.clanId, actor.userId);
      engineJoinLeague(
        league,
        { userId: actor.userId, nickname: actor.nickname, mmr: this.safeMmr(actor.userId, 1200) },
        this.nowIso(),
      );
      return this.leagueDetail(db, league, actor);
    });
  }

  leaveLeague(actor: SessionUser, leagueId: string): LeagueDetail {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      engineLeaveLeague(league, actor.userId, this.nowIso());
      return this.leagueDetail(db, league, actor);
    });
  }

  setCaptains(actor: SessionUser, leagueId: string, input: SetCaptainsInput): LeagueDetail {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireManager(db, league.clanId, actor.userId);
      const now = this.nowIso();
      if (Array.isArray(input.captainIds)) {
        if (!input.captainIds.every((id): id is string => typeof id === 'string')) {
          throw new ClanError(400, 'INVALID_INPUT', 'captainIds 는 사용자 ID 문자열 배열이어야 합니다.');
        }
        engineSetCaptains(league, input.captainIds, now);
      } else if (typeof input.userId === 'string' && input.userId.length > 0) {
        engineToggleCaptain(league, input.userId, now);
      } else {
        throw new ClanError(400, 'INVALID_INPUT', 'userId 또는 captainIds 가 필요합니다.');
      }
      return this.leagueDetail(db, league, actor);
    });
  }

  startDraft(actor: SessionUser, leagueId: string): LeagueDetail {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireManager(db, league.clanId, actor.userId);
      engineStartDraft(league, this.nowIso());
      return this.leagueDetail(db, league, actor);
    });
  }

  draftPick(actor: SessionUser, leagueId: string, targetUserId: unknown): LeagueDetail {
    if (typeof targetUserId !== 'string' || targetUserId.length === 0) {
      throw new ClanError(400, 'INVALID_INPUT', '지명할 선수(userId)가 필요합니다.');
    }
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      const role = this.roleOf(db, league.clanId, actor.userId);
      if (!role) throw new ClanError(403, 'NOT_CLAN_MEMBER', '이 클랜의 클랜원만 드래프트에 참여할 수 있습니다.');
      engineDraftPick(league, actor.userId, targetUserId, this.nowIso(), {
        allowProxy: role === 'leader' || role === 'officer',
      });
      return this.leagueDetail(db, league, actor);
    });
  }

  recordMatchResult(
    actor: SessionUser,
    leagueId: string,
    matchId: string,
    scoreA: unknown,
    scoreB: unknown,
  ): LeagueDetail {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireManager(db, league.clanId, actor.userId);
      engineRecordMatchResult(league, matchId, scoreA, scoreB, actor.userId, this.nowIso());
      return this.leagueDetail(db, league, actor);
    });
  }

  completeLeague(actor: SessionUser, leagueId: string): LeagueDetail {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireManager(db, league.clanId, actor.userId);
      engineCompleteLeague(league, this.nowIso());
      return this.leagueDetail(db, league, actor);
    });
  }

  updateLeagueSettings(
    actor: SessionUser,
    leagueId: string,
    patch: {
      allowMidLeagueJoin?: unknown;
      rules?: unknown;
      draftLastRoundStartTeamIndex?: unknown;
      endsAt?: unknown;
    },
  ): LeagueDetail {
    if (patch.allowMidLeagueJoin !== undefined && typeof patch.allowMidLeagueJoin !== 'boolean') {
      throw new ClanError(400, 'INVALID_INPUT', 'allowMidLeagueJoin 은 true/false 여야 합니다.');
    }
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireManager(db, league.clanId, actor.userId);
      engineUpdateLeagueSettings(
        league,
        {
          ...(typeof patch.allowMidLeagueJoin === 'boolean' ? { allowMidLeagueJoin: patch.allowMidLeagueJoin } : {}),
          ...(patch.rules !== undefined ? { rules: patch.rules as Partial<LeagueRules> } : {}),
          ...(patch.draftLastRoundStartTeamIndex !== undefined
            ? { draftLastRoundStartTeamIndex: patch.draftLastRoundStartTeamIndex as number | null }
            : {}),
          ...(patch.endsAt !== undefined ? { endsAt: patch.endsAt as string | null } : {}),
        },
        this.nowIso(),
      );
      return this.leagueDetail(db, league, actor);
    });
  }

  /** 진행 중(ACTIVE) 리그에 새 클랜원을 원하는 팀에 추가 배정 (allowMidLeagueJoin 필요) */
  addTeamMember(actor: SessionUser, leagueId: string, teamId: string, userId: unknown): LeagueDetail {
    if (typeof userId !== 'string' || userId.length === 0) {
      throw new ClanError(400, 'INVALID_INPUT', '추가할 클랜원(userId)이 필요합니다.');
    }
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireManager(db, league.clanId, actor.userId);
      const target = this.findMember(db, league.clanId, userId);
      if (!target) {
        throw new ClanError(404, 'CLAN_MEMBER_NOT_FOUND', '이 클랜의 클랜원만 리그 팀에 추가할 수 있습니다.');
      }
      engineAddTeamMember(
        league,
        teamId,
        { userId: target.userId, nickname: target.nickname, mmr: this.safeMmr(target.userId, target.mmr) },
        this.nowIso(),
      );
      return this.leagueDetail(db, league, actor);
    });
  }

  // -------------------------------------------------------------------------
  // 6단계 — 일반/탈주/재난 판정 · 자동 매칭 내부 API · 명예의 전당
  // -------------------------------------------------------------------------

  /** 일반/탈주/재난 판정 결과 반영 (클랜 관리자) */
  resolveLeagueMatch(
    actor: SessionUser,
    leagueId: string,
    matchId: string,
    input: ResolveLeagueMatchInput,
  ): LeagueDetail {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireManager(db, league.clanId, actor.userId);
      engineResolveLeagueMatch(league, matchId, input, actor.userId, this.nowIso());
      return this.leagueDetail(db, league, actor);
    });
  }

  /** 자동 매칭 큐·방 정산에서 쓰는 내부 결과 반영 (인증된 시스템 경로) */
  resolveLeagueMatchInternal(
    leagueId: string,
    matchId: string,
    input: ResolveLeagueMatchInput,
    actorId: string,
    nowIso: string = this.nowIso(),
  ): LeagueDetail | null {
    return this.mutate((db) => {
      const league = db.leagues[leagueId];
      if (!league) return null;
      engineResolveLeagueMatch(league, matchId, input, actorId, nowIso);
      return this.leagueDetail(db, league, null);
    });
  }

  /** 리그 상태 스냅샷 (자동 매칭 큐가 규정·팀·경기 기록을 읽는다) */
  getLeagueSnapshot(leagueId: string): LeagueState {
    return this.readWithExpiry((db) => this.requireLeague(db, leagueId));
  }

  /** 자동 매칭으로 만들어진 리그 경기 레코드 시작 */
  startAutoLeagueMatch(leagueId: string, input: StartAutoLeagueMatchInput): LeagueMatch {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      return engineStartAutoLeagueMatch(league, input, this.nowIso());
    });
  }

  /** 명예의 전당 조회 (클랜원·비회원 모두 읽기 가능) */
  getHallOfFame(clanId: string): { clanId: string; entries: HallOfFameEntry[] } {
    return this.readWithExpiry((db) => {
      this.requireClan(db, clanId);
      return { clanId, entries: this.hallOfFameOf(db, clanId) };
    });
  }

  /** 명예의 전당 등록 (클랜 관리자) — 회차·우승 조·조장·MVP·승점왕·조원 명단 */
  addHallOfFame(
    actor: SessionUser,
    clanId: string,
    input: Record<string, unknown>,
  ): { entry: HallOfFameEntry; entries: HallOfFameEntry[] } {
    const season = sanitizeOneLine(typeof input.season === 'string' ? input.season : '', 40);
    const championTeamName = sanitizeOneLine(typeof input.championTeamName === 'string' ? input.championTeamName : '', 40);
    if (season.length < 1 || championTeamName.length < 1) {
      throw new ClanError(400, 'INVALID_INPUT', '회차(season)와 우승 조(championTeamName)는 필수입니다.');
    }
    const championCaptainNickname = sanitizeOneLine(
      typeof input.championCaptainNickname === 'string' ? input.championCaptainNickname : '',
      24,
    );
    const mvpNickname = sanitizeOneLine(typeof input.mvpNickname === 'string' ? input.mvpNickname : '', 24);
    const pointsKingNickname = sanitizeOneLine(
      typeof input.pointsKingNickname === 'string' ? input.pointsKingNickname : '',
      24,
    );
    let pointsKingPoints: number | null = null;
    if (input.pointsKingPoints !== undefined && input.pointsKingPoints !== null && input.pointsKingPoints !== '') {
      if (
        typeof input.pointsKingPoints !== 'number' ||
        !Number.isInteger(input.pointsKingPoints) ||
        input.pointsKingPoints < -100000 ||
        input.pointsKingPoints > 100000
      ) {
        throw new ClanError(400, 'INVALID_INPUT', '승점왕 점수(pointsKingPoints)는 정수여야 합니다.');
      }
      pointsKingPoints = input.pointsKingPoints;
    }
    const rawMembers = Array.isArray(input.members) ? input.members : [];
    if (rawMembers.length > 60) {
      throw new ClanError(400, 'INVALID_INPUT', '조원 명단은 60명 이하로 입력하세요.');
    }
    const members = rawMembers
      .map((raw) => {
        if (typeof raw === 'string') {
          const nickname = sanitizeOneLine(raw, 24);
          return nickname ? { userId: '', nickname } : null;
        }
        if (raw && typeof raw === 'object') {
          const entry = raw as { userId?: unknown; nickname?: unknown; teamName?: unknown };
          const nickname = sanitizeOneLine(typeof entry.nickname === 'string' ? entry.nickname : '', 24);
          if (!nickname) return null;
          return {
            userId: sanitizeOneLine(typeof entry.userId === 'string' ? entry.userId : '', 64),
            nickname,
            ...(typeof entry.teamName === 'string' && entry.teamName.trim().length > 0
              ? { teamName: sanitizeOneLine(entry.teamName, 40) }
              : {}),
          };
        }
        return null;
      })
      .filter((entry): entry is { userId: string; nickname: string; teamName?: string } => entry !== null);

    return this.mutate((db) => {
      const clan = this.requireClan(db, clanId);
      this.requireManager(db, clanId, actor.userId);
      const now = this.nowIso();
      const leagueId = typeof input.leagueId === 'string' && input.leagueId.length > 0 ? input.leagueId : null;
      const entry: HallOfFameEntry = {
        id: this.newId(),
        clanId,
        leagueId,
        season,
        championTeamId: typeof input.championTeamId === 'string' && input.championTeamId.length > 0 ? input.championTeamId : null,
        championTeamName,
        championCaptainId:
          typeof input.championCaptainId === 'string' && input.championCaptainId.length > 0
            ? input.championCaptainId
            : null,
        championCaptainNickname,
        mvpUserId: typeof input.mvpUserId === 'string' && input.mvpUserId.length > 0 ? input.mvpUserId : null,
        mvpNickname,
        pointsKingUserId:
          typeof input.pointsKingUserId === 'string' && input.pointsKingUserId.length > 0
            ? input.pointsKingUserId
            : null,
        pointsKingNickname,
        pointsKingPoints,
        members,
        recordedBy: actor.userId,
        recordedAt: now,
      };
      db.hallOfFame = db.hallOfFame ?? {};
      db.hallOfFame[clanId] = [...(db.hallOfFame[clanId] ?? []), entry];
      clan.updatedAt = now;
      return { entry, entries: this.hallOfFameOf(db, clanId) };
    });
  }

  // -------------------------------------------------------------------------
  // 7단계 — 포스트시즌 (조장 엔트리 선별 · 세트/에결 시리즈 · 지각/베네핏/패널티)
  // -------------------------------------------------------------------------

  private postseasonOf(db: ClanSnapshot, leagueId: string): PostseasonState | null {
    return db.postseason?.[leagueId] ?? null;
  }

  private requirePostseason(db: ClanSnapshot, leagueId: string): PostseasonState {
    const ps = this.postseasonOf(db, leagueId);
    if (!ps) {
      throw new ClanError(409, 'POSTSEASON_NOT_STARTED', '아직 포스트시즌이 시작되지 않았습니다. 클랜 관리자가 먼저 포스트시즌을 시작하세요.');
    }
    return ps;
  }

  private postseasonView(db: ClanSnapshot, league: LeagueState, viewer: SessionUser | null): PostseasonView {
    const ps = this.postseasonOf(db, league.id);
    const viewerRole = viewer ? this.roleOf(db, league.clanId, viewer.userId) : null;
    return buildPostseasonView(league, ps, { viewerId: viewer?.userId ?? null, viewerRole, now: this.nowIso() });
  }

  /** 포스트시즌 시작 (클랜 관리자) — 정규 순위 기반 시리즈·자동 포맷·베네핏/패널티 초안 생성 */
  startPostseason(actor: SessionUser, leagueId: string, input: Record<string, unknown> = {}): PostseasonView {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireManager(db, league.clanId, actor.userId);
      if (this.postseasonOf(db, leagueId)) {
        throw new ClanError(409, 'POSTSEASON_ALREADY_STARTED', '이미 포스트시즌이 시작된 리그입니다.');
      }
      const ps = engineStartPostseason(league, actor.userId, this.nowIso(), {
        maxSets: input.maxSets,
        winsRequired: input.winsRequired,
        hasAceMatch: input.hasAceMatch,
        minGamesForPostseason: input.minGamesForPostseason,
        allowIneligiblePlayers: input.allowIneligiblePlayers,
        allowDuplicateSetPlayers: input.allowDuplicateSetPlayers,
        voiceChatRequired: input.voiceChatRequired,
      });
      db.postseason = db.postseason ?? {};
      db.postseason[leagueId] = ps;
      this.log('info', `postseason started: league=${leagueId} by ${actor.userId} series=${ps.series.length}`);
      return this.postseasonView(db, league, actor);
    });
  }

  /** 포스트시즌 조회 — 시리즈·엔트리·자격 충족 여부·베네핏/패널티·화공 필수 안내 */
  getPostseason(leagueId: string, viewer: SessionUser | null): PostseasonView {
    return this.readWithExpiry((db) => {
      const league = this.requireLeague(db, leagueId);
      return this.postseasonView(db, league, viewer);
    });
  }

  /** 조장(또는 관리자 대리)의 세트별 2인 페어 / 에결 멤버 제출 */
  submitPostseasonLineup(
    actor: SessionUser,
    leagueId: string,
    seriesId: string,
    input: Record<string, unknown>,
  ): PostseasonView {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      const role = this.roleOf(db, league.clanId, actor.userId);
      if (!role) throw new ClanError(403, 'NOT_CLAN_MEMBER', '이 클랜의 클랜원만 포스트시즌 엔트리를 제출할 수 있습니다.');
      const ps = this.requirePostseason(db, leagueId);
      engineSubmitPostseasonLineup(
        league,
        ps,
        seriesId,
        actor.userId,
        { teamId: input.teamId, sets: input.sets, acePlayerIds: input.acePlayerIds },
        this.nowIso(),
        { canManage: role === 'leader' || role === 'officer' },
      );
      return this.postseasonView(db, league, actor);
    });
  }

  /** 세트 결과 입력 — 점수 + 베네핏/패널티(±100) + 지각(5분 -100점 / 15분 탈주패) (클랜 관리자) */
  recordPostseasonSetResult(
    actor: SessionUser,
    leagueId: string,
    seriesId: string,
    setNumber: unknown,
    input: Record<string, unknown>,
  ): PostseasonView {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireManager(db, league.clanId, actor.userId);
      const ps = this.requirePostseason(db, leagueId);
      engineRecordPostseasonSetResult(
        league,
        ps,
        seriesId,
        setNumber,
        {
          scoreA: input.scoreA,
          scoreB: input.scoreB,
          adjustmentA: input.adjustmentA,
          adjustmentB: input.adjustmentB,
          lateMinutes: input.lateMinutes,
          lateTeamId: input.lateTeamId,
          actualStartedAt: input.actualStartedAt,
          note: input.note,
        },
        actor.userId,
        this.nowIso(),
      );
      return this.postseasonView(db, league, actor);
    });
  }

  /** 포스트시즌 시리즈/세트 예정 시각 설정·수정 (클랜 관리자) */
  setPostseasonSchedule(
    actor: SessionUser,
    leagueId: string,
    seriesId: string,
    input: Record<string, unknown>,
  ): PostseasonView {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireManager(db, league.clanId, actor.userId);
      const ps = this.requirePostseason(db, leagueId);
      engineSetPostseasonSchedule(
        league,
        ps,
        seriesId,
        { scheduledAt: input.scheduledAt, setNumber: input.setNumber },
        actor.userId,
        this.nowIso(),
        { canManage: true },
      );
      return this.postseasonView(db, league, actor);
    });
  }

  /** 세트 체크인 시각 기록 — 해당 조 소속 조장/멤버 또는 클랜 관리자 */
  checkInPostseasonSet(
    actor: SessionUser,
    leagueId: string,
    seriesId: string,
    setNumber: unknown,
    input: Record<string, unknown>,
  ): PostseasonView {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      const role = this.roleOf(db, league.clanId, actor.userId);
      if (!role) throw new ClanError(403, 'NOT_CLAN_MEMBER', '이 클랜의 클랜원만 체크인할 수 있습니다.');
      const ps = this.requirePostseason(db, leagueId);
      engineCheckInPostseasonSet(
        league,
        ps,
        seriesId,
        setNumber,
        { teamId: input.teamId, checkedInAt: input.checkedInAt },
        actor.userId,
        this.nowIso(),
        { canManage: role === 'leader' || role === 'officer' },
      );
      return this.postseasonView(db, league, actor);
    });
  }

  /** 베네핏/패널티 세트 추첨 — 사다리타기/핀볼 시드 결과 저장 (클랜 관리자) */
  drawPostseasonBenefit(
    actor: SessionUser,
    leagueId: string,
    seriesId: string,
    input: Record<string, unknown>,
  ): PostseasonView {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireManager(db, league.clanId, actor.userId);
      const ps = this.requirePostseason(db, leagueId);
      engineDrawPostseasonBenefit(
        league,
        ps,
        seriesId,
        { method: input.method, seed: input.seed },
        actor.userId,
        this.nowIso(),
      );
      return this.postseasonView(db, league, actor);
    });
  }

  /** 순위별 베네핏/패널티(±100점) 및 1등조 조합 금지 메모 적용 (클랜 관리자) */
  applyPostseasonModifiers(
    actor: SessionUser,
    leagueId: string,
    seriesId: string,
    input: Record<string, unknown>,
  ): PostseasonView {
    return this.mutate((db) => {
      const league = this.requireLeague(db, leagueId);
      this.requireManager(db, league.clanId, actor.userId);
      const ps = this.requirePostseason(db, leagueId);
      engineApplyPostseasonModifiers(
        league,
        ps,
        seriesId,
        { teams: input.teams, notes: input.notes, applied: input.applied },
        actor.userId,
        this.nowIso(),
      );
      return this.postseasonView(db, league, actor);
    });
  }

  stats(): { clans: number; leagues: number } {
    const db = this.store.read();
    return { clans: Object.keys(db.clans).length, leagues: Object.keys(db.leagues).length };
  }
}
