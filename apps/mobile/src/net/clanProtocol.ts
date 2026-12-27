/**
 * 5단계 — 클랜·내전 리그 API 응답 타입 미러
 *
 * 서버(apps/server/src/clans/types.ts)와 @trickfour/game-engine 의 공용 타입을 클라이언트에서 쓴다.
 * 리그 상태·순위표·드래프트 순서 등은 game-engine 의 공용 순수 로직 타입을 그대로 가져온다.
 */

import type {
  ClanJoinPolicy,
  ClanRole,
  DraftMode,
  LeagueDetail,
  LeagueErrorCode,
  LeagueStatus,
  LeagueSummary,
  StandingRow,
} from '@trickfour/game-engine';

export type {
  ClanJoinPolicy,
  ClanRole,
  DraftMode,
  LeagueDetail,
  LeagueErrorCode,
  LeagueStatus,
  LeagueSummary,
  StandingRow,
};

export interface ClanSummary {
  id: string;
  name: string;
  tag: string;
  description: string;
  joinPolicy: ClanJoinPolicy;
  memberCount: number;
  leagueCount: number;
  leaderNickname: string;
  createdAt: string;
}

export interface ClanMemberInfo {
  userId: string;
  nickname: string;
  role: ClanRole;
  roleLabel: string;
  mmr: number;
  joinedAt: string;
}

export interface ClanJoinRequestInfo {
  id: string;
  clanId: string;
  userId: string;
  nickname: string;
  mmr: number;
  message: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

export interface ClanDetail {
  id: string;
  name: string;
  tag: string;
  description: string;
  notice: string;
  joinPolicy: ClanJoinPolicy;
  inviteCode: string | null;
  leaderId: string;
  leaderNickname: string;
  memberCount: number;
  createdAt: string;
  members: ClanMemberInfo[];
  requests: ClanJoinRequestInfo[];
  leagues: LeagueSummary[];
  myRole: ClanRole | null;
  isMember: boolean;
}

export interface ClanListResponse {
  clans: ClanSummary[];
  myClanId: string | null;
  myRole: ClanRole | null;
}

export interface JoinClanResponse {
  joined: boolean;
  request: ClanJoinRequestInfo | null;
  clan: ClanDetail;
}

export interface LeaveClanResponse {
  left: boolean;
  dissolved: boolean;
}

export interface CreateClanRequest {
  name: string;
  tag: string;
  description?: string;
  joinPolicy?: ClanJoinPolicy;
}

export interface CreateLeagueRequest {
  title: string;
  description?: string;
  startDate: string;
  endDate: string;
  teamCount: number;
  draftMode?: DraftMode;
  allowMidLeagueJoin?: boolean;
}
