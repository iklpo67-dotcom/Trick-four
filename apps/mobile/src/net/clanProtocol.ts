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
  HallOfFameEntry,
  LeagueDetail,
  LeagueErrorCode,
  LeagueMatchSource,
  LeagueMatchStatusType,
  LeagueRules,
  LeagueStatus,
  LeagueSummary,
  LeagueTeamPointRow,
  MaxGamesMode,
  PartnerLimitMode,
  PlayerPointsRow,
  PostseasonAutoLateSource,
  PostseasonBenefitDraw,
  PostseasonDrawMethod,
  PostseasonEligibilityRow,
  PostseasonFormat,
  PostseasonLatePreview,
  PostseasonLineupSetView,
  PostseasonLineupView,
  PostseasonModifiers,
  PostseasonSeriesStatus,
  PostseasonSeriesView,
  PostseasonSetResult,
  PostseasonSetView,
  PostseasonStatus,
  PostseasonTeamLateView,
  PostseasonTeamModifier,
  PostseasonView,
  StandingRow,
} from '@trickfour/game-engine';

export type {
  ClanJoinPolicy,
  ClanRole,
  DraftMode,
  HallOfFameEntry,
  LeagueDetail,
  LeagueErrorCode,
  LeagueMatchSource,
  LeagueMatchStatusType,
  LeagueRules,
  LeagueStatus,
  LeagueSummary,
  LeagueTeamPointRow,
  MaxGamesMode,
  PartnerLimitMode,
  PlayerPointsRow,
  PostseasonAutoLateSource,
  PostseasonBenefitDraw,
  PostseasonDrawMethod,
  PostseasonEligibilityRow,
  PostseasonFormat,
  PostseasonLatePreview,
  PostseasonLineupSetView,
  PostseasonLineupView,
  PostseasonModifiers,
  PostseasonSeriesStatus,
  PostseasonSeriesView,
  PostseasonSetResult,
  PostseasonSetView,
  PostseasonStatus,
  PostseasonTeamLateView,
  PostseasonTeamModifier,
  PostseasonView,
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
  hallOfFame: HallOfFameEntry[];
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
  rules?: Partial<LeagueRules>;
  draftLastRoundStartTeamIndex?: number | null;
  endsAt?: string | null;
}

export type LeagueQueueMode = 'solo' | 'pair';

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

export interface LeagueQueueSnapshot {
  leagueId: string;
  now: string;
  priorityQueueMinutes: number;
  rules: { maxGamesPerPartnerPerDay: number | null; maxGamesPerPlayer: number | null };
  pairs: LeagueQueuePairView[];
  solos: LeagueQueueSoloView[];
  myEntry: {
    mode: LeagueQueueMode;
    pairKey: string | null;
    isDexMatch: boolean;
    enqueuedAt: string;
    blocked: boolean;
    blockReasons: string[];
    warnings: string[];
  } | null;
}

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

export interface JoinLeagueQueueRequest {
  mode: LeagueQueueMode;
  partnerId?: string;
  isDexMatch?: boolean;
}

export interface LeagueQueueJoinResponse {
  queue: LeagueQueueSnapshot;
  matched: LeagueQueueMatchInfo[];
  warnings: string[];
  league: LeagueDetail;
}

export interface LeagueQueueLeaveResponse {
  queue: LeagueQueueSnapshot;
  league: LeagueDetail;
}

export interface ResolveLeagueMatchRequest {
  type?: 'normal' | 'forfeit' | 'disaster';
  scoreA?: number;
  scoreB?: number;
  abandonedTeamId?: string;
  disasterScoreDiff?: number;
  leadingTeamId?: string;
}

export interface AddHallOfFameRequest {
  season: string;
  championTeamName: string;
  championCaptainNickname?: string;
  mvpNickname?: string;
  pointsKingNickname?: string;
  pointsKingPoints?: number | null;
  members?: { userId?: string; nickname: string; teamName?: string }[];
  leagueId?: string | null;
}

export interface HallOfFameListResponse {
  clanId: string;
  entries: HallOfFameEntry[];
}

export interface AddHallOfFameResponse {
  entry: HallOfFameEntry;
  entries: HallOfFameEntry[];
}

// ---------------------------------------------------------------------------
// 7단계 — 포스트시즌 엔트리·세트/에결 시리즈·지각/베네핏/패널티
// ---------------------------------------------------------------------------

export interface StartPostseasonRequest {
  maxSets?: number;
  winsRequired?: number;
  hasAceMatch?: boolean;
  minGamesForPostseason?: number;
  allowIneligiblePlayers?: boolean;
  allowDuplicateSetPlayers?: boolean;
  voiceChatRequired?: boolean;
}

export interface PostseasonLineupSetRequest {
  setNumber: number;
  playerIds: [string, string] | string[];
}

export interface SubmitPostseasonLineupRequest {
  teamId: string;
  sets: PostseasonLineupSetRequest[];
  acePlayerIds?: string[];
}

export interface RecordPostseasonSetRequest {
  scoreA: number;
  scoreB: number;
  adjustmentA?: number;
  adjustmentB?: number;
  lateMinutes?: number | null;
  lateTeamId?: string | null;
  /** 실제 세트 시작 시각(ISO/KST) — 수동 지각값이 없을 때 자동 계산에 쓰인다 */
  actualStartedAt?: string | null;
  note?: string;
}

export interface SetPostseasonScheduleRequest {
  /** ISO 8601 또는 KST 로컬 시각 문자열('2026-12-28 20:00'). null 이면 일정 해제 */
  scheduledAt: string | null;
  /** 생략 시 시리즈 기본 예정 시각, 지정 시 해당 세트만 */
  setNumber?: number;
}

export interface CheckInPostseasonSetRequest {
  teamId: string;
  /** 생략 시 서버 현재 시각 */
  checkedInAt?: string;
}

export interface DrawPostseasonBenefitRequest {
  method: PostseasonDrawMethod;
  /** 생략 시 서버가 무작위 시드를 생성해 결과와 함께 저장 */
  seed?: string;
}

export interface PostseasonModifierTeamPatch {
  teamId: string;
  benefitSetNumbers?: number[];
  benefitPoints?: number;
  penaltySetNumbers?: number[];
  penaltyPoints?: number;
  allGamesPenalty?: number;
  bannedCombosMemo?: string;
  note?: string;
}

export interface ApplyPostseasonModifiersRequest {
  teams?: PostseasonModifierTeamPatch[];
  notes?: string[];
  applied?: boolean;
}

export interface PostseasonResponse {
  postseason: PostseasonView;
}
