/**
 * 5단계 — 클랜·드래프트 체험 모드 (서버 없이 100% 로컬 동작)
 *
 * 샘플 클랜(클랜장 = 나 + 샘플 멤버 7명 = 8명, 대기 중 가입 신청 1명)을 만들고
 * @trickfour/game-engine 의 공용 순수 로직(스네이크 드래프트 · 라운드 로빈 대진표 · 순위표)을
 * 그대로 실행한다. 서버가 연결되면 appController 가 실제 REST API 로 투명하게 전환한다.
 */

import {
  addTeamMember as engineAddTeamMember,
  buildLeagueDetail,
  completeLeague as engineCompleteLeague,
  createLeagueState,
  draftPick as engineDraftPick,
  joinLeague as engineJoinLeague,
  recordMatchResult as engineRecordMatchResult,
  sanitizeOneLine,
  startDraft as engineStartDraft,
  summarizeLeague,
  toggleCaptain as engineToggleCaptain,
  updateLeagueSettings as engineUpdateLeagueSettings,
  CLAN_NOTICE_MAX,
  CLAN_ROLE_LABELS,
  type ClanRole,
  type LeagueDetail,
  type LeagueState,
  type LeagueSummary,
} from '@trickfour/game-engine';

import type {
  ClanDetail,
  ClanJoinRequestInfo,
  ClanMemberInfo,
  ClanRole as ClanRoleType,
  CreateLeagueRequest,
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
}

export class LocalClanDemo {
  readonly me = { userId: DEMO_ME_ID, nickname: '길현(나)', mmr: 1320 };
  readonly clan: DemoClanInfo;
  readonly members: DemoMember[];
  readonly requests: ClanJoinRequestInfo[] = [];
  readonly leagues: LeagueState[] = [];
  private activeLeagueId: string | null = null;
  private leagueSeq = 0;
  private readonly now: () => number;

  constructor(options: LocalClanDemoOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    const nowIso = new Date(this.now()).toISOString();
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
