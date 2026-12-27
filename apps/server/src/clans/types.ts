/**
 * 5단계 — 클랜 · 내전 리그 저장/응답 타입
 *
 * 리그 자체의 상태·규칙(드래프트 순서, 대진표, 순위표)은 @trickfour/game-engine 의
 * clanLeague 모듈(LeagueState)에 있다. 여기서는 클랜(소속·가입 신청)과 저장소 스냅샷,
 * HTTP 응답용 뷰 모델을 정의한다.
 */

import type {
  ClanJoinPolicy,
  ClanRole,
  HallOfFameEntry,
  LeagueState,
  LeagueSummary,
  PostseasonState,
} from '@trickfour/game-engine';
import type { StoreKind } from '../persistence/types.js';

export interface ClanRecord {
  id: string;
  name: string;
  tag: string;
  description: string;
  notice: string;
  joinPolicy: ClanJoinPolicy;
  inviteCode: string;
  leaderId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClanMemberRecord {
  clanId: string;
  userId: string;
  nickname: string;
  role: ClanRole;
  /** 가입 시점의 MMR 스냅샷 (조회 시 최신 레이팅으로 덮어쓴다) */
  mmr: number;
  joinedAt: string;
}

export interface ClanJoinRequestRecord {
  id: string;
  clanId: string;
  userId: string;
  nickname: string;
  mmr: number;
  message: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
}

/** 저장소 스냅샷 (JSON 파일 저장 시 이 모양 그대로 직렬화된다) */
export interface ClanSnapshot {
  clans: Record<string, ClanRecord>;
  /** clanId → 멤버 목록 */
  members: Record<string, ClanMemberRecord[]>;
  /** requestId → 가입 신청 */
  requests: Record<string, ClanJoinRequestRecord>;
  /** leagueId → 내전 리그 상태 (engine LeagueState) */
  leagues: Record<string, LeagueState>;
  /** leagueId → 7단계 포스트시즌 상태 (시리즈·엔트리·세트 결과·베네핏/패널티) */
  postseason: Record<string, PostseasonState>;
  /** clanId → 명예의 전당 기록(회차별 최신순 정렬은 조회 시) */
  hallOfFame: Record<string, HallOfFameEntry[]>;
}

export function emptyClanSnapshot(): ClanSnapshot {
  return { clans: {}, members: {}, requests: {}, leagues: {}, postseason: {}, hallOfFame: {} };
}

/** 클랜 저장소 — 인메모리 / JSON 파일 구현 */
export interface ClanStore {
  readonly kind?: StoreKind;
  /** 현재 스냅샷의 작업용 복사본을 돌려준다 (commit 전에는 반영되지 않음) */
  read(): ClanSnapshot;
  /** 작업이 끝난 스냅샷을 저장(영속화)한다 */
  commit(snapshot: ClanSnapshot): void;
  /** 대기 중인 저장 완료 대기 */
  flush?(): Promise<void>;
}

// ---------------------------------------------------------------------------
// 응답 뷰 모델
// ---------------------------------------------------------------------------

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
  /** 클랜원에게만 내려준다 (비멤버는 null) */
  inviteCode: string | null;
  leaderId: string;
  leaderNickname: string;
  memberCount: number;
  createdAt: string;
  members: ClanMemberInfo[];
  /** 클랜장/부클랜장에게만 내려준다 */
  requests: ClanJoinRequestInfo[];
  leagues: LeagueSummary[];
  hallOfFame: HallOfFameEntry[];
  myRole: ClanRole | null;
  isMember: boolean;
}

export interface ClanListResponse {
  clans: ClanSummary[];
  myClanId: string | null;
  myRole: ClanRole | null;
}
