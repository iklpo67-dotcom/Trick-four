/**
 * 트릭포(TrickFour) 6단계 — 클랜 내전 리그 공용 순수 로직
 * 5단계의 스네이크 드래프트·라운드 로빈 위에 실제 내전 규정(승패 포인트·도감·깐부 반복·
 * 최대 판수·선대기 큐·탈주/재난 판정·포스트시즌 포맷·명예의 전당 데이터 모델)을 더한다.
 *
 * 서버(@trickfour/server 의 ClanService)와 모바일 오프라인 체험 모드(localClanDemo)가
 * 같은 규칙(스네이크 드래프트 순서 · 라운드 로빈 대진표 · 순위표 · 상태 머신)으로 동작하도록
 * 네트워크·DB·시간 의존 없이 여기 모아 둔다.
 *
 * 핵심 원칙 (사용자 요구 반영)
 *  - 팀당 인원 상한 없음 (maxTeamSize 없음) — 팀마다 인원이 달라도 진행 가능
 *  - 팀 수 teamCount 는 2 이상이면 상한 없음 (조장만큼 팀이 생긴다)
 *  - 드래프트는 남은 풀의 참가자가 0명이 될 때까지 전원 배정
 *  - 최소 시작 조건은 "팀 수만큼 조장 지정 완료" 뿐 (팀당 최소 1명 = 조장)
 *  - 리그 ACTIVE 중 새 클랜원 팀 추가는 allowMidLeagueJoin 옵션이 켜져 있을 때만 허용 (기본 false)
 */

import { createSeededRng, type Rng } from './rng.js';

export type ClanRole = 'leader' | 'officer' | 'member';
export type ClanJoinPolicy = 'open' | 'approval';
export type LeagueStatus = 'RECRUITING' | 'DRAFTING' | 'ACTIVE' | 'COMPLETED';
export type DraftMode = 'snake' | 'linear';

export const CLAN_NAME_MIN = 2;
export const CLAN_NAME_MAX = 24;
export const CLAN_TAG_MIN = 2;
export const CLAN_TAG_MAX = 5;
export const CLAN_DESCRIPTION_MAX = 200;
export const CLAN_NOTICE_MAX = 120;
export const CLAN_INVITE_CODE_LENGTH = 6;
export const LEAGUE_TITLE_MIN = 2;
export const LEAGUE_TITLE_MAX = 40;
export const LEAGUE_DESCRIPTION_MAX = 200;
/** 팀 수 하한. 상한은 두지 않는다 (조장 수만큼 자유롭게) */
export const LEAGUE_MIN_TEAMS = 2;
export const LEAGUE_MATCH_MAX_SCORE = 100_000;

export const CLAN_ROLE_LABELS: Readonly<Record<ClanRole, string>> = {
  leader: '클랜장',
  officer: '부클랜장',
  member: '멤버',
};

export const LEAGUE_STATUS_LABELS: Readonly<Record<LeagueStatus, string>> = {
  RECRUITING: '모집 중',
  DRAFTING: '드래프트',
  ACTIVE: '진행 중',
  COMPLETED: '종료',
};

export const DRAFT_MODE_LABELS: Readonly<Record<DraftMode, string>> = {
  snake: '스네이크',
  linear: '순차(리니어)',
};

export type LeagueErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'INVALID_STATUS'
  | 'ALREADY_JOINED'
  | 'NOT_JOINED'
  | 'NOT_PARTICIPANT'
  | 'CAPTAIN_LIMIT'
  | 'CAPTAIN_COUNT_MISMATCH'
  | 'NOT_CAPTAIN'
  | 'NOT_YOUR_PICK'
  | 'NOT_IN_POOL'
  | 'POOL_EMPTY'
  | 'ALREADY_ASSIGNED'
  | 'MID_LEAGUE_JOIN_DISABLED'
  | 'MATCH_LOCKED'
  | 'TEAM_NOT_FOUND'
  | 'MATCH_NOT_FOUND'
  | 'LEAGUE_ENDED'
  | 'SAME_TEAM_MATCH'
  | 'PARTNER_LIMIT_EXCEEDED'
  | 'MAX_GAMES_REACHED'
  | 'POSTSEASON_NOT_STARTED'
  | 'POSTSEASON_ALREADY_STARTED'
  | 'SERIES_NOT_FOUND'
  | 'SERIES_COMPLETED'
  | 'SET_NOT_FOUND'
  | 'INVALID_SET_NUMBER'
  | 'DUPLICATE_SET_PLAYER'
  | 'INELIGIBLE_PLAYER'
  | 'ACE_NOT_ALLOWED';

export type PartnerLimitMode = 'block' | 'penalty';
export type MaxGamesMode = 'block' | 'penalty';
export type LeagueMatchStatusType = 'normal' | 'forfeit' | 'void_disaster';
export type LeagueMatchSource = 'schedule' | 'auto';

export const PARTNER_LIMIT_MODE_LABELS: Readonly<Record<PartnerLimitMode, string>> = {
  block: '차단',
  penalty: '페널티',
};

export const MAX_GAMES_MODE_LABELS: Readonly<Record<MaxGamesMode, string>> = {
  block: '초과 매칭 차단',
  penalty: '초과 1판당 -10',
};

export const LEAGUE_MATCH_STATUS_TYPE_LABELS: Readonly<Record<LeagueMatchStatusType, string>> = {
  normal: '일반',
  forfeit: '탈주 몰수',
  void_disaster: '재난 무효',
};

/**
 * 실제 내전 규정 (35~39회 운영 기준 기본값)
 *  - 승 +3 / 무 +1 / 패 -1
 *  - 모든 팀원과 1판 이상 도감 완성 +10 (탈주·강퇴 인원이 있으면 그 조원을 제외하고 완성 +7)
 *  - 10경기 마일스톤 +3
 *  - 깐부(파트너) 하루 2회 제한 (KST 00:00 리셋), 3회째부터 차단 또는 승 -8 / 패 -5
 *  - 개인 최대 80판, 초과 매칭 차단 또는 초과 1판당 -10
 *  - 선대기 우선권 기준 15분
 *  - 재난/버그 무효 기준 점수 차 500점 (미만 무효, 이상 우세팀 승)
 */
export interface LeagueRules {
  winPoints: number;
  drawPoints: number;
  lossPoints: number;
  dexBonusFull: number;
  dexBonusExcludingRemoved: number;
  milestoneGames: number;
  milestoneBonus: number;
  maxGamesPerPartnerPerDay: number | null;
  partnerLimitMode: PartnerLimitMode;
  /** 깐부 반복 페널티 모드에서 3회째부터 승리 시 적용되는 점수 (기본 -8) */
  partnerPenaltyWinPoints: number;
  /** 깐부 반복 페널티 모드에서 3회째부터 패배 시 적용되는 점수 (기본 -5) */
  partnerPenaltyLossPoints: number;
  maxGamesPerPlayer: number | null;
  maxGamesMode: MaxGamesMode;
  /** 최대 판수 초과 1판당 추가 점수 (기본 -10) */
  maxGamesExcessPenalty: number;
  priorityQueueMinutes: number;
  disasterScoreThreshold: number;
}

export const DEFAULT_LEAGUE_RULES: Readonly<LeagueRules> = {
  winPoints: 3,
  drawPoints: 1,
  lossPoints: -1,
  dexBonusFull: 10,
  dexBonusExcludingRemoved: 7,
  milestoneGames: 10,
  milestoneBonus: 3,
  maxGamesPerPartnerPerDay: 2,
  partnerLimitMode: 'block',
  partnerPenaltyWinPoints: -8,
  partnerPenaltyLossPoints: -5,
  maxGamesPerPlayer: 80,
  maxGamesMode: 'block',
  maxGamesExcessPenalty: -10,
  priorityQueueMinutes: 15,
  disasterScoreThreshold: 500,
};

function validRuleInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/** 저장된/전달받은 규정 값을 기본값과 합쳐 안전한 LeagueRules 로 만든다 (잘못된 값은 기본값 유지) */
export function normalizeLeagueRules(input?: Partial<LeagueRules> | null): LeagueRules {
  const base: LeagueRules = { ...DEFAULT_LEAGUE_RULES };
  if (!input || typeof input !== 'object') return base;
  const p = input as Partial<Record<keyof LeagueRules, unknown>>;
  if (validRuleInteger(p.winPoints, -1000, 1000)) base.winPoints = p.winPoints;
  if (validRuleInteger(p.drawPoints, -1000, 1000)) base.drawPoints = p.drawPoints;
  if (validRuleInteger(p.lossPoints, -1000, 1000)) base.lossPoints = p.lossPoints;
  if (validRuleInteger(p.dexBonusFull, -1000, 1000)) base.dexBonusFull = p.dexBonusFull;
  if (validRuleInteger(p.dexBonusExcludingRemoved, -1000, 1000)) {
    base.dexBonusExcludingRemoved = p.dexBonusExcludingRemoved;
  }
  if (validRuleInteger(p.milestoneGames, 1, 100000)) base.milestoneGames = p.milestoneGames;
  if (validRuleInteger(p.milestoneBonus, -1000, 1000)) base.milestoneBonus = p.milestoneBonus;
  if (p.maxGamesPerPartnerPerDay === null) base.maxGamesPerPartnerPerDay = null;
  else if (validRuleInteger(p.maxGamesPerPartnerPerDay, 1, 1000)) {
    base.maxGamesPerPartnerPerDay = p.maxGamesPerPartnerPerDay;
  }
  if (p.partnerLimitMode === 'block' || p.partnerLimitMode === 'penalty') {
    base.partnerLimitMode = p.partnerLimitMode;
  }
  if (validRuleInteger(p.partnerPenaltyWinPoints, -1000, 1000)) {
    base.partnerPenaltyWinPoints = p.partnerPenaltyWinPoints;
  }
  if (validRuleInteger(p.partnerPenaltyLossPoints, -1000, 1000)) {
    base.partnerPenaltyLossPoints = p.partnerPenaltyLossPoints;
  }
  if (p.maxGamesPerPlayer === null) base.maxGamesPerPlayer = null;
  else if (validRuleInteger(p.maxGamesPerPlayer, 1, 100000)) base.maxGamesPerPlayer = p.maxGamesPerPlayer;
  if (p.maxGamesMode === 'block' || p.maxGamesMode === 'penalty') {
    base.maxGamesMode = p.maxGamesMode;
  }
  if (validRuleInteger(p.maxGamesExcessPenalty, -1000, 1000)) {
    base.maxGamesExcessPenalty = p.maxGamesExcessPenalty;
  }
  if (validRuleInteger(p.priorityQueueMinutes, 0, 1440)) base.priorityQueueMinutes = p.priorityQueueMinutes;
  if (validRuleInteger(p.disasterScoreThreshold, 0, 100000)) {
    base.disasterScoreThreshold = p.disasterScoreThreshold;
  }
  return base;
}

/** 리그 생성·수정용 규정 패치 검증 — 잘못된 값이면 LeagueError(INVALID_INPUT) */
export function validateLeagueRulesPatch(input: unknown): Partial<LeagueRules> {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new LeagueError('INVALID_INPUT', '리그 규정(rules)은 객체여야 합니다.');
  }
  const p = input as Record<string, unknown>;
  const out: Partial<LeagueRules> = {};
  const intField = (key: keyof LeagueRules, min: number, max: number, label: string) => {
    if (p[key] === undefined) return;
    if (!validRuleInteger(p[key], min, max)) {
      throw new LeagueError('INVALID_INPUT', `${label} 값이 올바르지 않습니다.`);
    }
    (out as Record<string, unknown>)[key] = p[key];
  };
  intField('winPoints', -1000, 1000, '승리 포인트');
  intField('drawPoints', -1000, 1000, '무승부 포인트');
  intField('lossPoints', -1000, 1000, '패배 포인트');
  intField('dexBonusFull', -1000, 1000, '도감 완성 보너스');
  intField('dexBonusExcludingRemoved', -1000, 1000, '탈주·강퇴 제외 도감 보너스');
  intField('milestoneGames', 1, 100000, '마일스톤 경기 수');
  intField('milestoneBonus', -1000, 1000, '마일스톤 보너스');
  intField('partnerPenaltyWinPoints', -1000, 1000, '깐부 반복 승리 페널티');
  intField('partnerPenaltyLossPoints', -1000, 1000, '깐부 반복 패배 페널티');
  intField('maxGamesExcessPenalty', -1000, 1000, '최대 판수 초과 페널티');
  intField('priorityQueueMinutes', 0, 1440, '선대기 기준 시간');
  intField('disasterScoreThreshold', 0, 100000, '재난 무효 기준 점수 차');
  if ('maxGamesPerPartnerPerDay' in p) {
    if (p.maxGamesPerPartnerPerDay === null) out.maxGamesPerPartnerPerDay = null;
    else if (validRuleInteger(p.maxGamesPerPartnerPerDay, 1, 1000)) {
      out.maxGamesPerPartnerPerDay = p.maxGamesPerPartnerPerDay;
    } else throw new LeagueError('INVALID_INPUT', '깐부 하루 제한 값이 올바르지 않습니다.');
  }
  if ('maxGamesPerPlayer' in p) {
    if (p.maxGamesPerPlayer === null) out.maxGamesPerPlayer = null;
    else if (validRuleInteger(p.maxGamesPerPlayer, 1, 100000)) out.maxGamesPerPlayer = p.maxGamesPerPlayer;
    else throw new LeagueError('INVALID_INPUT', '개인 최대 판수 값이 올바르지 않습니다.');
  }
  if ('partnerLimitMode' in p) {
    if (p.partnerLimitMode !== 'block' && p.partnerLimitMode !== 'penalty') {
      throw new LeagueError('INVALID_INPUT', '깐부 제한 방식은 block 또는 penalty 여야 합니다.');
    }
    out.partnerLimitMode = p.partnerLimitMode;
  }
  if ('maxGamesMode' in p) {
    if (p.maxGamesMode !== 'block' && p.maxGamesMode !== 'penalty') {
      throw new LeagueError('INVALID_INPUT', '최대 판수 방식은 block 또는 penalty 여야 합니다.');
    }
    out.maxGamesMode = p.maxGamesMode;
  }
  return out;
}

export function getLeagueRules(state: { rules?: Partial<LeagueRules> | null }): LeagueRules {
  return normalizeLeagueRules(state.rules);
}

/** KST(UTC+9) 기준 날짜 키 YYYY-MM-DD — 깐부 하루 제한·마일스톤 일일 리셋 기준 */
export function kstDateKey(input: string | number | Date): string {
  const ms = typeof input === 'number' ? input : input instanceof Date ? input.getTime() : Date.parse(input);
  const safe = Number.isFinite(ms) ? ms : Date.now();
  return new Date(safe + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** 내전 리그 도메인 오류 (HTTP 상태는 서버가 code 로 매핑한다) */
export class LeagueError extends Error {
  readonly code: LeagueErrorCode;

  constructor(code: LeagueErrorCode, message: string) {
    super(message);
    this.name = 'LeagueError';
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// 입력 검증·정규화 (순수 함수)
// ---------------------------------------------------------------------------

function stripControl(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, '');
}

/** 줄바꿈/탭 등 공백 문자를 공백으로 바꾸고 제어문자를 제거한다 */
function collapseWhitespace(value: string): string {
  return value
    .replace(/[\t\n\r\f\v]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 클랜 이름: 제어문자 제거·공백 정리·2~24자. 부적절하면 null */
export function sanitizeClanName(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const normalized = collapseWhitespace(input);
  if (normalized.length < CLAN_NAME_MIN || normalized.length > CLAN_NAME_MAX) return null;
  return normalized;
}

/** 클랜 태그: 공백 제거 후 대문자. 영문/숫자/한글 2~5자 */
export function normalizeClanTag(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const normalized = stripControl(input).normalize('NFC').replace(/\s+/g, '').toUpperCase();
  if (!isValidClanTag(normalized)) return null;
  return normalized;
}

export function isValidClanTag(tag: string): boolean {
  return /^[A-Z0-9가-힣]{2,5}$/u.test(tag);
}

/** 한 줄 텍스트(공지·소개): 제어문자 제거, 줄바꿈 → 공백, max 자까지 */
export function sanitizeOneLine(input: unknown, max: number): string {
  if (typeof input !== 'string') return '';
  return collapseWhitespace(input).slice(0, max);
}

/** 내전 리그 제목: 2~40자. 부적절하면 null */
export function sanitizeLeagueTitle(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const normalized = collapseWhitespace(input);
  if (normalized.length < LEAGUE_TITLE_MIN || normalized.length > LEAGUE_TITLE_MAX) return null;
  return normalized;
}

/** YYYY-MM-DD 형식의 실제 날짜인지 검사 */
export function isValidDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map((part) => Number(part));
  if (y === undefined || m === undefined || d === undefined) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** 기간(시작일~종료일) 검증: 둘 다 date-only 이고 시작일 <= 종료일 */
export function isValidLeaguePeriod(startDate: unknown, endDate: unknown): boolean {
  if (!isValidDateString(startDate) || !isValidDateString(endDate)) return false;
  return startDate <= endDate;
}

/** 타임스탬프(ms) → UTC 기준 YYYY-MM-DD (기간 만료 판정용) */
export function isoDateOf(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10);
}

/** 팀 수 검증: 2 이상의 정수, 상한 없음 */
export function isValidTeamCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= LEAGUE_MIN_TEAMS;
}

/** 초대 코드 정규화 (6자리 영문 대문자/숫자) */
export function normalizeClanInviteCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const normalized = input.replace(/[\s-]+/g, '').toUpperCase();
  return /^[A-Z0-9]{6}$/.test(normalized) ? normalized : null;
}

// ---------------------------------------------------------------------------
// 레코드 타입
// ---------------------------------------------------------------------------

export interface LeagueParticipant {
  userId: string;
  nickname: string;
  mmr: number;
  joinedAt: string;
}

export interface LeagueTeamMember {
  userId: string;
  nickname: string;
  isCaptain: boolean;
  /** 드래프트 지명 순번(1-based). 조장·중간 합류는 null */
  pickNumber: number | null;
  addedAt: string;
}

export interface LeagueTeam {
  id: string;
  name: string;
  /** 드래프트 순서 슬롯 (0-based, 조장 지정 순서) */
  slot: number;
  captainId: string;
  captainNickname: string;
  members: LeagueTeamMember[];
  createdAt: string;
}

export interface DraftPick {
  pickNumber: number;
  round: number;
  pickInRound: number;
  teamId: string;
  userId: string;
  nickname: string;
  pickedBy: string;
  /** 조장 본인이 아닌 관리자(클랜장/부클랜장)가 대리 지명했는지 */
  proxy: boolean;
  pickedAt: string;
}

export interface LeagueMatch {
  id: string;
  round: number;
  teamAId: string;
  teamBId: string;
  status: 'scheduled' | 'completed';
  scoreA: number | null;
  scoreB: number | null;
  winnerTeamId: string | null;
  recordedBy: string | null;
  recordedAt: string | null;
  /** 자동 매칭·직접 입력 경기 모두 시작 시각을 기록한다 (endsAt 이전 시작 경기 인정 판정용) */
  startedAt?: string | null;
  /** 도감/양해 목적 경기 태그 */
  isDexMatch?: boolean;
  /** normal | forfeit(탈주 몰수) | void_disaster(재난 무효) */
  statusType?: LeagueMatchStatusType;
  /** 탈주한 팀 id (forfeit) */
  abandonedTeamId?: string | null;
  /** 재난/버그 판정 점수 차 */
  disasterScoreDiff?: number | null;
  /** 자동 매칭으로 만들어진 2:2 참가자 (팀 A) */
  teamAPlayerIds?: string[];
  /** 자동 매칭으로 만들어진 2:2 참가자 (팀 B) */
  teamBPlayerIds?: string[];
  /** schedule = 라운드 로빈 대진표, auto = 리그 전용 자동 페어 매칭 */
  source?: LeagueMatchSource;
}

/** 내전 리그 전체 상태 (JSON 저장소·오프라인 체험 모드가 그대로 보관한다) */
export interface LeagueState {
  id: string;
  clanId: string;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  teamCount: number;
  draftMode: DraftMode;
  /** 진행 중(ACTIVE) 새 클랜원을 원하는 팀에 추가 배정할 수 있는지 (기본 false) */
  allowMidLeagueJoin: boolean;
  /** 6단계: 마지막 픽 라운드 시작 조 슬롯 인덱스(0-based). null 이면 기본 순서 */
  draftLastRoundStartTeamIndex?: number | null;
  /** 6단계: 실제 내전 규정 */
  rules?: LeagueRules;
  /** 6단계: 리그 종료 시각(ISO). 이 시각 이전에 시작된 경기는 모두 인정 */
  endsAt?: string | null;
  /** 6단계: 탈주·강퇴 등으로 도감 대상에서 제외된 인원 */
  removedUserIds?: string[];
  status: LeagueStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  activatedAt: string | null;
  completedAt: string | null;
  participants: LeagueParticipant[];
  /** 조장 순서 = 팀 슬롯 순서 */
  captainIds: string[];
  teams: LeagueTeam[];
  picks: DraftPick[];
  matches: LeagueMatch[];
  championTeamId: string | null;
}

// ---------------------------------------------------------------------------
// 드래프트 순서 · 대진표 · 순위표 (순수 계산)
// ---------------------------------------------------------------------------

export interface DraftSlot {
  pickNumber: number;
  round: number;
  pickInRound: number;
  teamId: string;
}

/**
 * 드래프트 픽 순서 생성.
 * - snake: 1라운드 1..N → 2라운드 N..1 → 3라운드 1..N … (2/3/4팀 모두 동일 규칙)
 * - linear: 매 라운드 1..N
 * - options.lastRoundStartTeamIndex: 마지막 라운드만 지정한 조(0-based)부터 시작하도록 회전
 *   (예: 4조에서 "마지막 픽은 3조부터" → index 2)
 * 픽 수 = 남은 풀 인원 (제한 없음).
 */
export interface DraftOrderOptions {
  lastRoundStartTeamIndex?: number | null;
}

export function buildDraftOrder(
  teamIds: string[],
  pickCount: number,
  mode: DraftMode,
  options: DraftOrderOptions = {},
): DraftSlot[] {
  const n = teamIds.length;
  if (n === 0 || pickCount <= 0) return [];
  const order: DraftSlot[] = [];
  const totalRounds = Math.ceil(pickCount / n);
  const lastStart = options.lastRoundStartTeamIndex;
  const rotateLast = typeof lastStart === 'number' && Number.isInteger(lastStart) && lastStart >= 0 && lastStart < n;
  for (let p = 0; p < pickCount; p += 1) {
    const round = Math.floor(p / n);
    const pos = p % n;
    let indices: number[];
    if (mode === 'snake' && round % 2 === 1) {
      indices = Array.from({ length: n }, (_, i) => n - 1 - i);
    } else {
      indices = Array.from({ length: n }, (_, i) => i);
    }
    if (rotateLast && round === totalRounds - 1) {
      const at = indices.indexOf(lastStart);
      if (at > 0) indices = [...indices.slice(at), ...indices.slice(0, at)];
    }
    order.push({
      pickNumber: p + 1,
      round: round + 1,
      pickInRound: pos + 1,
      teamId: teamIds[indices[pos]!]!,
    });
  }
  return order;
}

/** 해당 픽의 팀 id (픽 인덱스 0-based). lastRoundStartTeamIndex 는 픽 인덱스까지를 한 라운드로 본다. */
export function draftTeamIdAtPick(
  teamIds: string[],
  pickIndex: number,
  mode: DraftMode,
  options: DraftOrderOptions = {},
): string | null {
  if (teamIds.length === 0 || pickIndex < 0) return null;
  return buildDraftOrder(teamIds, pickIndex + 1, mode, options)[pickIndex]?.teamId ?? null;
}

export interface RoundRobinMatchSlot {
  round: number;
  teamAId: string;
  teamBId: string;
}

/**
 * 싱글 라운드 로빈 대진표 (원형 교대법).
 * 팀 수가 홀수면 매 라운드 한 팀이 부전승(경기 없음)이다. 팀 수 상한 없음.
 */
export function buildRoundRobinSchedule(teamIds: string[]): RoundRobinMatchSlot[] {
  const ids = [...teamIds];
  if (ids.length < 2) return [];
  const bye = '__BYE__';
  const arr = ids.length % 2 === 1 ? [...ids, bye] : [...ids];
  const n = arr.length;
  const rounds = n - 1;
  const schedule: RoundRobinMatchSlot[] = [];
  for (let r = 0; r < rounds; r += 1) {
    for (let i = 0; i < n / 2; i += 1) {
      const a = arr[i]!;
      const b = arr[n - 1 - i]!;
      if (a === bye || b === bye) continue;
      schedule.push({ round: r + 1, teamAId: a, teamBId: b });
    }
    // 첫 자리는 고정, 나머지를 한 칸씩 회전
    const last = arr.pop()!;
    arr.splice(1, 0, last);
  }
  return schedule;
}

export interface StandingRow {
  rank: number;
  teamId: string;
  teamName: string;
  slot: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  /** 기존 경기 승점 (승 3 · 무 1 · 패 0) — 기존 순위표 호환용 */
  points: number;
  /** 6단계 규정 승점: 승 winPoints · 무 drawPoints · 패 lossPoints 합산 */
  rulePoints: number;
  scoreFor: number;
  scoreAgainst: number;
  /** 득점 − 실점 */
  diff: number;
  /** 승 / 경기수 (0..1, 경기 없으면 0) */
  winRate: number;
  isChampion: boolean;
}

interface TeamStats {
  teamId: string;
  teamName: string;
  slot: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  rulePoints: number;
  scoreFor: number;
  scoreAgainst: number;
  diff: number;
}

function emptyStats(team: LeagueTeam): TeamStats {
  return {
    teamId: team.id,
    teamName: team.name,
    slot: team.slot,
    played: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    points: 0,
    rulePoints: 0,
    scoreFor: 0,
    scoreAgainst: 0,
    diff: 0,
  };
}

export type MatchOutcomeSide = 'A' | 'B' | 'draw' | null;

/** 경기 결과의 승패와 점수(없으면 0)를 판정한다. 재난 무효(void_disaster)는 null. */
export function resolveMatchOutcome(match: LeagueMatch): { side: MatchOutcomeSide; scoreA: number; scoreB: number } {
  if (match.status !== 'completed') return { side: null, scoreA: 0, scoreB: 0 };
  if ((match.statusType ?? 'normal') === 'void_disaster') return { side: null, scoreA: 0, scoreB: 0 };
  const scoreA = match.scoreA ?? 0;
  const scoreB = match.scoreB ?? 0;
  if (match.winnerTeamId !== null) {
    if (match.winnerTeamId === match.teamAId) return { side: 'A', scoreA, scoreB };
    if (match.winnerTeamId === match.teamBId) return { side: 'B', scoreA, scoreB };
    return { side: null, scoreA, scoreB };
  }
  if (match.scoreA !== null && match.scoreB !== null) {
    if (match.scoreA > match.scoreB) return { side: 'A', scoreA, scoreB };
    if (match.scoreA < match.scoreB) return { side: 'B', scoreA, scoreB };
    return { side: 'draw', scoreA, scoreB };
  }
  return { side: null, scoreA, scoreB };
}

function applyCompletedMatch(stats: Map<string, TeamStats>, match: LeagueMatch, rules: LeagueRules): void {
  if (match.status !== 'completed') return;
  const outcome = resolveMatchOutcome(match);
  if (outcome.side === null) return;
  const a = stats.get(match.teamAId);
  const b = stats.get(match.teamBId);
  if (!a || !b) return;
  a.played += 1;
  b.played += 1;
  a.scoreFor += outcome.scoreA;
  a.scoreAgainst += outcome.scoreB;
  b.scoreFor += outcome.scoreB;
  b.scoreAgainst += outcome.scoreA;
  a.diff = a.scoreFor - a.scoreAgainst;
  b.diff = b.scoreFor - b.scoreAgainst;
  if (outcome.side === 'A') {
    a.wins += 1;
    a.points += 3;
    a.rulePoints += rules.winPoints;
    b.losses += 1;
    b.rulePoints += rules.lossPoints;
  } else if (outcome.side === 'B') {
    b.wins += 1;
    b.points += 3;
    b.rulePoints += rules.winPoints;
    a.losses += 1;
    a.rulePoints += rules.lossPoints;
  } else {
    a.draws += 1;
    b.draws += 1;
    a.points += 1;
    b.points += 1;
    a.rulePoints += rules.drawPoints;
    b.rulePoints += rules.drawPoints;
  }
}

function baseCompare(a: TeamStats, b: TeamStats): number {
  return b.points - a.points || b.diff - a.diff || b.scoreFor - a.scoreFor;
}

/**
 * 순위표 계산.
 * 정렬: 승점 desc → 득실차 desc → 득점 desc → (동률 그룹) 상대 전적 미니리그 → 슬롯 순.
 * 우승 팀(championTeamId)에는 isChampion = true.
 */
export function computeStandings(
  state: Pick<LeagueState, 'teams' | 'matches' | 'championTeamId'> & { rules?: Partial<LeagueRules> | null },
): StandingRow[] {
  const rules = getLeagueRules(state);
  const stats = new Map<string, TeamStats>();
  for (const team of state.teams) stats.set(team.id, emptyStats(team));
  for (const match of state.matches) applyCompletedMatch(stats, match, rules);

  const sorted = [...stats.values()].sort(baseCompare);

  // 승점·득실차·득점이 모두 같으면 그 그룹끼리만의 경기(미니리그)로 타이브레이크
  const ordered: TeamStats[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i + 1;
    while (j < sorted.length && baseCompare(sorted[i]!, sorted[j]!) === 0) j += 1;
    const group = sorted.slice(i, j);
    if (group.length > 1) {
      const ids = new Set(group.map((entry) => entry.teamId));
      const mini = new Map<string, TeamStats>();
      for (const entry of group) mini.set(entry.teamId, emptyStats(state.teams.find((t) => t.id === entry.teamId)!));
      for (const match of state.matches) {
        if (match.status !== 'completed') continue;
        if (ids.has(match.teamAId) && ids.has(match.teamBId)) applyCompletedMatch(mini, match, rules);
      }
      group.sort((a, b) => {
        const ma = mini.get(a.teamId)!;
        const mb = mini.get(b.teamId)!;
        return mb.points - ma.points || mb.diff - ma.diff || mb.scoreFor - ma.scoreFor || a.slot - b.slot;
      });
    }
    ordered.push(...group);
    i = j;
  }

  return ordered.map((entry, index) => ({
    rank: index + 1,
    teamId: entry.teamId,
    teamName: entry.teamName,
    slot: entry.slot,
    played: entry.played,
    wins: entry.wins,
    draws: entry.draws,
    losses: entry.losses,
    points: entry.points,
    rulePoints: entry.rulePoints,
    scoreFor: entry.scoreFor,
    scoreAgainst: entry.scoreAgainst,
    diff: entry.diff,
    winRate: entry.played > 0 ? entry.wins / entry.played : 0,
    isChampion: state.championTeamId !== null && state.championTeamId === entry.teamId,
  }));
}

// ---------------------------------------------------------------------------
// 리그 상태 머신 (전달받은 LeagueState를 직접 갱신한다 — 복사본에 사용)
// ---------------------------------------------------------------------------

export interface CreateLeagueInput {
  id: string;
  clanId: string;
  title: string;
  description?: string;
  startDate: string;
  endDate: string;
  teamCount: number;
  draftMode?: DraftMode;
  allowMidLeagueJoin?: boolean;
  draftLastRoundStartTeamIndex?: number | null;
  rules?: Partial<LeagueRules>;
  endsAt?: string | null;
  createdBy: string;
  now: string;
}

function normalizeEndsAt(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new LeagueError('INVALID_INPUT', '리그 종료 시각(endsAt)은 ISO 날짜 문자열이어야 합니다.');
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new LeagueError('INVALID_INPUT', '리그 종료 시각(endsAt)이 올바른 날짜가 아닙니다.');
  return new Date(ms).toISOString();
}

function validateLastRoundStart(value: unknown, teamCount: number): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= teamCount) {
    throw new LeagueError('INVALID_INPUT', `마지막 픽 시작 조는 0~${teamCount - 1} 사이의 정수여야 합니다.`);
  }
  return value;
}

export function createLeagueState(input: CreateLeagueInput): LeagueState {
  const title = sanitizeLeagueTitle(input.title);
  if (!title) {
    throw new LeagueError('INVALID_INPUT', `리그 제목은 ${LEAGUE_TITLE_MIN}~${LEAGUE_TITLE_MAX}자로 입력하세요.`);
  }
  if (!isValidLeaguePeriod(input.startDate, input.endDate)) {
    throw new LeagueError('INVALID_INPUT', '리그 기간(시작일~종료일)이 올바르지 않습니다. 시작일이 종료일보다 늦을 수 없습니다.');
  }
  if (!isValidTeamCount(input.teamCount)) {
    throw new LeagueError('INVALID_INPUT', `팀 수는 ${LEAGUE_MIN_TEAMS} 이상의 정수여야 합니다.`);
  }
  const draftMode: DraftMode = input.draftMode === 'linear' ? 'linear' : 'snake';
  const rulesPatch = validateLeagueRulesPatch(input.rules);
  return {
    id: input.id,
    clanId: input.clanId,
    title,
    description: sanitizeOneLine(input.description ?? '', LEAGUE_DESCRIPTION_MAX),
    startDate: input.startDate,
    endDate: input.endDate,
    teamCount: input.teamCount,
    draftMode,
    allowMidLeagueJoin: input.allowMidLeagueJoin === true,
    draftLastRoundStartTeamIndex: validateLastRoundStart(input.draftLastRoundStartTeamIndex, input.teamCount),
    rules: normalizeLeagueRules(rulesPatch),
    endsAt: normalizeEndsAt(input.endsAt),
    removedUserIds: [],
    status: 'RECRUITING',
    createdBy: input.createdBy,
    createdAt: input.now,
    updatedAt: input.now,
    startedAt: null,
    activatedAt: null,
    completedAt: null,
    participants: [],
    captainIds: [],
    teams: [],
    picks: [],
    matches: [],
    championTeamId: null,
  };
}

function isCaptainOf(state: LeagueState, userId: string): boolean {
  return state.captainIds.includes(userId);
}

/** 참가 신청 (RECRUITING) */
export function joinLeague(state: LeagueState, user: { userId: string; nickname: string; mmr: number }, now: string): void {
  if (state.status !== 'RECRUITING') {
    throw new LeagueError('INVALID_STATUS', '모집 중인 리그에만 참가 신청할 수 있습니다.');
  }
  if (state.participants.some((p) => p.userId === user.userId)) {
    throw new LeagueError('ALREADY_JOINED', '이미 참가 신청한 리그입니다.');
  }
  state.participants.push({ userId: user.userId, nickname: user.nickname, mmr: Math.round(user.mmr), joinedAt: now });
  state.updatedAt = now;
}

/** 참가 취소 (RECRUITING) */
export function leaveLeague(state: LeagueState, userId: string, now: string): void {
  if (state.status !== 'RECRUITING') {
    throw new LeagueError('INVALID_STATUS', '모집 중인 리그에서만 참가를 취소할 수 있습니다.');
  }
  if (!state.participants.some((p) => p.userId === userId)) {
    throw new LeagueError('NOT_PARTICIPANT', '이 리그에 참가 신청하지 않았습니다.');
  }
  state.participants = state.participants.filter((p) => p.userId !== userId);
  state.captainIds = state.captainIds.filter((id) => id !== userId);
  state.updatedAt = now;
}

/** 조장 토글 (RECRUITING · 팀 수만큼 지정) */
export function toggleCaptain(state: LeagueState, userId: string, now: string): boolean {
  if (state.status !== 'RECRUITING') {
    throw new LeagueError('INVALID_STATUS', '모집 중에만 조장을 지정할 수 있습니다.');
  }
  if (!state.participants.some((p) => p.userId === userId)) {
    throw new LeagueError('NOT_PARTICIPANT', '참가 신청한 클랜원만 조장으로 지정할 수 있습니다.');
  }
  if (isCaptainOf(state, userId)) {
    state.captainIds = state.captainIds.filter((id) => id !== userId);
    state.updatedAt = now;
    return false;
  }
  if (state.captainIds.length >= state.teamCount) {
    throw new LeagueError('CAPTAIN_LIMIT', `조장은 ${state.teamCount}명(팀 수)까지 지정할 수 있습니다.`);
  }
  state.captainIds.push(userId);
  state.updatedAt = now;
  return true;
}

/** 조장 일괄 지정 (순서 = 팀 슬롯 순서) */
export function setCaptains(state: LeagueState, captainIds: string[], now: string): void {
  if (state.status !== 'RECRUITING') {
    throw new LeagueError('INVALID_STATUS', '모집 중에만 조장을 지정할 수 있습니다.');
  }
  const unique = [...new Set(captainIds)];
  if (unique.length !== captainIds.length) {
    throw new LeagueError('INVALID_INPUT', '같은 클랜원을 두 번 조장으로 지정할 수 없습니다.');
  }
  if (unique.length > state.teamCount) {
    throw new LeagueError('CAPTAIN_LIMIT', `조장은 ${state.teamCount}명(팀 수)까지 지정할 수 있습니다.`);
  }
  for (const id of unique) {
    if (!state.participants.some((p) => p.userId === id)) {
      throw new LeagueError('NOT_PARTICIPANT', '참가 신청한 클랜원만 조장으로 지정할 수 있습니다.');
    }
  }
  state.captainIds = unique;
  state.updatedAt = now;
}

/** 남은 드래프트 풀 (조장·이미 지명된 참가자 제외) */
export function draftPool(state: LeagueState): LeagueParticipant[] {
  const taken = new Set<string>(state.captainIds);
  for (const pick of state.picks) taken.add(pick.userId);
  for (const team of state.teams) {
    for (const member of team.members) taken.add(member.userId);
  }
  return state.participants.filter((p) => !taken.has(p.userId));
}

/** 드래프트 전체 픽 순서 (진행 중이면 남은 픽 포함, 종료 후에는 실제 픽만) */
export function leagueDraftOrder(state: LeagueState): DraftSlot[] {
  const teams = [...state.teams].sort((a, b) => a.slot - b.slot);
  const teamIds = teams.map((team) => team.id);
  if (teamIds.length === 0) return [];
  const options: DraftOrderOptions = { lastRoundStartTeamIndex: state.draftLastRoundStartTeamIndex ?? null };
  if (state.status === 'DRAFTING') {
    const totalPicks = state.participants.filter((p) => !state.captainIds.includes(p.userId)).length;
    return buildDraftOrder(teamIds, totalPicks, state.draftMode, options);
  }
  return buildDraftOrder(teamIds, state.picks.length, state.draftMode, options);
}

function buildTeamsFromCaptains(state: LeagueState, now: string): void {
  state.teams = state.captainIds.map((captainId, index) => {
    const captain = state.participants.find((p) => p.userId === captainId)!;
    return {
      id: `${state.id}-team-${index + 1}`,
      name: `${captain.nickname} 팀`,
      slot: index,
      captainId,
      captainNickname: captain.nickname,
      members: [
        { userId: captain.userId, nickname: captain.nickname, isCaptain: true, pickNumber: null, addedAt: now },
      ],
      createdAt: now,
    };
  });
}

function activateLeague(state: LeagueState, now: string): void {
  state.status = 'ACTIVE';
  state.activatedAt = now;
  state.updatedAt = now;
  const teams = [...state.teams].sort((a, b) => a.slot - b.slot);
  const schedule = buildRoundRobinSchedule(teams.map((team) => team.id));
  state.matches = schedule.map((slot, index) => ({
    id: `${state.id}-m${index + 1}`,
    round: slot.round,
    teamAId: slot.teamAId,
    teamBId: slot.teamBId,
    status: 'scheduled',
    scoreA: null,
    scoreB: null,
    winnerTeamId: null,
    recordedBy: null,
    recordedAt: null,
    startedAt: null,
    isDexMatch: false,
    statusType: 'normal',
    abandonedTeamId: null,
    disasterScoreDiff: null,
    teamAPlayerIds: [],
    teamBPlayerIds: [],
    source: 'schedule',
  }));
}

/**
 * 드래프트 시작 (RECRUITING → DRAFTING).
 * 최소 조건: 조장이 팀 수만큼 지정되어 있으면 시작 가능(팀당 최소 1명 = 조장).
 * 남은 풀이 없으면 곧바로 ACTIVE 로 전환해 대진표를 만든다.
 */
export function startDraft(state: LeagueState, now: string): void {
  if (state.status !== 'RECRUITING') {
    throw new LeagueError('INVALID_STATUS', '모집 중인 리그에서만 드래프트를 시작할 수 있습니다.');
  }
  if (state.captainIds.length !== state.teamCount) {
    throw new LeagueError(
      'CAPTAIN_COUNT_MISMATCH',
      `팀 수(${state.teamCount})만큼 조장을 지정해야 드래프트를 시작할 수 있습니다. (현재 ${state.captainIds.length}명)`,
    );
  }
  buildTeamsFromCaptains(state, now);
  state.status = 'DRAFTING';
  state.startedAt = now;
  state.updatedAt = now;
  const totalPicks = leagueDraftOrder(state).length;
  if (totalPicks === 0) activateLeague(state, now);
}

/**
 * 팀원 지명 (DRAFTING).
 * 현재 차례 팀의 조장만 지명할 수 있고, allowProxy=true(클랜장/부클랜장)면 대리 지명할 수 있다.
 */
export function draftPick(
  state: LeagueState,
  actorId: string,
  targetUserId: string,
  now: string,
  options: { allowProxy?: boolean } = {},
): DraftPick {
  if (state.status !== 'DRAFTING') {
    throw new LeagueError('INVALID_STATUS', '드래프트 중인 리그에서만 팀원을 지명할 수 있습니다.');
  }
  const order = leagueDraftOrder(state);
  const index = state.picks.length;
  const slot = order[index];
  if (!slot) {
    throw new LeagueError('INVALID_STATUS', '드래프트가 이미 완료되었습니다.');
  }
  const team = state.teams.find((t) => t.id === slot.teamId)!;
  const isCaptain = actorId === team.captainId;
  if (!isCaptain && options.allowProxy !== true) {
    throw new LeagueError('NOT_YOUR_PICK', `지금은 '${team.name}'(조장 ${team.captainNickname}) 차례입니다.`);
  }
  const pool = draftPool(state);
  if (pool.length === 0) {
    throw new LeagueError('POOL_EMPTY', '남은 선수가 없습니다.');
  }
  const target = pool.find((p) => p.userId === targetUserId);
  if (!target) {
    throw new LeagueError('NOT_IN_POOL', '남은 선수 풀에 없는 참가자입니다.');
  }
  const pick: DraftPick = {
    pickNumber: index + 1,
    round: slot.round,
    pickInRound: slot.pickInRound,
    teamId: team.id,
    userId: target.userId,
    nickname: target.nickname,
    pickedBy: actorId,
    proxy: !isCaptain,
    pickedAt: now,
  };
  state.picks.push(pick);
  team.members.push({
    userId: target.userId,
    nickname: target.nickname,
    isCaptain: false,
    pickNumber: pick.pickNumber,
    addedAt: now,
  });
  state.updatedAt = now;
  if (state.picks.length >= order.length) activateLeague(state, now);
  return pick;
}

/** 경기 결과 입력·수정 (ACTIVE). 점수로 승/무/패를 판정한다. */
export function recordMatchResult(
  state: LeagueState,
  matchId: string,
  scoreA: unknown,
  scoreB: unknown,
  actorId: string,
  now: string,
): LeagueMatch {
  if (state.status === 'COMPLETED') {
    throw new LeagueError('MATCH_LOCKED', '종료된 리그의 경기 결과는 수정할 수 없습니다.');
  }
  if (state.status !== 'ACTIVE') {
    throw new LeagueError('INVALID_STATUS', '진행 중인 리그에서만 경기 결과를 기록할 수 있습니다.');
  }
  const a = typeof scoreA === 'number' ? scoreA : Number.NaN;
  const b = typeof scoreB === 'number' ? scoreB : Number.NaN;
  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    a < 0 ||
    b < 0 ||
    a > LEAGUE_MATCH_MAX_SCORE ||
    b > LEAGUE_MATCH_MAX_SCORE
  ) {
    throw new LeagueError('INVALID_INPUT', '점수는 0 이상의 정수(팀당 최대 100,000)여야 합니다.');
  }
  const match = state.matches.find((m) => m.id === matchId);
  if (!match) throw new LeagueError('MATCH_NOT_FOUND', '존재하지 않는 경기입니다.');
  match.scoreA = a;
  match.scoreB = b;
  match.status = 'completed';
  match.statusType = 'normal';
  match.winnerTeamId = a > b ? match.teamAId : b > a ? match.teamBId : null;
  match.startedAt = match.startedAt ?? now;
  match.recordedBy = actorId;
  match.recordedAt = now;
  state.updatedAt = now;
  if (state.matches.length > 0 && state.matches.every((m) => m.status === 'completed')) {
    completeLeague(state, now);
  }
  return match;
}

/** 리그 종료 (조기/최종). 완료된 경기가 있으면 순위표 1위를 우승 팀으로 기록 */
export function completeLeague(state: LeagueState, now: string): void {
  if (state.status !== 'ACTIVE') {
    throw new LeagueError('INVALID_STATUS', '진행 중인 리그만 종료할 수 있습니다.');
  }
  state.status = 'COMPLETED';
  state.completedAt = now;
  state.updatedAt = now;
  const standings = computeStandings({ ...state, championTeamId: null });
  const top = standings[0];
  state.championTeamId = top && top.played > 0 ? top.teamId : null;
}

/** 종료 시각(endsAt 우선, 없으면 endDate)이 지난 ACTIVE 리그를 자동 종료한다 (변경되면 true).
 *  endsAt 이전에 시작된 경기(startedAt <= endsAt)는 종료 후에도 resolveLeagueMatch 로 반영된다. */
export function expireLeagueIfNeeded(state: LeagueState, nowMs: number): boolean {
  if (state.status !== 'ACTIVE') return false;
  if (state.endsAt) {
    const ends = Date.parse(state.endsAt);
    if (Number.isFinite(ends)) {
      if (nowMs <= ends) return false;
      completeLeague(state, new Date(nowMs).toISOString());
      return true;
    }
  }
  const today = isoDateOf(nowMs);
  if (today <= state.endDate) return false;
  completeLeague(state, new Date(nowMs).toISOString());
  return true;
}

export interface LeagueSettingsPatch {
  allowMidLeagueJoin?: boolean;
  rules?: Partial<LeagueRules>;
  draftLastRoundStartTeamIndex?: number | null;
  endsAt?: string | null;
}

/** 리그 설정 변경 (진행 중 새 클랜원 추가 허용, 규정, 마지막 픽 시작 조, 종료 시각 등) */
export function updateLeagueSettings(
  state: LeagueState,
  patch: LeagueSettingsPatch,
  now: string,
): void {
  if (state.status === 'COMPLETED') {
    throw new LeagueError('INVALID_STATUS', '종료된 리그의 설정은 변경할 수 없습니다.');
  }
  if (typeof patch.allowMidLeagueJoin === 'boolean') {
    state.allowMidLeagueJoin = patch.allowMidLeagueJoin;
  }
  if (patch.rules !== undefined) {
    const rulesPatch = validateLeagueRulesPatch(patch.rules);
    state.rules = normalizeLeagueRules({ ...getLeagueRules(state), ...rulesPatch });
  }
  if (patch.draftLastRoundStartTeamIndex !== undefined) {
    state.draftLastRoundStartTeamIndex = validateLastRoundStart(patch.draftLastRoundStartTeamIndex, state.teamCount);
  }
  if (patch.endsAt !== undefined) {
    state.endsAt = normalizeEndsAt(patch.endsAt);
  }
  state.updatedAt = now;
}

/**
 * 진행 중(ACTIVE) 리그에 새 클랜원을 원하는 팀에 추가 배정.
 * allowMidLeagueJoin=false 이면 MID_LEAGUE_JOIN_DISABLED 로 거부한다.
 * 인원 상한은 없다.
 */
export function addTeamMember(
  state: LeagueState,
  teamId: string,
  user: { userId: string; nickname: string; mmr: number },
  now: string,
): LeagueTeamMember {
  if (state.status !== 'ACTIVE') {
    throw new LeagueError('INVALID_STATUS', '진행 중(ACTIVE) 리그에만 새 클랜원을 팀에 추가할 수 있습니다.');
  }
  if (!state.allowMidLeagueJoin) {
    throw new LeagueError(
      'MID_LEAGUE_JOIN_DISABLED',
      '이 리그는 진행 중 새 클랜원 추가가 허용되지 않았습니다. 리그 설정에서 허용으로 바꾼 뒤 다시 시도하세요.',
    );
  }
  const team = state.teams.find((t) => t.id === teamId);
  if (!team) throw new LeagueError('TEAM_NOT_FOUND', '존재하지 않는 팀입니다.');
  if (state.teams.some((t) => t.members.some((m) => m.userId === user.userId))) {
    throw new LeagueError('ALREADY_ASSIGNED', '이미 이 리그의 다른 팀에 배정된 클랜원입니다.');
  }
  if (!state.participants.some((p) => p.userId === user.userId)) {
    state.participants.push({ userId: user.userId, nickname: user.nickname, mmr: Math.round(user.mmr), joinedAt: now });
  }
  const member: LeagueTeamMember = {
    userId: user.userId,
    nickname: user.nickname,
    isCaptain: false,
    pickNumber: null,
    addedAt: now,
  };
  team.members.push(member);
  state.updatedAt = now;
  return member;
}

// ---------------------------------------------------------------------------
// 6단계 — 개인·조별 포인트 자동 계산 (도감·마일스톤·깐부 반복·최대 판수)
// ---------------------------------------------------------------------------

export interface PartnerDailyCount {
  dateKey: string;
  partnerId: string;
  partnerNickname: string;
  count: number;
  limit: number | null;
  overLimit: boolean;
}

export interface PlayerPointsRow {
  userId: string;
  nickname: string;
  teamId: string | null;
  teamName: string | null;
  teamSlot: number | null;
  gamesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  basePoints: number;
  dexBonus: number;
  milestoneBonus: number;
  /** 깐부 반복 페널티 조정액(기본점을 합치면 3회째부터 승 -8 / 패 -5) */
  partnerPenalty: number;
  maxGamesPenalty: number;
  totalPoints: number;
  dexMet: number;
  dexTarget: number;
  dexProgressLabel: string;
  dexComplete: boolean;
  milestoneReached: boolean;
  overPartnerGames: number;
  overMaxGames: number;
  /** KST 오늘 날짜 기준 깐부별 경기 수 */
  partnerDailyCounts: PartnerDailyCount[];
}

export interface LeagueTeamPointRow {
  teamId: string;
  teamName: string;
  slot: number;
  memberCount: number;
  totalPoints: number;
  basePoints: number;
  dexBonus: number;
  milestoneBonus: number;
  penalties: number;
  gamesPlayed: number;
}

interface PlayerAccumulator {
  userId: string;
  nickname: string;
  teamId: string | null;
  teamName: string | null;
  teamSlot: number | null;
  gamesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  basePoints: number;
  partnerPenalty: number;
  maxGamesPenalty: number;
  overPartnerGames: number;
  overMaxGames: number;
  metPartners: Set<string>;
  /** `${dateKey}|${partnerId}` → count */
  dailyPartnerCount: Map<string, number>;
}

function nicknameOf(state: LeagueState, userId: string): string {
  const participant = state.participants.find((p) => p.userId === userId);
  if (participant) return participant.nickname;
  for (const team of state.teams) {
    const member = team.members.find((m) => m.userId === userId);
    if (member) return member.nickname;
  }
  return userId;
}

function matchSidePlayerIds(state: LeagueState, match: LeagueMatch, side: 'A' | 'B'): string[] {
  const explicit = side === 'A' ? match.teamAPlayerIds : match.teamBPlayerIds;
  if (explicit && explicit.length > 0) return explicit;
  const teamId = side === 'A' ? match.teamAId : match.teamBId;
  const team = state.teams.find((t) => t.id === teamId);
  return team ? team.members.map((m) => m.userId) : [];
}

/** 같은 2인 편에 선 선수의 파트너 id. 2인 편이 아니면 null (도감·깐부 판정 불가) */
function partnerOfMatchSide(sideIds: string[], userId: string): string | null {
  if (sideIds.length !== 2 || !sideIds.includes(userId)) return null;
  return sideIds[0] === userId ? sideIds[1]! : sideIds[0]!;
}

function isRatedMatch(match: LeagueMatch): boolean {
  return match.status === 'completed' && (match.statusType ?? 'normal') !== 'void_disaster';
}

function matchDateKey(match: LeagueMatch): string {
  return kstDateKey(match.startedAt ?? match.recordedAt ?? Date.now());
}

/**
 * 개인별 리그 포인트를 경기 기록에서 자동 계산한다.
 *  - 승/무/패 기본점 (winPoints/drawPoints/lossPoints)
 *  - 도감 완성 보너스 (모든 팀원과 1판 이상 / 탈주·강퇴 인원 제외 시 +7)
 *  - 마일스톤 (기본 10경기) 보너스
 *  - 깐부 반복 페널티 (KST 하루 기준, 3회째부터 승 -8 / 패 -5 적용)
 *  - 최대 판수 초과 페널티 (초과 1판당 -10)
 *  - 재난 무효(void_disaster) 경기는 모든 계산에서 제외
 */
export function calculateLeaguePlayerPoints(state: LeagueState, nowMs: number = Date.now()): PlayerPointsRow[] {
  const rules = getLeagueRules(state);
  const removed = new Set(state.removedUserIds ?? []);
  const todayKey = kstDateKey(nowMs);
  const acc = new Map<string, PlayerAccumulator>();

  const ensure = (userId: string): PlayerAccumulator => {
    let entry = acc.get(userId);
    if (entry) return entry;
    const team = state.teams.find((t) => t.members.some((m) => m.userId === userId));
    const member = team?.members.find((m) => m.userId === userId);
    entry = {
      userId,
      nickname: member?.nickname ?? nicknameOf(state, userId),
      teamId: team?.id ?? null,
      teamName: team?.name ?? null,
      teamSlot: team?.slot ?? null,
      gamesPlayed: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      basePoints: 0,
      partnerPenalty: 0,
      maxGamesPenalty: 0,
      overPartnerGames: 0,
      overMaxGames: 0,
      metPartners: new Set<string>(),
      dailyPartnerCount: new Map<string, number>(),
    };
    acc.set(userId, entry);
    return entry;
  };

  for (const member of state.participants) ensure(member.userId);
  for (const team of state.teams) for (const member of team.members) ensure(member.userId);

  const matches = state.matches
    .filter(isRatedMatch)
    .sort((a, b) =>
      (a.startedAt ?? a.recordedAt ?? '').localeCompare(b.startedAt ?? b.recordedAt ?? '') || a.id.localeCompare(b.id),
    );

  for (const match of matches) {
    const outcome = resolveMatchOutcome(match);
    if (outcome.side === null) continue;
    const dateKey = matchDateKey(match);
    const sides: { key: 'A' | 'B'; ids: string[] }[] = [
      { key: 'A', ids: matchSidePlayerIds(state, match, 'A') },
      { key: 'B', ids: matchSidePlayerIds(state, match, 'B') },
    ];
    for (const side of sides) {
      const isWin = (outcome.side === 'A' && side.key === 'A') || (outcome.side === 'B' && side.key === 'B');
      const isDraw = outcome.side === 'draw';
      for (const userId of side.ids) {
        const entry = ensure(userId);
        entry.gamesPlayed += 1;
        if (isWin) entry.wins += 1;
        else if (isDraw) entry.draws += 1;
        else entry.losses += 1;
        const basePoint = isWin ? rules.winPoints : isDraw ? rules.drawPoints : rules.lossPoints;
        entry.basePoints += basePoint;

        const partnerId = partnerOfMatchSide(side.ids, userId);
        if (partnerId) {
          entry.metPartners.add(partnerId);
          if (rules.maxGamesPerPartnerPerDay !== null) {
            const key = `${dateKey}|${partnerId}`;
            const nextCount = (entry.dailyPartnerCount.get(key) ?? 0) + 1;
            entry.dailyPartnerCount.set(key, nextCount);
            if (nextCount > rules.maxGamesPerPartnerPerDay) {
              entry.overPartnerGames += 1;
              if (rules.partnerLimitMode === 'penalty') {
                const replacement = isWin
                  ? rules.partnerPenaltyWinPoints
                  : isDraw
                    ? 0
                    : rules.partnerPenaltyLossPoints;
                entry.partnerPenalty += replacement - basePoint;
              }
            }
          }
        }

        if (rules.maxGamesPerPlayer !== null && entry.gamesPlayed > rules.maxGamesPerPlayer) {
          entry.overMaxGames += 1;
          if (rules.maxGamesMode === 'penalty') entry.maxGamesPenalty += rules.maxGamesExcessPenalty;
        }
      }
    }
  }

  const rows: PlayerPointsRow[] = [];
  for (const entry of acc.values()) {
    const team = entry.teamId ? state.teams.find((t) => t.id === entry.teamId) : undefined;
    const teamHasRemoved = team ? team.members.some((m) => removed.has(m.userId)) : false;
    const isRemoved = removed.has(entry.userId);
    const targets = team && !isRemoved
      ? team.members.filter((m) => m.userId !== entry.userId && !removed.has(m.userId)).map((m) => m.userId)
      : [];
    const dexMet = targets.filter((id) => entry.metPartners.has(id)).length;
    const dexTarget = targets.length;
    const dexComplete = !isRemoved && dexTarget > 0 && dexMet >= dexTarget;
    const dexBonus = dexComplete ? (teamHasRemoved ? rules.dexBonusExcludingRemoved : rules.dexBonusFull) : 0;
    const milestoneReached = entry.gamesPlayed >= rules.milestoneGames;
    const milestoneBonus = milestoneReached ? rules.milestoneBonus : 0;
    const totalPoints = entry.basePoints + dexBonus + milestoneBonus + entry.partnerPenalty + entry.maxGamesPenalty;

    const partnerDailyCounts: PartnerDailyCount[] = [];
    for (const [key, count] of entry.dailyPartnerCount.entries()) {
      const [dateKey, partnerId] = key.split('|') as [string, string];
      if (dateKey !== todayKey) continue;
      partnerDailyCounts.push({
        dateKey,
        partnerId,
        partnerNickname: nicknameOf(state, partnerId),
        count,
        limit: rules.maxGamesPerPartnerPerDay,
        overLimit: rules.maxGamesPerPartnerPerDay !== null && count > rules.maxGamesPerPartnerPerDay,
      });
    }
    partnerDailyCounts.sort((a, b) => b.count - a.count || a.partnerNickname.localeCompare(b.partnerNickname));

    rows.push({
      userId: entry.userId,
      nickname: entry.nickname,
      teamId: entry.teamId,
      teamName: entry.teamName,
      teamSlot: entry.teamSlot,
      gamesPlayed: entry.gamesPlayed,
      wins: entry.wins,
      draws: entry.draws,
      losses: entry.losses,
      basePoints: entry.basePoints,
      dexBonus,
      milestoneBonus,
      partnerPenalty: entry.partnerPenalty,
      maxGamesPenalty: entry.maxGamesPenalty,
      totalPoints,
      dexMet,
      dexTarget,
      dexProgressLabel: `${dexMet}/${dexTarget}`,
      dexComplete,
      milestoneReached,
      overPartnerGames: entry.overPartnerGames,
      overMaxGames: entry.overMaxGames,
      partnerDailyCounts,
    });
  }

  rows.sort(
    (a, b) =>
      b.totalPoints - a.totalPoints ||
      b.wins - a.wins ||
      b.gamesPlayed - a.gamesPlayed ||
      a.nickname.localeCompare(b.nickname),
  );
  return rows;
}

/** 개인 포인트 표를 조별로 합산한다 */
export function calculateLeagueTeamPoints(rows: PlayerPointsRow[], state: LeagueState): LeagueTeamPointRow[] {
  return [...state.teams]
    .sort((a, b) => a.slot - b.slot)
    .map((team) => {
      const members = rows.filter((row) => row.teamId === team.id);
      return {
        teamId: team.id,
        teamName: team.name,
        slot: team.slot,
        memberCount: members.length,
        totalPoints: members.reduce((sum, row) => sum + row.totalPoints, 0),
        basePoints: members.reduce((sum, row) => sum + row.basePoints, 0),
        dexBonus: members.reduce((sum, row) => sum + row.dexBonus, 0),
        milestoneBonus: members.reduce((sum, row) => sum + row.milestoneBonus, 0),
        penalties: members.reduce((sum, row) => sum + row.partnerPenalty + row.maxGamesPenalty, 0),
        gamesPlayed: members.reduce((sum, row) => sum + row.gamesPlayed, 0),
      };
    })
    .sort((a, b) => b.totalPoints - a.totalPoints || a.slot - b.slot);
}

/** KST 특정 날짜에 두 선수가 같은 2인 편으로 치른 유효 경기 수 (깐부 하루 제한 판정용) */
export function countPartnerGamesOnDate(
  state: LeagueState,
  userId: string,
  partnerId: string,
  dateKey: string,
): number {
  if (userId === partnerId) return 0;
  let count = 0;
  for (const match of state.matches) {
    if (!isRatedMatch(match)) continue;
    if (matchDateKey(match) !== dateKey) continue;
    const a = matchSidePlayerIds(state, match, 'A');
    const b = matchSidePlayerIds(state, match, 'B');
    if (a.includes(userId) && a.includes(partnerId)) count += 1;
    else if (b.includes(userId) && b.includes(partnerId)) count += 1;
  }
  return count;
}

/** 선수의 유효 경기 수 (최대 판수 제한 판정용) */
export function countPlayerGamesPlayed(state: LeagueState, userId: string): number {
  let count = 0;
  for (const match of state.matches) {
    if (!isRatedMatch(match)) continue;
    if (matchSidePlayerIds(state, match, 'A').includes(userId) || matchSidePlayerIds(state, match, 'B').includes(userId)) {
      count += 1;
    }
  }
  return count;
}

/** KST 오늘 기준 내 팀원별 깐부 경기 수 */
export function getTodayPartnerCounts(
  state: LeagueState,
  userId: string,
  nowMs: number = Date.now(),
): PartnerDailyCount[] {
  const rules = getLeagueRules(state);
  const dateKey = kstDateKey(nowMs);
  const team = state.teams.find((t) => t.members.some((m) => m.userId === userId));
  if (!team) return [];
  return team.members
    .filter((m) => m.userId !== userId)
    .map((m) => {
      const count = countPartnerGamesOnDate(state, userId, m.userId, dateKey);
      return {
        dateKey,
        partnerId: m.userId,
        partnerNickname: m.nickname,
        count,
        limit: rules.maxGamesPerPartnerPerDay,
        overLimit: rules.maxGamesPerPartnerPerDay !== null && count > rules.maxGamesPerPartnerPerDay,
      };
    });
}

// ---------------------------------------------------------------------------
// 6단계 — 자동 2:2 페어 매칭 경기 시작·판정
// ---------------------------------------------------------------------------

export interface StartAutoLeagueMatchInput {
  teamAId: string;
  teamBId: string;
  teamAPlayerIds: [string, string];
  teamBPlayerIds: [string, string];
  isDexMatch?: boolean;
}

/** 자동 매칭으로 만들어진 리그 경기 레코드를 시작 상태(scheduled + startedAt)로 추가한다 */
export function startAutoLeagueMatch(
  state: LeagueState,
  input: StartAutoLeagueMatchInput,
  now: string,
): LeagueMatch {
  if (state.status !== 'ACTIVE') {
    throw new LeagueError('INVALID_STATUS', '진행 중인 리그에서만 자동 매칭 경기를 시작할 수 있습니다.');
  }
  if (state.endsAt) {
    const ends = Date.parse(state.endsAt);
    if (Number.isFinite(ends) && Date.parse(now) > ends) {
      throw new LeagueError('LEAGUE_ENDED', '리그 종료 시각이 지나 새 경기를 시작할 수 없습니다.');
    }
  }
  if (input.teamAId === input.teamBId) {
    throw new LeagueError('SAME_TEAM_MATCH', '같은 조끼리는 상대 팀으로 매칭할 수 없습니다.');
  }
  const teamA = state.teams.find((t) => t.id === input.teamAId);
  const teamB = state.teams.find((t) => t.id === input.teamBId);
  if (!teamA || !teamB) throw new LeagueError('TEAM_NOT_FOUND', '존재하지 않는 팀입니다.');
  const validatePair = (team: LeagueTeam, ids: [string, string]) => {
    if (ids[0] === ids[1]) throw new LeagueError('INVALID_INPUT', '같은 선수를 두 번 매칭할 수 없습니다.');
    for (const id of ids) {
      if (!team.members.some((m) => m.userId === id)) {
        throw new LeagueError('NOT_PARTICIPANT', `${team.name} 소속 선수만 그 조의 페어로 매칭할 수 있습니다.`);
      }
    }
  };
  validatePair(teamA, input.teamAPlayerIds);
  validatePair(teamB, input.teamBPlayerIds);
  const ids = new Set([...input.teamAPlayerIds, ...input.teamBPlayerIds]);
  if (ids.size !== 4) throw new LeagueError('INVALID_INPUT', '자동 매칭은 서로 다른 4명의 선수로만 성립합니다.');
  let seq = state.matches.length + 1;
  while (state.matches.some((m) => m.id === `${state.id}-auto-${seq}`)) seq += 1;
  const match: LeagueMatch = {
    id: `${state.id}-auto-${seq}`,
    round: 1,
    teamAId: teamA.id,
    teamBId: teamB.id,
    status: 'scheduled',
    scoreA: null,
    scoreB: null,
    winnerTeamId: null,
    recordedBy: null,
    recordedAt: null,
    startedAt: now,
    isDexMatch: input.isDexMatch === true,
    statusType: 'normal',
    abandonedTeamId: null,
    disasterScoreDiff: null,
    teamAPlayerIds: [...input.teamAPlayerIds],
    teamBPlayerIds: [...input.teamBPlayerIds],
    source: 'auto',
  };
  state.matches.push(match);
  state.updatedAt = now;
  return match;
}

export interface ResolveLeagueMatchInput {
  type?: 'normal' | 'forfeit' | 'disaster';
  scoreA?: unknown;
  scoreB?: unknown;
  abandonedTeamId?: unknown;
  disasterScoreDiff?: unknown;
  leadingTeamId?: unknown;
}

function parseOptionalScore(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > LEAGUE_MATCH_MAX_SCORE) {
    throw new LeagueError('INVALID_INPUT', '점수는 0 이상의 정수(팀당 최대 100,000)여야 합니다.');
  }
  return value;
}

/**
 * 경기 판정 결과 반영 (일반 / 탈주 몰수 / 재난·버그 무효).
 *  - 탈주(abandonedTeamId): 탈주팀 패 처리
 *  - 재난/버그(disasterScoreDiff): 규정 점수 차(기본 500) 미만이면 무효, 이상이면 우세팀 승
 *  - endsAt 이전에 시작된 경기(startedAt <= endsAt)는 리그가 자동 종료된 뒤에도 결과를 인정한다
 */
export function resolveLeagueMatch(
  state: LeagueState,
  matchId: string,
  input: ResolveLeagueMatchInput,
  actorId: string,
  now: string,
): LeagueMatch {
  const match = state.matches.find((m) => m.id === matchId);
  if (!match) throw new LeagueError('MATCH_NOT_FOUND', '존재하지 않는 경기입니다.');
  const lateAllowed =
    match.status !== 'completed' &&
    typeof match.startedAt === 'string' &&
    typeof state.endsAt === 'string' &&
    Date.parse(match.startedAt) <= Date.parse(state.endsAt);
  if (state.status === 'COMPLETED' && !lateAllowed) {
    throw new LeagueError('MATCH_LOCKED', '종료된 리그의 경기 결과는 수정할 수 없습니다.');
  }
  if (state.status !== 'ACTIVE' && !(state.status === 'COMPLETED' && lateAllowed)) {
    throw new LeagueError('INVALID_STATUS', '진행 중인 리그에서만 경기 결과를 기록할 수 있습니다.');
  }
  const type = input.type ?? (input.abandonedTeamId != null ? 'forfeit' : input.disasterScoreDiff != null ? 'disaster' : 'normal');
  if (type !== 'normal' && type !== 'forfeit' && type !== 'disaster') {
    throw new LeagueError('INVALID_INPUT', '판정 종류는 normal, forfeit, disaster 중 하나입니다.');
  }
  const rules = getLeagueRules(state);
  const startedAt = match.startedAt ?? now;
  if (state.endsAt) {
    const ends = Date.parse(state.endsAt);
    if (Number.isFinite(ends) && Date.parse(startedAt) > ends) {
      throw new LeagueError('LEAGUE_ENDED', '리그 종료 시각 이후에 시작된 경기는 인정되지 않습니다.');
    }
  }

  const a = parseOptionalScore(input.scoreA);
  const b = parseOptionalScore(input.scoreB);
  match.startedAt = startedAt;
  match.recordedBy = actorId;
  match.recordedAt = now;
  match.abandonedTeamId = null;
  match.disasterScoreDiff = null;

  if (type === 'normal') {
    if (a === null || b === null) {
      throw new LeagueError('INVALID_INPUT', '일반 경기 결과는 두 팀 점수가 모두 필요합니다.');
    }
    match.scoreA = a;
    match.scoreB = b;
    match.status = 'completed';
    match.statusType = 'normal';
    match.winnerTeamId = a > b ? match.teamAId : b > a ? match.teamBId : null;
  } else if (type === 'forfeit') {
    const abandoned = input.abandonedTeamId;
    if (abandoned !== match.teamAId && abandoned !== match.teamBId) {
      throw new LeagueError('INVALID_INPUT', '탈주한 팀(abandonedTeamId)을 팀 A 또는 팀 B 중에서 지정해야 합니다.');
    }
    match.scoreA = a ?? 0;
    match.scoreB = b ?? 0;
    match.status = 'completed';
    match.statusType = 'forfeit';
    match.abandonedTeamId = abandoned;
    match.winnerTeamId = abandoned === match.teamAId ? match.teamBId : match.teamAId;
  } else {
    let diff: number;
    if (input.disasterScoreDiff !== undefined && input.disasterScoreDiff !== null && input.disasterScoreDiff !== '') {
      if (
        typeof input.disasterScoreDiff !== 'number' ||
        !Number.isInteger(input.disasterScoreDiff) ||
        input.disasterScoreDiff < 0 ||
        input.disasterScoreDiff > LEAGUE_MATCH_MAX_SCORE * 2
      ) {
        throw new LeagueError('INVALID_INPUT', '재난 점수 차(disasterScoreDiff)는 0 이상의 정수여야 합니다.');
      }
      diff = input.disasterScoreDiff;
    } else if (a !== null && b !== null) {
      diff = Math.abs(a - b);
    } else {
      throw new LeagueError('INVALID_INPUT', '재난 판정에는 점수 차 또는 두 팀 점수가 필요합니다.');
    }
    match.scoreA = a;
    match.scoreB = b;
    match.status = 'completed';
    match.disasterScoreDiff = diff;
    if (diff < rules.disasterScoreThreshold) {
      match.statusType = 'void_disaster';
      match.winnerTeamId = null;
    } else {
      let winner: string | null = null;
      if (input.leadingTeamId === match.teamAId || input.leadingTeamId === match.teamBId) {
        winner = input.leadingTeamId;
      } else if (a !== null && b !== null && a !== b) {
        winner = a > b ? match.teamAId : match.teamBId;
      }
      if (winner === null) {
        throw new LeagueError('INVALID_INPUT', '우세팀(leadingTeamId) 또는 서로 다른 점수가 필요합니다.');
      }
      match.statusType = 'normal';
      match.winnerTeamId = winner;
    }
  }

  state.updatedAt = now;
  if (state.status === 'COMPLETED') {
    // endsAt 이전에 시작되어 늦게 도착한 경기까지 반영한 뒤 우승 팀을 다시 정한다
    const standings = computeStandings({ ...state, championTeamId: null });
    const top = standings[0];
    if (top && top.played > 0) state.championTeamId = top.teamId;
  } else if (
    state.status === 'ACTIVE' &&
    state.matches.length > 0 &&
    state.matches.every((m) => m.status === 'completed')
  ) {
    completeLeague(state, now);
  }
  return match;
}

// ---------------------------------------------------------------------------
// 6단계 — 포스트시즌 자동 포맷 · 명예의 전당
// ---------------------------------------------------------------------------

export interface PostseasonFormat {
  key: 'grand-final' | 'grand-final-ace' | 'seven-four' | 'seven-four-ace' | 'custom';
  /** 예: '9판 5선', '7판 4선 + 에결 O' */
  label: string;
  games: number | null;
  winsNeeded: number | null;
  aceMatch: boolean;
  custom: boolean;
  description: string;
}

/** 내전 인원별 포스트시즌 자동 포맷 — 19명+ 9판5선 / 17~18 9판5선+에결 / 15~16 7판4선 / 13~14 7판4선+에결 / 13명 미만 안내 */
export function getPostseasonFormat(teamSize: number): PostseasonFormat {
  const count = Number.isFinite(teamSize) ? Math.floor(teamSize) : 0;
  if (count >= 19) {
    return {
      key: 'grand-final',
      label: '9판 5선',
      games: 9,
      winsNeeded: 5,
      aceMatch: false,
      custom: false,
      description: '19명 이상: 9판 5선으로 포스트시즌을 진행합니다.',
    };
  }
  if (count >= 17) {
    return {
      key: 'grand-final-ace',
      label: '9판 5선 + 에결 O',
      games: 9,
      winsNeeded: 5,
      aceMatch: true,
      custom: false,
      description: '17~18명: 9판 5선 + 에이스 결정전으로 진행합니다.',
    };
  }
  if (count >= 15) {
    return {
      key: 'seven-four',
      label: '7판 4선',
      games: 7,
      winsNeeded: 4,
      aceMatch: false,
      custom: false,
      description: '15~16명: 7판 4선으로 포스트시즌을 진행합니다.',
    };
  }
  if (count >= 13) {
    return {
      key: 'seven-four-ace',
      label: '7판 4선 + 에결 O',
      games: 7,
      winsNeeded: 4,
      aceMatch: true,
      custom: false,
      description: '13~14명: 7판 4선 + 에이스 결정전으로 진행합니다.',
    };
  }
  return {
    key: 'custom',
    label: '커스텀/모집 중 안내',
    games: null,
    winsNeeded: null,
    aceMatch: false,
    custom: true,
    description: '13명 미만은 커스텀 포맷으로 진행하거나 인원을 더 모집 중입니다.',
  };
}

/** 명예의 전당 기록 — 회차, 우승 조/조장, MVP, 승점왕, 조원 명단, 기록일 */
export interface HallOfFameEntry {
  id: string;
  clanId: string;
  leagueId: string | null;
  /** 회차 (예: '35회') */
  season: string;
  championTeamId: string | null;
  championTeamName: string;
  championCaptainId: string | null;
  championCaptainNickname: string;
  mvpUserId: string | null;
  mvpNickname: string;
  pointsKingUserId: string | null;
  pointsKingNickname: string;
  pointsKingPoints: number | null;
  members: { userId: string; nickname: string; teamName?: string }[];
  recordedBy: string | null;
  recordedAt: string;
}

// ---------------------------------------------------------------------------
// 화면·API 응답용 뷰 모델
// ---------------------------------------------------------------------------

export interface LeagueParticipantInfo {
  userId: string;
  nickname: string;
  mmr: number;
  joinedAt: string;
  isCaptain: boolean;
  teamId: string | null;
  teamName: string | null;
  pickNumber: number | null;
}

export interface LeagueTeamMemberInfo {
  userId: string;
  nickname: string;
  isCaptain: boolean;
  pickNumber: number | null;
  addedAt: string;
}

export interface LeagueTeamInfo {
  id: string;
  name: string;
  slot: number;
  captainId: string;
  captainNickname: string;
  memberCount: number;
  members: LeagueTeamMemberInfo[];
}

export interface DraftSlotInfo {
  pickNumber: number;
  round: number;
  pickInRound: number;
  teamId: string;
  teamName: string;
  captainNickname: string;
  picked: boolean;
  userId: string | null;
  nickname: string | null;
  pickedBy: string | null;
  proxy: boolean;
  pickedAt: string | null;
}

export interface DraftPoolEntry {
  userId: string;
  nickname: string;
  mmr: number;
}

export interface LeagueDraftInfo {
  mode: DraftMode;
  order: DraftSlotInfo[];
  picksMade: number;
  totalPicks: number;
  currentPickNumber: number | null;
  currentTeamId: string | null;
  currentTeamName: string | null;
  currentCaptainId: string | null;
  currentCaptainNickname: string | null;
  pool: DraftPoolEntry[];
  isComplete: boolean;
}

export interface LeagueMatchInfo {
  id: string;
  round: number;
  teamAId: string;
  teamBId: string;
  teamAName: string;
  teamBName: string;
  status: 'scheduled' | 'completed';
  scoreA: number | null;
  scoreB: number | null;
  winnerTeamId: string | null;
  winnerTeamName: string | null;
  recordedBy: string | null;
  recordedAt: string | null;
  startedAt: string | null;
  isDexMatch: boolean;
  statusType: LeagueMatchStatusType;
  abandonedTeamId: string | null;
  disasterScoreDiff: number | null;
  teamAPlayerIds: string[];
  teamBPlayerIds: string[];
  teamAPlayerNames: string[];
  teamBPlayerNames: string[];
  source: LeagueMatchSource;
}

export interface LeagueDetail {
  id: string;
  clanId: string;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  teamCount: number;
  draftMode: DraftMode;
  allowMidLeagueJoin: boolean;
  draftLastRoundStartTeamIndex: number | null;
  rules: LeagueRules;
  endsAt: string | null;
  removedUserIds: string[];
  status: LeagueStatus;
  createdBy: string;
  createdAt: string;
  startedAt: string | null;
  activatedAt: string | null;
  completedAt: string | null;
  participants: LeagueParticipantInfo[];
  captainIds: string[];
  teams: LeagueTeamInfo[];
  draft: LeagueDraftInfo;
  matches: LeagueMatchInfo[];
  standings: StandingRow[];
  /** 6단계: 개인별 자동 계산 포인트·도감 진행도 */
  playerPoints: PlayerPointsRow[];
  /** 6단계: 조별 개인 포인트 합산 순위 */
  teamPlayerPoints: LeagueTeamPointRow[];
  /** 6단계: 참가 인원 기준 포스트시즌 자동 포맷 */
  postseason: PostseasonFormat;
  completedMatches: number;
  totalMatches: number;
  championTeamId: string | null;
  championTeamName: string | null;
  /** 조회자의 클랜 내 역할 (클랜원이 아니면 null) */
  myRole: ClanRole | null;
  myTeamId: string | null;
  myTeamName: string | null;
  canManage: boolean;
}

export interface LeagueSummary {
  id: string;
  clanId: string;
  title: string;
  status: LeagueStatus;
  startDate: string;
  endDate: string;
  teamCount: number;
  draftMode: DraftMode;
  allowMidLeagueJoin: boolean;
  participantCount: number;
  teamCountFilled: number;
  completedMatches: number;
  totalMatches: number;
  championTeamId: string | null;
  championTeamName: string | null;
  createdAt: string;
}

export function summarizeLeague(state: LeagueState): LeagueSummary {
  return {
    id: state.id,
    clanId: state.clanId,
    title: state.title,
    status: state.status,
    startDate: state.startDate,
    endDate: state.endDate,
    teamCount: state.teamCount,
    draftMode: state.draftMode,
    allowMidLeagueJoin: state.allowMidLeagueJoin,
    participantCount: state.participants.length,
    teamCountFilled: state.teams.length,
    completedMatches: state.matches.filter((m) => m.status === 'completed').length,
    totalMatches: state.matches.length,
    championTeamId: state.championTeamId,
    championTeamName: state.championTeamId
      ? (state.teams.find((t) => t.id === state.championTeamId)?.name ?? null)
      : null,
    createdAt: state.createdAt,
  };
}

export interface LeagueViewOptions {
  viewerId?: string | null;
  viewerRole?: ClanRole | null;
  /** 깐부 오늘 경기 수 계산 기준 시각 (기본 Date.now()) */
  nowMs?: number;
}

export function buildLeagueDetail(state: LeagueState, options: LeagueViewOptions = {}): LeagueDetail {
  const teamsSorted = [...state.teams].sort((a, b) => a.slot - b.slot);
  const teamById = new Map(teamsSorted.map((team) => [team.id, team]));

  const participants: LeagueParticipantInfo[] = state.participants.map((p) => {
    const team = teamsSorted.find((t) => t.members.some((m) => m.userId === p.userId));
    const member = team?.members.find((m) => m.userId === p.userId);
    return {
      userId: p.userId,
      nickname: p.nickname,
      mmr: p.mmr,
      joinedAt: p.joinedAt,
      isCaptain: state.captainIds.includes(p.userId),
      teamId: team?.id ?? null,
      teamName: team?.name ?? null,
      pickNumber: member?.pickNumber ?? null,
    };
  });

  const teams: LeagueTeamInfo[] = teamsSorted.map((team) => ({
    id: team.id,
    name: team.name,
    slot: team.slot,
    captainId: team.captainId,
    captainNickname: team.captainNickname,
    memberCount: team.members.length,
    members: team.members.map((m) => ({ ...m })),
  }));

  const pickByNumber = new Map(state.picks.map((pick) => [pick.pickNumber, pick]));
  const slots = leagueDraftOrder(state);
  const order: DraftSlotInfo[] = slots.map((slot) => {
    const team = teamById.get(slot.teamId);
    const pick = pickByNumber.get(slot.pickNumber);
    return {
      pickNumber: slot.pickNumber,
      round: slot.round,
      pickInRound: slot.pickInRound,
      teamId: slot.teamId,
      teamName: team?.name ?? '',
      captainNickname: team?.captainNickname ?? '',
      picked: pick !== undefined,
      userId: pick?.userId ?? null,
      nickname: pick?.nickname ?? null,
      pickedBy: pick?.pickedBy ?? null,
      proxy: pick?.proxy ?? false,
      pickedAt: pick?.pickedAt ?? null,
    };
  });

  const poolEntries = draftPool(state);
  const picksMade = state.picks.length;
  const totalPicks = state.status === 'DRAFTING' ? slots.length : picksMade;
  const currentSlot = state.status === 'DRAFTING' && picksMade < slots.length ? order[picksMade] : null;
  const currentTeam = currentSlot ? teamById.get(currentSlot.teamId) : null;

  const draft: LeagueDraftInfo = {
    mode: state.draftMode,
    order,
    picksMade,
    totalPicks,
    currentPickNumber: currentSlot?.pickNumber ?? null,
    currentTeamId: currentSlot?.teamId ?? null,
    currentTeamName: currentSlot?.teamName ?? null,
    currentCaptainId: currentTeam?.captainId ?? null,
    currentCaptainNickname: currentTeam?.captainNickname ?? null,
    pool: poolEntries.map((p) => ({ userId: p.userId, nickname: p.nickname, mmr: p.mmr })),
    isComplete:
      state.status === 'ACTIVE' || state.status === 'COMPLETED'
        ? true
        : state.status === 'DRAFTING'
          ? picksMade >= slots.length
          : false,
  };

  const matches: LeagueMatchInfo[] = state.matches.map((match) => {
    const teamA = teamById.get(match.teamAId);
    const teamB = teamById.get(match.teamBId);
    const sideNames = (team: LeagueTeam | undefined, explicitIds: string[] | undefined): string[] => {
      if (explicitIds && explicitIds.length > 0) return explicitIds.map((id) => nicknameOf(state, id));
      return (team?.members ?? []).map((m) => m.nickname);
    };
    const teamAPlayerIds = match.teamAPlayerIds ?? [];
    const teamBPlayerIds = match.teamBPlayerIds ?? [];
    return {
      id: match.id,
      round: match.round,
      teamAId: match.teamAId,
      teamBId: match.teamBId,
      teamAName: teamA?.name ?? '',
      teamBName: teamB?.name ?? '',
      status: match.status,
      scoreA: match.scoreA,
      scoreB: match.scoreB,
      winnerTeamId: match.winnerTeamId,
      winnerTeamName: match.winnerTeamId ? (teamById.get(match.winnerTeamId)?.name ?? null) : null,
      recordedBy: match.recordedBy,
      recordedAt: match.recordedAt,
      startedAt: match.startedAt ?? null,
      isDexMatch: match.isDexMatch === true,
      statusType: match.statusType ?? 'normal',
      abandonedTeamId: match.abandonedTeamId ?? null,
      disasterScoreDiff: match.disasterScoreDiff ?? null,
      teamAPlayerIds,
      teamBPlayerIds,
      teamAPlayerNames: sideNames(teamA, teamAPlayerIds),
      teamBPlayerNames: sideNames(teamB, teamBPlayerIds),
      source: match.source ?? 'schedule',
    };
  });

  const standings = computeStandings(state);
  const rules = getLeagueRules(state);
  const nowMs = options.nowMs ?? Date.now();
  const playerPoints = calculateLeaguePlayerPoints(state, nowMs);
  const teamPlayerPoints = calculateLeagueTeamPoints(playerPoints, state);
  const postseason = getPostseasonFormat(state.participants.length);
  const championTeam = state.championTeamId ? teamById.get(state.championTeamId) : undefined;
  const viewerRole = options.viewerRole ?? null;
  const myTeam = options.viewerId ? teamsSorted.find((t) => t.members.some((m) => m.userId === options.viewerId)) : undefined;

  return {
    id: state.id,
    clanId: state.clanId,
    title: state.title,
    description: state.description,
    startDate: state.startDate,
    endDate: state.endDate,
    teamCount: state.teamCount,
    draftMode: state.draftMode,
    allowMidLeagueJoin: state.allowMidLeagueJoin,
    draftLastRoundStartTeamIndex: state.draftLastRoundStartTeamIndex ?? null,
    rules,
    endsAt: state.endsAt ?? null,
    removedUserIds: [...(state.removedUserIds ?? [])],
    status: state.status,
    createdBy: state.createdBy,
    createdAt: state.createdAt,
    startedAt: state.startedAt,
    activatedAt: state.activatedAt,
    completedAt: state.completedAt,
    participants,
    captainIds: [...state.captainIds],
    teams,
    draft,
    matches,
    standings,
    playerPoints,
    teamPlayerPoints,
    postseason,
    completedMatches: matches.filter((m) => m.status === 'completed').length,
    totalMatches: matches.length,
    championTeamId: state.championTeamId,
    championTeamName: championTeam?.name ?? null,
    myRole: viewerRole,
    myTeamId: myTeam?.id ?? null,
    myTeamName: myTeam?.name ?? null,
    canManage: viewerRole === 'leader' || viewerRole === 'officer',
  };
}

// ---------------------------------------------------------------------------
// 7단계 — 포스트시즌 조장 엔트리(라인업) 선별 · 세트/에결 시리즈 · 지각/베네핏/패널티
// ---------------------------------------------------------------------------

export const POSTSEASON_MIN_GAMES_DEFAULT = 7;
export const POSTSEASON_LATE_PENALTY_MINUTES = 5;
export const POSTSEASON_LATE_PENALTY_POINTS = -100;
export const POSTSEASON_LATE_FORFEIT_MINUTES = 15;
export const POSTSEASON_BENEFIT_POINTS = 100;
export const POSTSEASON_PENALTY_POINTS = -100;
export const POSTSEASON_CUSTOM_DEFAULT_MAX_SETS = 5;
export const POSTSEASON_CUSTOM_DEFAULT_WINS_REQUIRED = 3;
export const POSTSEASON_BANNED_COMBOS_MEMO = '2개 조합 금지';
export const POSTSEASON_VOICE_CHAT_NOTICE =
  '포스트시즌은 화공(화상·음성 공유) 필수입니다. 양 팀 모두 화공에 참여해야 경기를 진행할 수 있습니다.';

export type PostseasonStatus = 'ACTIVE' | 'COMPLETED';
export type PostseasonSeriesStatus = 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED';
export type PostseasonRoundStage = 'semifinal' | 'final';
export type PostseasonAutoLateSource = 'checkin' | 'manual';
export type PostseasonDrawMethod = 'ladder' | 'pinball';
export type PostseasonLateVerdict = 'normal' | 'penalty' | 'forfeit';

/** 세트 결과 레코드 (원점수 + 수동 보정 + 자동 베네핏/패널티 + 지각 판정) */
export interface PostseasonSetResult {
  setNumber: number;
  /** 에결(에이스 결정전) 세트 여부 — 정규 세트 동점 시 승부를 가른다 */
  isAceMatch: boolean;
  status: 'scheduled' | 'completed';
  scoreA: number | null;
  scoreB: number | null;
  /** 관리자가 입력한 수동 베네핏/패널티 보정 (예: ±100) */
  adjustmentA: number;
  adjustmentB: number;
  /** 적용된 포스트시즌 베네핏/패널티 자동 보정 */
  modifierAdjustmentA: number;
  modifierAdjustmentB: number;
  /** 지각 시간(분). 5분 이상 -100점, 15분 이상 탈주패 */
  lateMinutes: number | null;
  lateTeamId: string | null;
  lateAdjustment: number;
  lateForfeit: boolean;
  /** 세트 예정 시각(ISO). 없으면 시리즈 기본 예정 시각(series.scheduledAt)을 따른다 */
  scheduledAt?: string | null;
  /** 팀 A 체크인 시각(ISO) — 조장/멤버(또는 관리자)가 기록 */
  teamACheckInAt?: string | null;
  /** 팀 B 체크인 시각(ISO) */
  teamBCheckInAt?: string | null;
  /** 실제 세트 시작 시각(ISO) — 양 팀 체크인 시 더 늦은 체크인 시각으로 자동 기록 */
  actualStartedAt?: string | null;
  /** 지각 산출 출처: 'checkin' = 체크인/실제 시작 시각 자동 계산, 'manual' = 관리자 수동 입력 */
  autoLateSource?: PostseasonAutoLateSource | null;
  effectiveScoreA: number | null;
  effectiveScoreB: number | null;
  winnerTeamId: string | null;
  recordedBy: string | null;
  recordedAt: string | null;
  note: string;
}

// ---------------------------------------------------------------------------
// 포스트시즌 일정·체크인·자동 지각 판정 helper
// ---------------------------------------------------------------------------

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * 예정/체크인 시각 입력 정규화.
 *  - ISO 8601 (타임존 포함: 2026-12-28T20:00:00+09:00 / ...Z)
 *  - KST 로컬 입력 (타임존 생략: 2026-12-28 20:00 / 2026-12-28T20:00[:00]) → Asia/Seoul(+09:00) 기준 해석
 *  - null / '' → null (일정 해제)
 */
export function normalizePostseasonDateTime(value: unknown, label = '시각'): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') {
    throw new LeagueError('INVALID_INPUT', `${label}은 ISO 8601 또는 KST 날짜/시각 문자열이어야 합니다.`);
  }
  const raw = value.trim();
  if (raw.length === 0) return null;
  const local = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
  if (local) {
    const year = Number(local[1]);
    const month = Number(local[2]);
    const day = Number(local[3]);
    const hour = Number(local[4]);
    const minute = Number(local[5]);
    const second = Number(local[6] ?? '0');
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
      throw new LeagueError('INVALID_INPUT', `${label}이 올바른 날짜/시각이 아닙니다.`);
    }
    const utc = Date.UTC(year, month - 1, day, hour, minute, second);
    const check = new Date(utc);
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day ||
      check.getUTCHours() !== hour ||
      check.getUTCMinutes() !== minute
    ) {
      throw new LeagueError('INVALID_INPUT', `${label}이 올바른 날짜/시각이 아닙니다.`);
    }
    return new Date(utc - KST_OFFSET_MS).toISOString();
  }
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    throw new LeagueError(
      'INVALID_INPUT',
      `${label}은 ISO 8601(예: 2026-12-28T20:00:00+09:00) 또는 KST 시각(예: 2026-12-28 20:00) 형식이어야 합니다.`,
    );
  }
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw new LeagueError('INVALID_INPUT', `${label}이 올바른 날짜/시각이 아닙니다.`);
  return new Date(ms).toISOString();
}

/** 지각 분수 = max(0, floor((도착 - 예정) / 60000)). 시각이 없거나 올바르지 않으면 null */
export function calculateLateMinutes(scheduledAt: string | null | undefined, arrivedAt: string | null | undefined): number | null {
  if (!scheduledAt || !arrivedAt) return null;
  const scheduledMs = Date.parse(scheduledAt);
  const arrivedMs = Date.parse(arrivedAt);
  if (!Number.isFinite(scheduledMs) || !Number.isFinite(arrivedMs)) return null;
  return Math.max(0, Math.floor((arrivedMs - scheduledMs) / 60000));
}

/** 지각 분수 → 판정 (0~4분 정상 / 5~14분 -100점 / 15분+ 탈주패) */
export function evaluatePostseasonLate(minutes: number | null | undefined): {
  verdict: PostseasonLateVerdict | null;
  adjustment: number;
  forfeit: boolean;
  label: string;
} {
  if (minutes === null || minutes === undefined) {
    return { verdict: null, adjustment: 0, forfeit: false, label: '지각 없음' };
  }
  if (minutes >= POSTSEASON_LATE_FORFEIT_MINUTES) {
    return { verdict: 'forfeit', adjustment: 0, forfeit: true, label: `지각 ${minutes}분 (탈주패)` };
  }
  if (minutes >= POSTSEASON_LATE_PENALTY_MINUTES) {
    return { verdict: 'penalty', adjustment: POSTSEASON_LATE_PENALTY_POINTS, forfeit: false, label: `지각 ${minutes}분 (-100점)` };
  }
  return { verdict: 'normal', adjustment: 0, forfeit: false, label: '정상' };
}

/** 자동 지각 미리보기 라벨: '정상' | '지각 7분 (-100점)' | '지각 18분 (탈주패)' */
export function formatPostseasonLateLabel(minutes: number | null | undefined): string {
  return evaluatePostseasonLate(minutes).label;
}

/** 세트 조회용 팀별 지각 내역 */
export interface PostseasonTeamLateView {
  teamId: string;
  teamName: string;
  checkInAt: string | null;
  arrivedAt: string | null;
  /** 예정 시각 대비 지각 분(도착 시각 기준). 산출 불가면 null */
  lateMinutes: number | null;
  verdict: PostseasonLateVerdict | null;
  /** 이 조에 반영되는(또는 미리보기) 지각 보정 — 5~14분 -100, 탈주패는 0 */
  adjustment: number;
  forfeit: boolean;
  /** 예정 시각이 지났는데 아직 체크인하지 않아 현재 시각으로 잠정 계산한 값인지 */
  provisional: boolean;
  label: string;
}

/** 세트 단위 자동 지각 미리보기 */
export interface PostseasonLatePreview {
  /** 'checkin' = 체크인/실제 시작 시각 기반 자동 계산, 'manual' = 수동 입력, null = 산출 전 */
  source: PostseasonAutoLateSource | null;
  lateTeamId: string | null;
  lateTeamName: string | null;
  lateMinutes: number | null;
  adjustment: number;
  forfeit: boolean;
  provisional: boolean;
  /** '정상' | '지각 7분 (-100점)' | '지각 18분 (탈주패)' | '일정 미설정' | '체크인 대기' | '지각 없음' */
  label: string;
  teamA: PostseasonTeamLateView;
  teamB: PostseasonTeamLateView;
}

export interface PostseasonLineupSet {
  setNumber: number;
  playerIds: string[];
  playerNames: string[];
}

/** 조장이 제출한 팀 엔트리 — 세트별 2인 페어 + (에결 포맷이면) 에결 멤버 */
export interface PostseasonLineup {
  teamId: string;
  sets: PostseasonLineupSet[];
  acePlayerIds: string[];
  acePlayerNames: string[];
  submittedBy: string;
  submittedByName: string;
  /** 조장이 아닌 클랜 관리자(클랜장/부클랜장)가 대리 제출했는지 */
  proxy: boolean;
  submittedAt: string;
  updatedAt: string;
}

export interface PostseasonSeries {
  id: string;
  leagueId: string;
  /** 1-based 라운드 (1 = 준결승/결승, 2 = 결승) */
  round: number;
  totalRounds: number;
  stage: PostseasonRoundStage;
  title: string;
  teamAId: string;
  teamBId: string;
  teamARank: number;
  teamBRank: number;
  teamAName: string;
  teamBName: string;
  formatKey: PostseasonFormat['key'];
  formatLabel: string;
  maxSets: number;
  winsRequired: number;
  hasAceMatch: boolean;
  /** 에결이 있으면 maxSets - 1, 없으면 maxSets */
  regularSets: number;
  voiceChatRequired: boolean;
  status: PostseasonSeriesStatus;
  winsA: number;
  winsB: number;
  sets: PostseasonSetResult[];
  lineups: PostseasonLineup[];
  winnerTeamId: string | null;
  createdAt: string;
  createdBy: string;
  startedAt: string | null;
  completedAt: string | null;
  /** 시리즈 기본 예정 시각(ISO). 개별 세트에 set.scheduledAt 이 있으면 세트 값이 우선 */
  scheduledAt?: string | null;
  /** 양 팀 엔트리 동시 공개 시각(ISO) — 양 팀 모두 제출하면 자동 기록 */
  revealedAt?: string | null;
  /** 마지막 베네핏/패널티 세트 추첨 방식·시드·결과(재생 검증용). 정본은 modifiers.draw */
  drawMethod?: PostseasonDrawMethod | null;
  drawSeed?: string | null;
  drawResult?: PostseasonBenefitDraw | null;
}

export interface PostseasonTeamModifier {
  teamId: string;
  teamName: string;
  rank: number;
  /** 랜덤 +100 베네핏 적용 세트 번호 (1-based) — 1등조 */
  benefitSetNumbers: number[];
  benefitPoints: number;
  /** 랜덤 -100 패널티 적용 세트 번호 — 3등조 */
  penaltySetNumbers: number[];
  penaltyPoints: number;
  /** 모든 경기 -100 패널티 — 4개 조 이상 진행 시 꼴등조 */
  allGamesPenalty: number;
  /** 1등조: 2개 조합 금지 메모 */
  bannedCombosMemo: string;
  note: string;
}

export interface PostseasonModifiers {
  applied: boolean;
  appliedAt: string | null;
  appliedBy: string | null;
  generatedAt: string;
  updatedAt: string;
  /** 3등조 추가 패널티 산정에 쓴 2등조-3등조 규정 승점 차 */
  secondThirdGapPoints: number | null;
  extraPenaltyGamesForGap: number;
  teams: PostseasonTeamModifier[];
  notes: string[];
  /** 사다리타기/핀볼 추첨으로 결정한 베네핏·패널티 세트 결과(시드 재생 검증용) */
  draw?: PostseasonBenefitDraw | null;
}

// ---------------------------------------------------------------------------
// 사다리타기 / 핀볼 추첨 — 시드 기반 공정 추첨 (누구나 같은 시드로 재생 검증)
// ---------------------------------------------------------------------------

export interface PostseasonDrawRung {
  /** 0-based 행 (위→아래) */
  row: number;
  /** 0-based 열 — col 과 col+1 사이 가로줄 */
  col: number;
}

export interface PostseasonDrawPath {
  teamId: string;
  teamName: string;
  kind: 'benefit' | 'penalty';
  /** 출발 슬롯 (0-based) */
  startCol: number;
  /** 도착 슬롯 (0-based) */
  endCol: number;
  /** 당첨 세트 번호 (1-based) */
  setNumber: number;
  /** 핀볼 경로 점(정규화 0~1, x 좌→우 / y 위→아래). 사다리는 빈 배열 */
  points: { x: number; y: number }[];
}

export interface PostseasonLadderData {
  method: 'ladder';
  slots: number;
  rows: number;
  rungs: PostseasonDrawRung[];
  paths: PostseasonDrawPath[];
  /** 하단 슬롯 라벨 = 세트 번호 (1..slots) */
  slotLabels: number[];
}

export interface PostseasonPinballData {
  method: 'pinball';
  slots: number;
  rows: number;
  pegs: { x: number; y: number }[];
  paths: PostseasonDrawPath[];
  slotLabels: number[];
}

export interface PostseasonDrawTeamResult {
  teamId: string;
  teamName: string;
  rank: number;
  benefitSetNumbers: number[];
  penaltySetNumbers: number[];
}

export interface PostseasonBenefitDraw {
  method: PostseasonDrawMethod;
  /** 추첨 시드 — 같은 시드·같은 방식이면 항상 같은 결과가 나온다 */
  seed: string;
  seriesId: string;
  /** 추첨 대상 세트 수 (= 시리즈 regularSets) */
  slots: number;
  teams: PostseasonDrawTeamResult[];
  ladderData: PostseasonLadderData | null;
  pinballData: PostseasonPinballData | null;
  drawnAt: string | null;
  drawnBy: string | null;
}

/** 리그별 포스트시즌 상태 (ClanStore 스냅샷의 postseason[leagueId] 에 영속화) */
export interface PostseasonState {
  leagueId: string;
  status: PostseasonStatus;
  formatKey: PostseasonFormat['key'];
  formatLabel: string;
  maxSets: number;
  winsRequired: number;
  hasAceMatch: boolean;
  regularSets: number;
  minGamesForPostseason: number;
  allowIneligiblePlayers: boolean;
  /** false(기본) = 시리즈 내 동일 멤버 중복 출전 차단, true = 허용(경고 표시) */
  allowDuplicateSetPlayers: boolean;
  voiceChatRequired: boolean;
  series: PostseasonSeries[];
  modifiers: PostseasonModifiers | null;
  championTeamId: string | null;
  championTeamName: string | null;
  startedBy: string;
  startedAt: string;
  updatedAt: string;
}

export interface StartPostseasonOptions {
  maxSets?: unknown;
  winsRequired?: unknown;
  hasAceMatch?: unknown;
  minGamesForPostseason?: unknown;
  allowIneligiblePlayers?: unknown;
  allowDuplicateSetPlayers?: unknown;
  voiceChatRequired?: unknown;
  rng?: () => number;
}

interface ResolvedPostseasonFormat {
  format: PostseasonFormat;
  key: PostseasonFormat['key'];
  label: string;
  maxSets: number;
  winsRequired: number;
  hasAceMatch: boolean;
  regularSets: number;
  custom: boolean;
}

function validatePostseasonInteger(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new LeagueError('INVALID_INPUT', `${label} 값이 올바르지 않습니다. (${min}~${max} 정수)`);
  }
  return value;
}

/** 리그 참가 인원 기준 자동 포맷 + 관리자 오버라이드(커스텀 판수/선승/에결)를 확정한다 */
export function resolvePostseasonFormat(league: LeagueState, options: StartPostseasonOptions = {}): ResolvedPostseasonFormat {
  const format = getPostseasonFormat(league.participants.length);
  let maxSets = format.games ?? POSTSEASON_CUSTOM_DEFAULT_MAX_SETS;
  let winsRequired = format.winsNeeded ?? POSTSEASON_CUSTOM_DEFAULT_WINS_REQUIRED;
  let hasAceMatch = format.aceMatch;
  let custom = format.custom;
  if (options.maxSets !== undefined && options.maxSets !== null) {
    maxSets = validatePostseasonInteger(options.maxSets, 1, 15, '포스트시즌 판수(maxSets)');
    custom = true;
  }
  if (options.winsRequired !== undefined && options.winsRequired !== null) {
    winsRequired = validatePostseasonInteger(options.winsRequired, 1, maxSets, '포스트시즌 선승 수(winsRequired)');
    custom = true;
  }
  if (options.hasAceMatch !== undefined && options.hasAceMatch !== null) {
    if (typeof options.hasAceMatch !== 'boolean') {
      throw new LeagueError('INVALID_INPUT', '에결 여부(hasAceMatch)는 true/false 여야 합니다.');
    }
    hasAceMatch = options.hasAceMatch;
    custom = true;
  }
  const regularSets = hasAceMatch ? maxSets - 1 : maxSets;
  if (regularSets < 1) {
    throw new LeagueError('INVALID_INPUT', '에결이 있는 포맷은 총 판수가 2판 이상이어야 합니다.');
  }
  if (winsRequired > regularSets) {
    throw new LeagueError('INVALID_INPUT', `선승 수(${winsRequired})는 정규 세트 수(${regularSets}) 이하여야 합니다.`);
  }
  const label = `${custom ? '커스텀 ' : ''}${maxSets}판 ${winsRequired}선${hasAceMatch ? ' + 에결 O' : ''}`;
  return { format, key: custom ? 'custom' : format.key, label, maxSets, winsRequired, hasAceMatch, regularSets, custom };
}

function emptyPostseasonSet(setNumber: number, isAceMatch: boolean): PostseasonSetResult {
  return {
    setNumber,
    isAceMatch,
    status: 'scheduled',
    scoreA: null,
    scoreB: null,
    adjustmentA: 0,
    adjustmentB: 0,
    modifierAdjustmentA: 0,
    modifierAdjustmentB: 0,
    lateMinutes: null,
    lateTeamId: null,
    lateAdjustment: 0,
    lateForfeit: false,
    scheduledAt: null,
    teamACheckInAt: null,
    teamBCheckInAt: null,
    actualStartedAt: null,
    autoLateSource: null,
    effectiveScoreA: null,
    effectiveScoreB: null,
    winnerTeamId: null,
    recordedBy: null,
    recordedAt: null,
    note: '',
  };
}

interface SeriesSeed {
  teamId: string;
  name: string;
  rank: number;
}

function createPostseasonSeriesRecord(args: {
  league: LeagueState;
  ps: Pick<PostseasonState, 'maxSets' | 'winsRequired' | 'hasAceMatch' | 'regularSets' | 'formatKey' | 'formatLabel' | 'voiceChatRequired'>;
  id: string;
  round: number;
  totalRounds: number;
  stage: PostseasonRoundStage;
  title: string;
  teamA: SeriesSeed;
  teamB: SeriesSeed;
  actorId: string;
  now: string;
}): PostseasonSeries {
  const { league, ps } = args;
  const sets: PostseasonSetResult[] = [];
  for (let n = 1; n <= ps.maxSets; n += 1) {
    sets.push(emptyPostseasonSet(n, ps.hasAceMatch && n === ps.maxSets));
  }
  return {
    id: args.id,
    leagueId: league.id,
    round: args.round,
    totalRounds: args.totalRounds,
    stage: args.stage,
    title: args.title,
    teamAId: args.teamA.teamId,
    teamBId: args.teamB.teamId,
    teamARank: args.teamA.rank,
    teamBRank: args.teamB.rank,
    teamAName: args.teamA.name,
    teamBName: args.teamB.name,
    formatKey: ps.formatKey,
    formatLabel: ps.formatLabel,
    maxSets: ps.maxSets,
    winsRequired: ps.winsRequired,
    hasAceMatch: ps.hasAceMatch,
    regularSets: ps.regularSets,
    voiceChatRequired: ps.voiceChatRequired,
    status: 'SCHEDULED',
    winsA: 0,
    winsB: 0,
    sets,
    lineups: [],
    winnerTeamId: null,
    createdAt: args.now,
    createdBy: args.actorId,
    startedAt: null,
    completedAt: null,
    scheduledAt: null,
    revealedAt: null,
    drawMethod: null,
    drawSeed: null,
    drawResult: null,
  };
}

/**
 * 포스트시즌 시작 — 정규 리그가 COMPLETED 된 뒤 정규 순위로 대진을 만든다.
 *  - 2개 조: 결승 1시리즈 (1위 vs 2위)
 *  - 3개 조: 준결승 (2위 vs 3위) → 결승 (1위 vs 준결승 승자)
 *  - 4개 조 이상: 준결승 (1위 vs 4위, 2위 vs 3위) → 결승 (승자끼리)
 * 포맷은 참가 인원 기준 getPostseasonFormat 자동 매핑(13명 미만은 커스텀 기본 5판 3선)이며
 * options 로 판수/선승/에결/최소 출전 판수/예외/중복 허용을 바꿀 수 있다.
 */
export function startPostseason(
  league: LeagueState,
  actorId: string,
  now: string,
  options: StartPostseasonOptions = {},
): PostseasonState {
  if (league.status !== 'COMPLETED') {
    throw new LeagueError('INVALID_STATUS', '리그가 종료(COMPLETED)된 뒤 포스트시즌을 시작할 수 있습니다.');
  }
  if (league.teams.length < 2) {
    throw new LeagueError('INVALID_STATUS', '포스트시즌을 진행하려면 2개 이상의 조가 필요합니다.');
  }
  const resolved = resolvePostseasonFormat(league, options);
  const minGamesForPostseason =
    options.minGamesForPostseason === undefined || options.minGamesForPostseason === null
      ? POSTSEASON_MIN_GAMES_DEFAULT
      : validatePostseasonInteger(options.minGamesForPostseason, 0, 1000, '최소 출전 판수(minGamesForPostseason)');
  if (options.allowIneligiblePlayers !== undefined && typeof options.allowIneligiblePlayers !== 'boolean') {
    throw new LeagueError('INVALID_INPUT', 'allowIneligiblePlayers 는 true/false 여야 합니다.');
  }
  if (options.allowDuplicateSetPlayers !== undefined && typeof options.allowDuplicateSetPlayers !== 'boolean') {
    throw new LeagueError('INVALID_INPUT', 'allowDuplicateSetPlayers 는 true/false 여야 합니다.');
  }
  if (options.voiceChatRequired !== undefined && typeof options.voiceChatRequired !== 'boolean') {
    throw new LeagueError('INVALID_INPUT', 'voiceChatRequired 는 true/false 여야 합니다.');
  }
  const ps: PostseasonState = {
    leagueId: league.id,
    status: 'ACTIVE',
    formatKey: resolved.key,
    formatLabel: resolved.label,
    maxSets: resolved.maxSets,
    winsRequired: resolved.winsRequired,
    hasAceMatch: resolved.hasAceMatch,
    regularSets: resolved.regularSets,
    minGamesForPostseason,
    allowIneligiblePlayers: options.allowIneligiblePlayers === true,
    allowDuplicateSetPlayers: options.allowDuplicateSetPlayers === true,
    voiceChatRequired: options.voiceChatRequired !== false,
    series: [],
    modifiers: null,
    championTeamId: null,
    championTeamName: null,
    startedBy: actorId,
    startedAt: now,
    updatedAt: now,
  };

  const standings = computeStandings({ ...league, championTeamId: null });
  const seed = (index: number): SeriesSeed => {
    const row = standings[index]!;
    return { teamId: row.teamId, name: row.teamName, rank: row.rank };
  };
  const teamCount = standings.length;
  const totalRounds = teamCount <= 2 ? 1 : 2;
  const matchups: { aIndex: number; bIndex: number }[] = [];
  if (teamCount === 2) {
    matchups.push({ aIndex: 0, bIndex: 1 });
  } else if (teamCount === 3) {
    matchups.push({ aIndex: 1, bIndex: 2 });
  } else {
    matchups.push({ aIndex: 0, bIndex: 3 });
    matchups.push({ aIndex: 1, bIndex: 2 });
  }
  matchups.forEach((matchup, index) => {
    const stage: PostseasonRoundStage = totalRounds === 1 ? 'final' : 'semifinal';
    const title =
      stage === 'final' ? '포스트시즌 결승' : matchups.length > 1 ? `포스트시즌 준결승 ${index + 1}경기` : '포스트시즌 준결승';
    ps.series.push(
      createPostseasonSeriesRecord({
        league,
        ps,
        id: `${league.id}-ps-${index + 1}`,
        round: 1,
        totalRounds,
        stage,
        title,
        teamA: seed(matchup.aIndex),
        teamB: seed(matchup.bIndex),
        actorId,
        now,
      }),
    );
  });
  ps.modifiers = generatePostseasonModifiers(league, { maxSets: ps.maxSets, hasAceMatch: ps.hasAceMatch }, now, options.rng);
  return ps;
}

function pickDistinctSetNumbers(pool: number[], count: number, rng: () => number): number[] {
  const copy = [...pool];
  const take = Math.max(0, Math.min(copy.length, count));
  for (let i = 0; i < take; i += 1) {
    const raw = rng();
    const safe = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999999) : 0;
    const j = i + Math.floor(safe * (copy.length - i));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy.slice(0, take).sort((a, b) => a - b);
}

/**
 * 순위별 베네핏/패널티 자동 초안.
 *  - 🥇 1등조: '2개 조합 금지' 메모 + 랜덤 2게임 +100점
 *  - 🥉 3등조: 랜덤 3게임 -100점 (2등조와 100점 차이당 패널티 +1게임)
 *  - 4개 조 이상 진행 시 꼴등조: 모든 경기 -100점
 */
export function generatePostseasonModifiers(
  league: LeagueState,
  params: { maxSets: number; hasAceMatch: boolean },
  now: string,
  rng: () => number = Math.random,
): PostseasonModifiers {
  const standings = computeStandings({ ...league, championTeamId: null });
  const regularSets = params.hasAceMatch ? Math.max(1, params.maxSets - 1) : params.maxSets;
  const pool = Array.from({ length: regularSets }, (_, i) => i + 1);
  const teamCount = standings.length;
  const second = standings[1];
  const third = standings[2];
  const gap = second && third ? Math.max(0, second.rulePoints - third.rulePoints) : null;
  const extraPenaltyGames = gap === null ? 0 : Math.floor(gap / 100);
  const teams: PostseasonTeamModifier[] = standings.map((row) => {
    const entry: PostseasonTeamModifier = {
      teamId: row.teamId,
      teamName: row.teamName,
      rank: row.rank,
      benefitSetNumbers: [],
      benefitPoints: 0,
      penaltySetNumbers: [],
      penaltyPoints: 0,
      allGamesPenalty: 0,
      bannedCombosMemo: '',
      note: '',
    };
    if (row.rank === 1) {
      entry.benefitSetNumbers = pickDistinctSetNumbers(pool, 2, rng);
      entry.benefitPoints = POSTSEASON_BENEFIT_POINTS;
      entry.bannedCombosMemo = POSTSEASON_BANNED_COMBOS_MEMO;
      entry.note = `1등조 베네핏: ${POSTSEASON_BANNED_COMBOS_MEMO} + 랜덤 ${entry.benefitSetNumbers.length}게임 +${POSTSEASON_BENEFIT_POINTS}점`;
    } else if (row.rank === 3) {
      const count = Math.min(regularSets, 3 + extraPenaltyGames);
      entry.penaltySetNumbers = pickDistinctSetNumbers(pool, count, rng);
      entry.penaltyPoints = POSTSEASON_PENALTY_POINTS;
      entry.note = `3등조 패널티: 랜덤 ${entry.penaltySetNumbers.length}게임 ${POSTSEASON_PENALTY_POINTS}점${
        extraPenaltyGames > 0 ? ` (2등조와 ${gap}점 차 → ${extraPenaltyGames}게임 추가)` : ''
      }`;
    } else if (teamCount >= 4 && row.rank === teamCount) {
      entry.allGamesPenalty = POSTSEASON_PENALTY_POINTS;
      entry.note = `꼴등조 패널티: 모든 경기 ${POSTSEASON_PENALTY_POINTS}점`;
    }
    return entry;
  });
  const notes = [
    '🥇 1등조: 2개 조합 금지 + 랜덤 2게임 +100점 베네핏',
    '🥉 3등조: 랜덤 3게임 -100점 (2등조와 100점 차이당 패널티 +1게임)',
    ...(teamCount >= 4 ? ['4개 조 이상 진행 시 꼴등조: 모든 경기 -100점 패널티'] : []),
    '클랜 관리자가 확인·수정한 뒤 적용하면 세트 결과에 자동 반영됩니다.',
  ];
  return {
    applied: false,
    appliedAt: null,
    appliedBy: null,
    generatedAt: now,
    updatedAt: now,
    secondThirdGapPoints: gap,
    extraPenaltyGamesForGap: extraPenaltyGames,
    teams,
    notes,
    draw: null,
  };
}

export interface ApplyPostseasonModifiersInput {
  teams?: unknown;
  notes?: unknown;
  applied?: unknown;
}

function parsePostseasonSetNumberList(value: unknown, maxSets: number, label: string): number[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new LeagueError('INVALID_INPUT', `${label} 배열이어야 합니다.`);
  const out: number[] = [];
  for (const raw of value) {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > maxSets) {
      throw new LeagueError('INVALID_INPUT', `${label} 값은 1~${maxSets} 사이의 세트 번호여야 합니다.`);
    }
    if (!out.includes(raw)) out.push(raw);
  }
  return out.sort((a, b) => a - b);
}

function modifierAdjustmentForTeam(ps: PostseasonState, teamId: string, setNumber: number): number {
  const mods = ps.modifiers;
  if (!mods || !mods.applied) return 0;
  const team = mods.teams.find((entry) => entry.teamId === teamId);
  if (!team) return 0;
  let total = team.allGamesPenalty;
  if (team.benefitSetNumbers.includes(setNumber)) total += team.benefitPoints;
  if (team.penaltySetNumbers.includes(setNumber)) total += team.penaltyPoints;
  return total;
}

function recomputeCompletedSet(ps: PostseasonState, series: PostseasonSeries, set: PostseasonSetResult): void {
  set.modifierAdjustmentA = modifierAdjustmentForTeam(ps, series.teamAId, set.setNumber);
  set.modifierAdjustmentB = modifierAdjustmentForTeam(ps, series.teamBId, set.setNumber);
  if (set.status !== 'completed' || set.scoreA === null || set.scoreB === null) {
    set.effectiveScoreA = null;
    set.effectiveScoreB = null;
    set.winnerTeamId = null;
    return;
  }
  const lateA = set.lateTeamId === series.teamAId ? set.lateAdjustment : 0;
  const lateB = set.lateTeamId === series.teamBId ? set.lateAdjustment : 0;
  const effA = set.scoreA + set.adjustmentA + set.modifierAdjustmentA + lateA;
  const effB = set.scoreB + set.adjustmentB + set.modifierAdjustmentB + lateB;
  set.effectiveScoreA = effA;
  set.effectiveScoreB = effB;
  if (set.lateForfeit) {
    set.winnerTeamId = set.lateTeamId === series.teamAId ? series.teamBId : series.teamAId;
  } else {
    set.winnerTeamId = effA > effB ? series.teamAId : effB > effA ? series.teamBId : null;
  }
}

function recomputeSeriesWins(series: PostseasonSeries): void {
  const regular = series.sets.filter((s) => !s.isAceMatch);
  series.winsA = regular.filter((s) => s.status === 'completed' && s.winnerTeamId === series.teamAId).length;
  series.winsB = regular.filter((s) => s.status === 'completed' && s.winnerTeamId === series.teamBId).length;
}

function finishSeries(series: PostseasonSeries, winnerTeamId: string | null, now: string): void {
  series.status = 'COMPLETED';
  series.winnerTeamId = winnerTeamId;
  series.completedAt = now;
}

function seriesAcePending(series: PostseasonSeries): boolean {
  if (!series.hasAceMatch || series.status === 'COMPLETED') return false;
  const regular = series.sets.filter((s) => !s.isAceMatch);
  return (
    regular.every((s) => s.status === 'completed') &&
    series.winsA < series.winsRequired &&
    series.winsB < series.winsRequired &&
    series.winsA === series.winsB
  );
}

/** 세트 결과로 시리즈 승패를 다시 집계한다. 새로 시리즈가 종료되면 true */
function updateSeriesOutcome(series: PostseasonSeries, now: string): boolean {
  if (series.status === 'COMPLETED') return false;
  recomputeSeriesWins(series);
  const regular = series.sets.filter((s) => !s.isAceMatch);
  const aceSet = series.sets.find((s) => s.isAceMatch);
  if (series.winsA >= series.winsRequired) {
    finishSeries(series, series.teamAId, now);
    return true;
  }
  if (series.winsB >= series.winsRequired) {
    finishSeries(series, series.teamBId, now);
    return true;
  }
  if (aceSet && aceSet.status === 'completed' && aceSet.winnerTeamId) {
    finishSeries(series, aceSet.winnerTeamId, now);
    return true;
  }
  if (regular.every((s) => s.status === 'completed')) {
    if (series.hasAceMatch && series.winsA === series.winsB) return false; // 에결 대기
    const winner = series.winsA > series.winsB ? series.teamAId : series.winsB > series.winsA ? series.teamBId : null;
    finishSeries(series, winner, now);
    return true;
  }
  return false;
}

function advancePostseasonBracket(
  league: LeagueState,
  ps: PostseasonState,
  completedSeries: PostseasonSeries,
  actorId: string,
  now: string,
): void {
  if (completedSeries.round >= completedSeries.totalRounds) {
    ps.status = 'COMPLETED';
    ps.championTeamId = completedSeries.winnerTeamId;
    ps.championTeamName = completedSeries.winnerTeamId
      ? completedSeries.winnerTeamId === completedSeries.teamAId
        ? completedSeries.teamAName
        : completedSeries.teamBName
      : null;
    ps.updatedAt = now;
    return;
  }
  const roundSeries = ps.series.filter((s) => s.round === completedSeries.round);
  if (!roundSeries.every((s) => s.status === 'COMPLETED' && s.winnerTeamId !== null)) return;
  if (ps.series.some((s) => s.round === completedSeries.round + 1)) return;
  const standings = computeStandings({ ...league, championTeamId: null });
  const rankByTeam = new Map(standings.map((row) => [row.teamId, row]));
  let finalistIds: string[];
  if (roundSeries.length === 1) {
    finalistIds = [standings[0]!.teamId, roundSeries[0]!.winnerTeamId!];
  } else {
    finalistIds = roundSeries.map((s) => s.winnerTeamId!);
  }
  finalistIds = [...new Set(finalistIds)].sort(
    (a, b) => (rankByTeam.get(a)?.rank ?? 999) - (rankByTeam.get(b)?.rank ?? 999),
  );
  const [aId, bId] = finalistIds;
  if (!aId || !bId) return;
  const toSeed = (teamId: string): SeriesSeed => {
    const row = rankByTeam.get(teamId);
    return { teamId, name: row?.teamName ?? teamId, rank: row?.rank ?? 0 };
  };
  const nextIndex = ps.series.length + 1;
  ps.series.push(
    createPostseasonSeriesRecord({
      league,
      ps,
      id: `${league.id}-ps-${nextIndex}`,
      round: completedSeries.round + 1,
      totalRounds: completedSeries.totalRounds,
      stage: 'final',
      title: '포스트시즌 결승',
      teamA: toSeed(aId),
      teamB: toSeed(bId),
      actorId,
      now,
    }),
  );
  ps.updatedAt = now;
}

function findPostseasonSeries(ps: PostseasonState, seriesId: string): PostseasonSeries {
  const series = ps.series.find((entry) => entry.id === seriesId);
  if (!series) throw new LeagueError('SERIES_NOT_FOUND', '존재하지 않는 포스트시즌 시리즈입니다.');
  return series;
}

/** 순위별 베네핏/패널티 초안을 관리자가 확인·수정해 적용한다 (적용 후 세트 보정 재계산) */
export function applyPostseasonModifiers(
  league: LeagueState,
  ps: PostseasonState,
  seriesId: string,
  input: ApplyPostseasonModifiersInput,
  actorId: string,
  now: string,
): PostseasonState {
  findPostseasonSeries(ps, seriesId);
  if (!ps.modifiers) {
    ps.modifiers = generatePostseasonModifiers(league, { maxSets: ps.maxSets, hasAceMatch: ps.hasAceMatch }, now);
  }
  const modifiers = ps.modifiers;
  if (input.teams !== undefined) {
    if (!Array.isArray(input.teams)) {
      throw new LeagueError('INVALID_INPUT', '베네핏/패널티 팀 목록(teams)은 배열이어야 합니다.');
    }
    for (const raw of input.teams) {
      if (!raw || typeof raw !== 'object') throw new LeagueError('INVALID_INPUT', '베네핏/패널티 항목이 올바르지 않습니다.');
      const patch = raw as Record<string, unknown>;
      const teamId = typeof patch.teamId === 'string' ? patch.teamId : '';
      const target = modifiers.teams.find((entry) => entry.teamId === teamId);
      if (!target) throw new LeagueError('INVALID_INPUT', '베네핏/패널티 대상 조를 찾을 수 없습니다.');
      if (patch.benefitSetNumbers !== undefined) {
        target.benefitSetNumbers = parsePostseasonSetNumberList(patch.benefitSetNumbers, ps.maxSets, '베네핏 세트 번호');
      }
      if (patch.benefitPoints !== undefined) {
        target.benefitPoints = validatePostseasonInteger(patch.benefitPoints, -100000, 100000, '베네핏 점수');
      }
      if (patch.penaltySetNumbers !== undefined) {
        target.penaltySetNumbers = parsePostseasonSetNumberList(patch.penaltySetNumbers, ps.maxSets, '패널티 세트 번호');
      }
      if (patch.penaltyPoints !== undefined) {
        target.penaltyPoints = validatePostseasonInteger(patch.penaltyPoints, -100000, 100000, '패널티 점수');
      }
      if (patch.allGamesPenalty !== undefined) {
        target.allGamesPenalty = validatePostseasonInteger(patch.allGamesPenalty, -100000, 100000, '전 경기 패널티');
      }
      if (patch.bannedCombosMemo !== undefined) {
        target.bannedCombosMemo = sanitizeOneLine(patch.bannedCombosMemo, 60);
      }
      if (patch.note !== undefined) {
        target.note = sanitizeOneLine(patch.note, 120);
      }
    }
  }
  if (input.notes !== undefined) {
    if (!Array.isArray(input.notes)) throw new LeagueError('INVALID_INPUT', '메모(notes)는 문자열 배열이어야 합니다.');
    modifiers.notes = input.notes
      .slice(0, 20)
      .map((entry) => sanitizeOneLine(typeof entry === 'string' ? entry : '', 120))
      .filter((entry) => entry.length > 0);
  }
  modifiers.applied = input.applied === undefined ? true : input.applied === true;
  modifiers.updatedAt = now;
  if (modifiers.applied) {
    modifiers.appliedAt = now;
    modifiers.appliedBy = actorId;
  }
  // 이미 입력된 세트 결과에도 베네핏/패널티를 다시 반영한다
  for (const series of ps.series) {
    for (const set of series.sets) {
      if (set.status === 'completed') recomputeCompletedSet(ps, series, set);
    }
    if (series.status !== 'COMPLETED') {
      recomputeSeriesWins(series);
      const completedNow = updateSeriesOutcome(series, now);
      if (completedNow) advancePostseasonBracket(league, ps, series, actorId, now);
    }
  }
  ps.updatedAt = now;
  return ps;
}

// ---------------------------------------------------------------------------
// 포스트시즌 일정 설정 · 팀 체크인 · 자동 지각
// ---------------------------------------------------------------------------

export interface SetPostseasonScheduleInput {
  scheduledAt?: unknown;
  setNumber?: unknown;
}

export interface PostseasonScheduleOptions {
  /** 클랜장/부클랜장 등 클랜 관리자 */
  canManage?: boolean;
  /** 양 팀 조장 합의 완료 — 조장이 일정을 설정할 때 필요 */
  captainsAgreed?: boolean;
}

/** 세트의 유효 예정 시각 = 세트 예정 시각 ?? 시리즈 기본 예정 시각 */
export function effectivePostseasonScheduledAt(
  series: Pick<PostseasonSeries, 'scheduledAt'>,
  set: Pick<PostseasonSetResult, 'scheduledAt'>,
): string | null {
  return set.scheduledAt ?? series.scheduledAt ?? null;
}

/**
 * 시리즈 또는 개별 세트의 예정 시각(scheduledAt) 설정·수정.
 *  - 클랜 관리자(canManage) 또는 양 팀 조장 합의(captainsAgreed) 시 해당 팀 조장만 허용
 *  - setNumber 생략 시 시리즈 기본 예정 시각, 지정 시 해당 세트 예정 시각
 *  - scheduledAt: ISO 8601 또는 KST 로컬 시각 문자열, null/'' 이면 해제
 */
export function setPostseasonSchedule(
  league: LeagueState,
  ps: PostseasonState,
  seriesId: string,
  input: SetPostseasonScheduleInput,
  actorId: string,
  now: string,
  options: PostseasonScheduleOptions = {},
): PostseasonSeries {
  const series = findPostseasonSeries(ps, seriesId);
  if (series.status === 'COMPLETED') {
    throw new LeagueError('SERIES_COMPLETED', '종료된 시리즈의 예정 시각은 수정할 수 없습니다.');
  }
  const teamA = league.teams.find((entry) => entry.id === series.teamAId);
  const teamB = league.teams.find((entry) => entry.id === series.teamBId);
  const isCaptain = actorId === teamA?.captainId || actorId === teamB?.captainId;
  const allowed = options.canManage === true || (isCaptain && options.captainsAgreed === true);
  if (!allowed) {
    throw new LeagueError(
      'FORBIDDEN',
      '포스트시즌 일정은 클랜 관리자(클랜장/부클랜장)가 설정합니다. (조장은 양 팀 합의 시 설정 가능)',
    );
  }
  const scheduledAt = normalizePostseasonDateTime(input.scheduledAt, '예정 시각');
  const rawSetNumber = input.setNumber;
  if (rawSetNumber !== undefined && rawSetNumber !== null && rawSetNumber !== '') {
    if (
      typeof rawSetNumber !== 'number' ||
      !Number.isInteger(rawSetNumber) ||
      rawSetNumber < 1 ||
      rawSetNumber > series.maxSets
    ) {
      throw new LeagueError('INVALID_SET_NUMBER', `세트 번호는 1~${series.maxSets} 사이의 정수여야 합니다.`);
    }
    const set = series.sets.find((entry) => entry.setNumber === rawSetNumber);
    if (!set) throw new LeagueError('SET_NOT_FOUND', '존재하지 않는 세트입니다.');
    if (set.status === 'completed') {
      throw new LeagueError('INVALID_STATUS', '이미 결과가 입력된 세트의 예정 시각은 수정할 수 없습니다.');
    }
    set.scheduledAt = scheduledAt;
  } else {
    series.scheduledAt = scheduledAt;
  }
  ps.updatedAt = now;
  return series;
}

export interface CheckInPostseasonSetInput {
  teamId?: unknown;
  checkedInAt?: unknown;
}

export interface CheckInPostseasonSetOptions {
  canManage?: boolean;
}

export interface CheckInPostseasonSetResult {
  series: PostseasonSeries;
  set: PostseasonSetResult;
  teamId: string;
  checkedInAt: string;
  /** 예정 시각 대비 이 체크인의 지각 분 (예정 시각 없으면 null) */
  lateMinutes: number | null;
  /** '일정 미설정' | '정상' | '지각 7분 (-100점)' | '지각 18분 (탈주패)' */
  lateLabel: string;
}

/**
 * 팀 체크인 시각 기록 — 팀 소속 조장/멤버(또는 클랜 관리자).
 *  - checkedInAt 생략 시 now, KST 로컬 입력도 허용
 *  - 첫 체크인 시각을 유지한다 (이미 체크인했으면 그대로)
 *  - 양 팀이 모두 체크인하면 actualStartedAt = 더 늦은 체크인 시각
 *  - 예정 시각이 있고 5분 이상 늦었으면 lateMinutes·lateLabel 을 자동 산출해 반환
 */
export function checkInPostseasonSet(
  league: LeagueState,
  ps: PostseasonState,
  seriesId: string,
  setNumber: unknown,
  input: CheckInPostseasonSetInput,
  actorId: string,
  now: string,
  options: CheckInPostseasonSetOptions = {},
): CheckInPostseasonSetResult {
  const series = findPostseasonSeries(ps, seriesId);
  if (series.status === 'COMPLETED') {
    throw new LeagueError('SERIES_COMPLETED', '종료된 시리즈는 체크인할 수 없습니다.');
  }
  if (typeof setNumber !== 'number' || !Number.isInteger(setNumber) || setNumber < 1 || setNumber > series.maxSets) {
    throw new LeagueError('SET_NOT_FOUND', `세트 번호는 1~${series.maxSets} 사이의 정수여야 합니다.`);
  }
  const set = series.sets.find((entry) => entry.setNumber === setNumber);
  if (!set) throw new LeagueError('SET_NOT_FOUND', '존재하지 않는 세트입니다.');
  if (set.status === 'completed') {
    throw new LeagueError('INVALID_STATUS', '이미 결과가 입력된 세트는 체크인할 수 없습니다.');
  }
  const teamId = typeof input.teamId === 'string' ? input.teamId : '';
  if (teamId !== series.teamAId && teamId !== series.teamBId) {
    throw new LeagueError('INVALID_INPUT', '이 시리즈에 출전하는 두 조 중 하나만 체크인할 수 있습니다.');
  }
  const team = league.teams.find((entry) => entry.id === teamId);
  if (!team) throw new LeagueError('TEAM_NOT_FOUND', '존재하지 않는 팀입니다.');
  const isTeamMember = team.captainId === actorId || team.members.some((member) => member.userId === actorId);
  if (!isTeamMember && options.canManage !== true) {
    throw new LeagueError('FORBIDDEN', `'${team.name}' 조 소속 선수(조장·멤버) 또는 클랜 관리자만 체크인할 수 있습니다.`);
  }
  const rawTime =
    input.checkedInAt === undefined || input.checkedInAt === null || input.checkedInAt === ''
      ? now
      : input.checkedInAt;
  const checkedInAt = normalizePostseasonDateTime(rawTime, '체크인 시각');
  if (checkedInAt === null) throw new LeagueError('INVALID_INPUT', '체크인 시각이 올바르지 않습니다.');
  const isTeamA = teamId === series.teamAId;
  if (isTeamA) {
    if (!set.teamACheckInAt) set.teamACheckInAt = checkedInAt;
  } else if (!set.teamBCheckInAt) {
    set.teamBCheckInAt = checkedInAt;
  }
  const a = set.teamACheckInAt ?? null;
  const b = set.teamBCheckInAt ?? null;
  if (a && b) {
    set.actualStartedAt = Date.parse(a) >= Date.parse(b) ? a : b;
  }
  ps.updatedAt = now;
  const recordedAt = (isTeamA ? set.teamACheckInAt : set.teamBCheckInAt) ?? checkedInAt;
  const scheduledAt = effectivePostseasonScheduledAt(series, set);
  const lateMinutes = calculateLateMinutes(scheduledAt, recordedAt);
  return {
    series,
    set,
    teamId,
    checkedInAt: recordedAt,
    lateMinutes,
    lateLabel: scheduledAt ? formatPostseasonLateLabel(lateMinutes) : '일정 미설정',
  };
}

// ---------------------------------------------------------------------------
// 베네핏/패널티 세트 추첨 — 사다리타기 / 핀볼 (시드 기반 재현 가능)
// ---------------------------------------------------------------------------

function drawSeedHash(seed: string): number {
  let hash = 2166136261 >>> 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function normalizeDrawSeed(value: unknown, allowGenerate: boolean): string | null {
  if (value === undefined || value === null) {
    if (!allowGenerate) return null;
    return generateDrawSeed();
  }
  if (typeof value !== 'string') {
    throw new LeagueError('INVALID_INPUT', '추첨 시드(seed)는 문자열이어야 합니다.');
  }
  const trimmed = value.trim().toLowerCase();
  if (trimmed.length === 0) {
    if (allowGenerate) return generateDrawSeed();
    return null;
  }
  if (trimmed.length > 64 || !/^[a-z0-9_-]+$/.test(trimmed)) {
    throw new LeagueError('INVALID_INPUT', '추첨 시드(seed)는 1~64자의 영문·숫자·-·_ 만 사용할 수 있습니다.');
  }
  return trimmed;
}

/** 무작위 16자리 hex 시드 생성 (서버·데모 기본값) */
export function generateDrawSeed(): string {
  const a = Math.floor(Math.random() * 0xffffffff) >>> 0;
  const b = Math.floor(Math.random() * 0xffffffff) >>> 0;
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}

interface DrawTarget {
  teamId: string;
  teamName: string;
  rank: number;
  kind: 'benefit' | 'penalty';
  count: number;
}

function drawTargetsFor(series: PostseasonSeries, modifiers: PostseasonModifiers): DrawTarget[] {
  const slots = series.regularSets;
  const sorted = [...modifiers.teams].sort((a, b) => a.rank - b.rank || a.teamId.localeCompare(b.teamId));
  const targets: DrawTarget[] = [];
  for (const team of sorted) {
    if (team.rank === 1 && team.benefitPoints !== 0) {
      targets.push({ teamId: team.teamId, teamName: team.teamName, rank: team.rank, kind: 'benefit', count: Math.min(slots, 2) });
    } else if (team.rank === 3 && team.penaltyPoints !== 0) {
      const count = Math.min(slots, 3 + Math.max(0, modifiers.extraPenaltyGamesForGap ?? 0));
      targets.push({ teamId: team.teamId, teamName: team.teamName, rank: team.rank, kind: 'penalty', count });
    }
  }
  return targets;
}

function ladderRowsFor(slots: number): number {
  return Math.max(5, Math.min(8, slots + 1));
}

function pinballRowsFor(slots: number): number {
  return Math.max(5, Math.min(8, slots + 2));
}

function generateLadderBoard(slots: number, rows: number, rng: Rng): PostseasonDrawRung[] {
  const rungs: PostseasonDrawRung[] = [];
  for (let row = 0; row < rows; row += 1) {
    let col = 0;
    while (col < slots - 1) {
      const roll = rng();
      if (roll < 0.34) {
        rungs.push({ row, col });
        col += 2; // 한 행에 인접한 가로줄은 놓지 않는다
      } else {
        col += 1;
      }
    }
  }
  return rungs;
}

function ladderEndCol(rungs: PostseasonDrawRung[], rows: number, slots: number, startCol: number): number {
  let col = startCol;
  for (let row = 0; row < rows; row += 1) {
    if (rungs.some((r) => r.row === row && r.col === col)) {
      col += 1;
    } else if (rungs.some((r) => r.row === row && r.col === col - 1)) {
      col -= 1;
    }
  }
  return Math.max(0, Math.min(slots - 1, col));
}

function shuffledSlots(slots: number, rng: Rng): number[] {
  const order = Array.from({ length: slots }, (_, index) => index);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const raw = rng();
    const safe = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999999) : 0;
    const j = Math.floor(safe * (i + 1));
    const tmp = order[i]!;
    order[i] = order[j]!;
    order[j] = tmp;
  }
  return order;
}

function pinballPathToEnd(
  slots: number,
  rows: number,
  rng: Rng,
  endCol: number,
): { startCol: number; points: { x: number; y: number }[] } {
  const xOf = (c: number): number => (c + 0.5) / slots;
  // 도착 열에서 거슬러 올라가며 각 행의 바운스 경로를 만든다 (경계에서는 안쪽으로만 튕김)
  const cols: number[] = [endCol];
  let col = endCol;
  for (let row = rows - 1; row >= 0; row -= 1) {
    let prev: number;
    if (col <= 0) prev = Math.min(slots - 1, 1);
    else if (col >= slots - 1) prev = Math.max(0, slots - 2);
    else prev = rng() < 0.5 ? col - 1 : col + 1;
    cols.unshift(prev);
    col = prev;
  }
  const points: { x: number; y: number }[] = [{ x: xOf(cols[0]!), y: 0 }];
  for (let row = 0; row < rows; row += 1) {
    points.push({ x: xOf(cols[row]!), y: (row + 1) / (rows + 1) });
  }
  points.push({ x: xOf(cols[rows]!), y: 1 });
  return { startCol: cols[0]!, points };
}

/**
 * 베네핏/패널티 세트 추첨 결과를 결정적으로 생성한다 (순수 — 상태 변경 없음).
 *  - 1등조: 랜덤 2게임 +100점, 3등조: 랜덤 3게임 -100점 (2등조와 100점 차당 +1게임)
 *  - 사다리타기(ladder): slots 개 세로줄 + 시드 기반 가로줄. 출발 슬롯 → 도착 슬롯 = 세트 번호
 *  - 핀볼(pinball): 상단 낙하 → 핀 바운스 경로 → 하단 세트 슬롯
 *  - 같은 시드·같은 방식이면 항상 같은 결과 (재생 검증용 데이터 포함)
 */
export function generateBenefitDraw(
  series: PostseasonSeries,
  modifiers: PostseasonModifiers,
  method: PostseasonDrawMethod,
  seed?: string,
): PostseasonBenefitDraw {
  if (method !== 'ladder' && method !== 'pinball') {
    throw new LeagueError('INVALID_INPUT', "추첨 방식(method)은 'ladder' 또는 'pinball' 이어야 합니다.");
  }
  const finalSeed = normalizeDrawSeed(seed, true)!;
  const rng = createSeededRng(drawSeedHash(finalSeed));
  const slots = Math.max(1, series.regularSets);
  const slotLabels = Array.from({ length: slots }, (_, index) => index + 1);
  const targets = drawTargetsFor(series, modifiers);
  const teams: PostseasonDrawTeamResult[] = targets.map((target) => ({
    teamId: target.teamId,
    teamName: target.teamName,
    rank: target.rank,
    benefitSetNumbers: [],
    penaltySetNumbers: [],
  }));

  if (method === 'ladder') {
    const rows = ladderRowsFor(slots);
    const rungs = generateLadderBoard(slots, rows, rng);
    const paths: PostseasonDrawPath[] = [];
    targets.forEach((target) => {
      const order = shuffledSlots(slots, rng);
      const taken: number[] = [];
      for (const startCol of order) {
        if (taken.length >= target.count) break;
        const endCol = ladderEndCol(rungs, rows, slots, startCol);
        if (taken.includes(endCol)) continue;
        taken.push(endCol);
        paths.push({
          teamId: target.teamId,
          teamName: target.teamName,
          kind: target.kind,
          startCol,
          endCol,
          setNumber: endCol + 1,
          points: [],
        });
      }
      const result = teams.find((entry) => entry.teamId === target.teamId)!;
      const setNumbers = taken.map((col) => col + 1).sort((a, b) => a - b);
      if (target.kind === 'benefit') result.benefitSetNumbers = setNumbers;
      else result.penaltySetNumbers = setNumbers;
    });
    return {
      method,
      seed: finalSeed,
      seriesId: series.id,
      slots,
      teams,
      ladderData: { method: 'ladder', slots, rows, rungs, paths, slotLabels },
      pinballData: null,
      drawnAt: null,
      drawnBy: null,
    };
  }

  const rows = pinballRowsFor(slots);
  const pegs: { x: number; y: number }[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < slots; col += 1) {
      pegs.push({ x: (col + 0.5) / slots, y: (row + 1) / (rows + 1) });
    }
  }
  const paths: PostseasonDrawPath[] = [];
  targets.forEach((target) => {
    // 도착 세트(열)를 먼저 셔플로 중복 없이 뽑고, 각 도착 열로 떨어지는 핀볼 경로를 시드 RNG 로 만든다
    const order = shuffledSlots(slots, rng);
    const picks = order.slice(0, target.count);
    for (const endCol of picks) {
      const bounce = pinballPathToEnd(slots, rows, rng, endCol);
      paths.push({
        teamId: target.teamId,
        teamName: target.teamName,
        kind: target.kind,
        startCol: bounce.startCol,
        endCol,
        setNumber: endCol + 1,
        points: bounce.points,
      });
    }
    const result = teams.find((entry) => entry.teamId === target.teamId)!;
    const setNumbers = picks.map((col) => col + 1).sort((a, b) => a - b);
    if (target.kind === 'benefit') result.benefitSetNumbers = setNumbers;
    else result.penaltySetNumbers = setNumbers;
  });
  return {
    method,
    seed: finalSeed,
    seriesId: series.id,
    slots,
    teams,
    ladderData: null,
    pinballData: { method: 'pinball', slots, rows, pegs, paths, slotLabels },
    drawnAt: null,
    drawnBy: null,
  };
}

export interface DrawPostseasonBenefitInput {
  method?: unknown;
  seed?: unknown;
}

/**
 * 베네핏/패널티 세트 추첨 실행 (클랜 관리자) — 시드 기반 결과를 저장하고
 * 추첨된 세트 번호를 modifiers.teams 에 반영한다. 이미 적용된 상태면 세트 결과를 소급 재계산한다.
 * 이후 applyPostseasonModifiers(..., { applied: true }) 로 확정 적용한다.
 */
export function drawPostseasonBenefit(
  league: LeagueState,
  ps: PostseasonState,
  seriesId: string,
  input: DrawPostseasonBenefitInput,
  actorId: string,
  now: string,
): PostseasonModifiers {
  const series = findPostseasonSeries(ps, seriesId);
  if (!ps.modifiers) {
    ps.modifiers = generatePostseasonModifiers(league, { maxSets: ps.maxSets, hasAceMatch: ps.hasAceMatch }, now);
  }
  const modifiers = ps.modifiers;
  const method = input.method;
  if (method !== 'ladder' && method !== 'pinball') {
    throw new LeagueError('INVALID_INPUT', "추첨 방식(method)은 'ladder' 또는 'pinball' 이어야 합니다.");
  }
  const seed = normalizeDrawSeed(input.seed, false) ?? undefined;
  const draw = generateBenefitDraw(series, modifiers, method, seed);
  draw.drawnAt = now;
  draw.drawnBy = actorId;
  for (const entry of draw.teams) {
    const target = modifiers.teams.find((team) => team.teamId === entry.teamId);
    if (!target) continue;
    target.benefitSetNumbers = [...entry.benefitSetNumbers];
    target.penaltySetNumbers = [...entry.penaltySetNumbers];
  }
  modifiers.draw = draw;
  modifiers.updatedAt = now;
  series.drawMethod = draw.method;
  series.drawSeed = draw.seed;
  series.drawResult = draw;
  if (modifiers.applied) {
    for (const s of ps.series) {
      for (const set of s.sets) {
        if (set.status === 'completed') recomputeCompletedSet(ps, s, set);
      }
      if (s.status !== 'COMPLETED') {
        recomputeSeriesWins(s);
        const completedNow = updateSeriesOutcome(s, now);
        if (completedNow) advancePostseasonBracket(league, ps, s, actorId, now);
      }
    }
  }
  ps.updatedAt = now;
  return modifiers;
}

export interface SubmitPostseasonLineupInput {
  teamId?: unknown;
  sets?: unknown;
  acePlayerIds?: unknown;
}
export interface SubmitPostseasonLineupOptions {
  /** 클랜장/부클랜장은 조장 대리로 엔트리를 제출할 수 있다 */
  canManage?: boolean;
}

/**
 * 조장 엔트리(라인업) 제출 — 세트별 2인 페어 + 에결 멤버.
 *  - 본인 팀 조장 또는 (canManage) 클랜 관리자만 제출(FORBIDDEN)
 *  - 같은 조 소속 선수만, 같은 세트 2명은 서로 달라야 한다
 *  - 시리즈 내 동일 멤버 중복 출전: allowDuplicateSetPlayers=false 면 차단, true 면 경고만
 *  - 최소 출전 판수(minGamesForPostseason) 미달 선수: allowIneligiblePlayers=false 면 차단
 */
export function submitPostseasonLineup(
  league: LeagueState,
  ps: PostseasonState,
  seriesId: string,
  actorId: string,
  input: SubmitPostseasonLineupInput,
  now: string,
  options: SubmitPostseasonLineupOptions = {},
): PostseasonSeries {
  const series = findPostseasonSeries(ps, seriesId);
  if (series.status === 'COMPLETED') {
    throw new LeagueError('SERIES_COMPLETED', '종료된 시리즈의 엔트리는 수정할 수 없습니다.');
  }
  const teamId = typeof input.teamId === 'string' ? input.teamId : '';
  if (teamId !== series.teamAId && teamId !== series.teamBId) {
    throw new LeagueError('INVALID_INPUT', '이 시리즈에 출전하는 조의 엔트리만 제출할 수 있습니다.');
  }
  const team = league.teams.find((entry) => entry.id === teamId);
  if (!team) throw new LeagueError('TEAM_NOT_FOUND', '존재하지 않는 팀입니다.');
  const isCaptain = team.captainId === actorId;
  if (!isCaptain && options.canManage !== true) {
    throw new LeagueError('FORBIDDEN', `'${team.name}' 조장만 엔트리를 제출할 수 있습니다. (본인 팀 엔트리만 제출 가능)`);
  }
  const memberById = new Map(team.members.map((member) => [member.userId, member]));
  if (!Array.isArray(input.sets)) {
    throw new LeagueError('INVALID_INPUT', '세트별 엔트리(sets) 배열이 필요합니다.');
  }
  const parsedSets: PostseasonLineupSet[] = [];
  const seenSetNumbers = new Set<number>();
  const playerSetNumbers = new Map<string, number[]>();
  for (const raw of input.sets) {
    if (!raw || typeof raw !== 'object') throw new LeagueError('INVALID_INPUT', '세트 엔트리 항목이 올바르지 않습니다.');
    const entry = raw as { setNumber?: unknown; playerIds?: unknown };
    if (
      typeof entry.setNumber !== 'number' ||
      !Number.isInteger(entry.setNumber) ||
      entry.setNumber < 1 ||
      entry.setNumber > series.maxSets
    ) {
      throw new LeagueError('INVALID_SET_NUMBER', `세트 번호는 1~${series.maxSets} 사이여야 합니다.`);
    }
    if (series.hasAceMatch && entry.setNumber === series.maxSets) {
      throw new LeagueError('INVALID_SET_NUMBER', '에결 세트는 에결 멤버(acePlayerIds)로 지정합니다.');
    }
    if (seenSetNumbers.has(entry.setNumber)) {
      throw new LeagueError('INVALID_INPUT', `${entry.setNumber}세트 엔트리가 중복되었습니다.`);
    }
    seenSetNumbers.add(entry.setNumber);
    if (!Array.isArray(entry.playerIds) || entry.playerIds.length !== 2) {
      throw new LeagueError('INVALID_INPUT', '각 세트는 같은 조 2인 페어(playerIds 2명)로 지정해야 합니다.');
    }
    const [first, second] = entry.playerIds as [unknown, unknown];
    if (typeof first !== 'string' || typeof second !== 'string') {
      throw new LeagueError('INVALID_INPUT', '선수 id 는 문자열이어야 합니다.');
    }
    if (first === second) {
      throw new LeagueError('INVALID_INPUT', '같은 세트에 같은 선수를 두 번 넣을 수 없습니다.');
    }
    for (const userId of [first, second]) {
      if (!memberById.has(userId)) {
        throw new LeagueError('NOT_PARTICIPANT', `'${team.name}' 소속 선수만 엔트리에 넣을 수 있습니다.`);
      }
      const list = playerSetNumbers.get(userId) ?? [];
      list.push(entry.setNumber);
      playerSetNumbers.set(userId, list);
    }
    parsedSets.push({
      setNumber: entry.setNumber,
      playerIds: [first, second],
      playerNames: [memberById.get(first)!.nickname, memberById.get(second)!.nickname],
    });
  }
  parsedSets.sort((a, b) => a.setNumber - b.setNumber);

  // 에결 멤버
  let acePlayerIds: string[] = [];
  if (input.acePlayerIds !== undefined && input.acePlayerIds !== null) {
    if (!Array.isArray(input.acePlayerIds)) {
      throw new LeagueError('INVALID_INPUT', '에결 멤버(acePlayerIds)는 배열이어야 합니다.');
    }
    if (input.acePlayerIds.length > 0 && !series.hasAceMatch) {
      throw new LeagueError('ACE_NOT_ALLOWED', '이 포맷은 에결이 없어 에결 멤버를 지정할 수 없습니다.');
    }
    if (input.acePlayerIds.length > 2) {
      throw new LeagueError('INVALID_INPUT', '에결 멤버는 최대 2명까지 지정할 수 있습니다.');
    }
    for (const raw of input.acePlayerIds) {
      if (typeof raw !== 'string' || !memberById.has(raw)) {
        throw new LeagueError('NOT_PARTICIPANT', `'${team.name}' 소속 선수만 에결 멤버로 지정할 수 있습니다.`);
      }
      if (acePlayerIds.includes(raw)) {
        throw new LeagueError('INVALID_INPUT', '같은 선수를 에결 멤버로 두 번 지정할 수 없습니다.');
      }
      acePlayerIds.push(raw);
    }
  }

  // 시리즈 내 동일 멤버 중복 출전 검사
  const duplicated: { userId: string; nickname: string; setNumbers: number[] }[] = [];
  for (const [userId, setNumbers] of playerSetNumbers.entries()) {
    if (setNumbers.length > 1) {
      duplicated.push({ userId, nickname: memberById.get(userId)!.nickname, setNumbers });
    }
  }
  if (duplicated.length > 0 && !ps.allowDuplicateSetPlayers) {
    const desc = duplicated.map((entry) => `${entry.nickname}(${entry.setNumbers.join(', ')}세트)`).join(', ');
    throw new LeagueError('DUPLICATE_SET_PLAYER', `시리즈 내 동일 멤버 중복 출전은 허용되지 않습니다: ${desc}`);
  }

  // 최소 출전 판수 자격 검사
  if (!ps.allowIneligiblePlayers) {
    const selected = new Set<string>();
    for (const set of parsedSets) for (const id of set.playerIds) selected.add(id);
    for (const id of acePlayerIds) selected.add(id);
    const ineligible: string[] = [];
    for (const userId of selected) {
      const gamesPlayed = countPlayerGamesPlayed(league, userId);
      if (gamesPlayed < ps.minGamesForPostseason) {
        ineligible.push(`${memberById.get(userId)!.nickname}(${gamesPlayed}/${ps.minGamesForPostseason}판)`);
      }
    }
    if (ineligible.length > 0) {
      throw new LeagueError(
        'INELIGIBLE_PLAYER',
        `최소 출전 ${ps.minGamesForPostseason}판을 채우지 못한 선수는 엔트리에 넣을 수 없습니다: ${ineligible.join(', ')} (관리자 예외 허용 시 가능)`,
      );
    }
  }

  const existing = series.lineups.find((entry) => entry.teamId === teamId);
  const lineup: PostseasonLineup = {
    teamId,
    sets: parsedSets,
    acePlayerIds,
    acePlayerNames: acePlayerIds.map((id) => memberById.get(id)!.nickname),
    submittedBy: actorId,
    submittedByName: memberById.get(actorId)?.nickname ?? nicknameOf(league, actorId),
    proxy: !isCaptain,
    submittedAt: existing?.submittedAt ?? now,
    updatedAt: now,
  };
  series.lineups = [...series.lineups.filter((entry) => entry.teamId !== teamId), lineup];
  const bothLineupsSubmitted =
    series.lineups.some((entry) => entry.teamId === series.teamAId) &&
    series.lineups.some((entry) => entry.teamId === series.teamBId);
  // 블라인드 엔트리: 양 팀이 모두 제출하는 순간 동시 공개 시각을 기록한다
  if (bothLineupsSubmitted && !series.revealedAt) {
    series.revealedAt = now;
  }
  if (series.status === 'SCHEDULED') {
    if (bothLineupsSubmitted) {
      series.status = 'IN_PROGRESS';
      series.startedAt = series.startedAt ?? now;
    }
  }
  ps.updatedAt = now;
  return series;
}

export interface RecordPostseasonSetInput {
  scoreA?: unknown;
  scoreB?: unknown;
  adjustmentA?: unknown;
  adjustmentB?: unknown;
  lateMinutes?: unknown;
  lateTeamId?: unknown;
  /** 실제 세트 시작 시각(ISO 또는 KST 로컬 입력) — 생략 시 체크인 시각으로 산출 */
  actualStartedAt?: unknown;
  note?: unknown;
}

/**
 * 세트 결과 입력 — 점수 + 베네핏/패널티 보정(±100) + 지각 판정(5분 -100점, 15분 탈주패).
 * 보정 점수 합산으로 세트 승자를 정하고, winsRequired 선승 시 시리즈를 자동 종료한다.
 */
export function recordPostseasonSetResult(
  league: LeagueState,
  ps: PostseasonState,
  seriesId: string,
  setNumber: unknown,
  input: RecordPostseasonSetInput,
  actorId: string,
  now: string,
): PostseasonSeries {
  const series = findPostseasonSeries(ps, seriesId);
  if (series.status === 'COMPLETED') {
    throw new LeagueError('SERIES_COMPLETED', '종료된 시리즈의 세트 결과는 수정할 수 없습니다.');
  }
  if (typeof setNumber !== 'number' || !Number.isInteger(setNumber) || setNumber < 1 || setNumber > series.maxSets) {
    throw new LeagueError('SET_NOT_FOUND', `세트 번호는 1~${series.maxSets} 사이의 정수여야 합니다.`);
  }
  const set = series.sets.find((entry) => entry.setNumber === setNumber);
  if (!set) throw new LeagueError('SET_NOT_FOUND', '존재하지 않는 세트입니다.');
  const parseScore = (value: unknown, label: string): number => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > LEAGUE_MATCH_MAX_SCORE) {
      throw new LeagueError('INVALID_INPUT', `${label} 점수는 0 이상의 정수(최대 ${LEAGUE_MATCH_MAX_SCORE})여야 합니다.`);
    }
    return value;
  };
  const parseAdjustment = (value: unknown): number => {
    if (value === undefined || value === null || value === '') return 0;
    return validatePostseasonInteger(value, -LEAGUE_MATCH_MAX_SCORE, LEAGUE_MATCH_MAX_SCORE, '베네핏/패널티 보정');
  };
  const scoreA = parseScore(input.scoreA, '팀 A');
  const scoreB = parseScore(input.scoreB, '팀 B');
  const adjustmentA = parseAdjustment(input.adjustmentA);
  const adjustmentB = parseAdjustment(input.adjustmentB);

  if (set.isAceMatch) {
    const regular = series.sets.filter((entry) => !entry.isAceMatch);
    const regularDone = regular.every((entry) => entry.status === 'completed');
    recomputeSeriesWins(series);
    if (!regularDone || series.winsA !== series.winsB || series.winsA >= series.winsRequired || series.winsB >= series.winsRequired) {
      throw new LeagueError('INVALID_STATUS', '에결은 정규 세트가 모두 끝나고 동점일 때만 진행할 수 있습니다.');
    }
  }

  if (input.actualStartedAt !== undefined && input.actualStartedAt !== null && input.actualStartedAt !== '') {
    set.actualStartedAt = normalizePostseasonDateTime(input.actualStartedAt, '실제 시작 시각');
  } else if (set.teamACheckInAt && set.teamBCheckInAt && !set.actualStartedAt) {
    set.actualStartedAt = Date.parse(set.teamACheckInAt) >= Date.parse(set.teamBCheckInAt) ? set.teamACheckInAt : set.teamBCheckInAt;
  }

  let lateMinutes: number | null = null;
  let lateTeamId: string | null = null;
  let lateAdjustment = 0;
  let lateForfeit = false;
  let autoLateSource: PostseasonAutoLateSource | null = null;
  const manualLateProvided = input.lateMinutes !== undefined && input.lateMinutes !== null && input.lateMinutes !== '';
  if (manualLateProvided) {
    // 수동 입력 우선 (0 이면 지각 없음으로 고정, autoLateSource = 'manual')
    lateMinutes = validatePostseasonInteger(input.lateMinutes, 0, 300, '지각 시간(분)');
    autoLateSource = 'manual';
    if (lateMinutes > 0) {
      if (input.lateTeamId !== series.teamAId && input.lateTeamId !== series.teamBId) {
        throw new LeagueError('INVALID_INPUT', '지각한 팀(lateTeamId)을 이 시리즈의 두 조 중에서 지정해야 합니다.');
      }
      lateTeamId = input.lateTeamId;
      if (lateMinutes >= POSTSEASON_LATE_FORFEIT_MINUTES) {
        lateForfeit = true;
      } else if (lateMinutes >= POSTSEASON_LATE_PENALTY_MINUTES) {
        lateAdjustment = POSTSEASON_LATE_PENALTY_POINTS;
      }
    }
  } else {
    // 수동 값이 없으면 예정 시각 + 체크인/실제 시작 시각으로 자동 산출
    const scheduledAt = effectivePostseasonScheduledAt(series, set);
    const arrivalA = set.teamACheckInAt ?? set.actualStartedAt ?? null;
    const arrivalB = set.teamBCheckInAt ?? set.actualStartedAt ?? null;
    const lateA = calculateLateMinutes(scheduledAt, arrivalA);
    const lateB = calculateLateMinutes(scheduledAt, arrivalB);
    const candidates: { teamId: string; minutes: number }[] = [];
    if (lateA !== null) candidates.push({ teamId: series.teamAId, minutes: lateA });
    if (lateB !== null) candidates.push({ teamId: series.teamBId, minutes: lateB });
    if (candidates.length > 0) {
      autoLateSource = 'checkin';
      // 두 팀 모두 늦으면 더 늦은 팀 기준 (같으면 팀 A) — 양 팀 지각 내역은 view 의 lateTeamA/lateTeamB 로 확인
      let worst = candidates[0]!;
      for (const candidate of candidates.slice(1)) {
        if (candidate.minutes > worst.minutes) worst = candidate;
      }
      lateMinutes = worst.minutes;
      if (lateMinutes >= POSTSEASON_LATE_FORFEIT_MINUTES) {
        lateTeamId = worst.teamId;
        lateForfeit = true;
      } else if (lateMinutes >= POSTSEASON_LATE_PENALTY_MINUTES) {
        lateTeamId = worst.teamId;
        lateAdjustment = POSTSEASON_LATE_PENALTY_POINTS;
      } else {
        lateTeamId = null;
      }
    }
  }

  set.status = 'completed';
  set.scoreA = scoreA;
  set.scoreB = scoreB;
  set.adjustmentA = adjustmentA;
  set.adjustmentB = adjustmentB;
  set.lateMinutes = lateMinutes;
  set.lateTeamId = lateTeamId;
  set.lateAdjustment = lateAdjustment;
  set.lateForfeit = lateForfeit;
  set.autoLateSource = autoLateSource;
  set.recordedBy = actorId;
  set.recordedAt = now;
  set.note = sanitizeOneLine(typeof input.note === 'string' ? input.note : '', 120);
  recomputeCompletedSet(ps, series, set);

  if (series.status === 'SCHEDULED') {
    series.status = 'IN_PROGRESS';
    series.startedAt = series.startedAt ?? now;
  }
  const completedNow = updateSeriesOutcome(series, now);
  if (completedNow) advancePostseasonBracket(league, ps, series, actorId, now);
  ps.updatedAt = now;
  return series;
}

// ---------------------------------------------------------------------------
// 7단계 — 포스트시즌 뷰 모델 (GET /leagues/:leagueId/postseason 응답)
// ---------------------------------------------------------------------------

export interface PostseasonEligibilityRow {
  userId: string;
  nickname: string;
  teamId: string | null;
  teamName: string | null;
  gamesPlayed: number;
  minGames: number;
  eligible: boolean;
  /** 관리자 예외 허용으로 자격 미달이지만 출전 가능 처리된 경우 */
  exempt: boolean;
  label: string;
}

export interface PostseasonLineupSetView {
  setNumber: number;
  playerIds: string[];
  playerNames: string[];
  ineligibleNames: string[];
  eligible: boolean;
}

export interface PostseasonLineupView {
  teamId: string;
  teamName: string;
  submitted: boolean;
  submittedBy: string | null;
  submittedByName: string | null;
  proxy: boolean;
  submittedAt: string | null;
  updatedAt: string | null;
  sets: PostseasonLineupSetView[];
  acePlayerIds: string[];
  acePlayerNames: string[];
  duplicatePlayers: { userId: string; nickname: string; setNumbers: number[] }[];
  warnings: string[];
  /** 조회자가 이 조의 조장이거나 클랜 관리자면 true (시리즈 종료 전까지) */
  canSubmit: boolean;
  /** 블라인드 엔트리: 상대 팀 제출 전이라 조회자에게 선수 명단이 마스킹된 경우 true */
  hidden: boolean;
  /** 양 팀 제출 완료(또는 강제 공개)로 엔트리가 공개된 상태인지 */
  isRevealed: boolean;
}

export interface PostseasonSetView {
  setNumber: number;
  isAceMatch: boolean;
  label: string;
  status: 'scheduled' | 'completed';
  scoreA: number | null;
  scoreB: number | null;
  adjustmentA: number;
  adjustmentB: number;
  modifierAdjustmentA: number;
  modifierAdjustmentB: number;
  lateMinutes: number | null;
  lateTeamId: string | null;
  lateTeamName: string | null;
  lateAdjustment: number;
  lateForfeit: boolean;
  /** 이 세트의 유효 예정 시각(세트 예정 ?? 시리즈 기본 예정) */
  scheduledAt: string | null;
  /** 세트에 직접 지정된 예정 시각(시리즈 기본값과 구분) */
  ownScheduledAt: string | null;
  teamACheckInAt: string | null;
  teamBCheckInAt: string | null;
  actualStartedAt: string | null;
  autoLateSource: PostseasonAutoLateSource | null;
  /** 팀 A/B 별 지각 내역(체크인 기준·수동 기록 반영) */
  lateTeamA: PostseasonTeamLateView;
  lateTeamB: PostseasonTeamLateView;
  /** 자동 지각 미리보기 (`정상` / `지각 7분 (-100점)` / `지각 18분 (탈주패)` 등) */
  latePreview: PostseasonLatePreview;
  effectiveScoreA: number | null;
  effectiveScoreB: number | null;
  winnerTeamId: string | null;
  winnerTeamName: string | null;
  teamAPlayers: { userId: string; nickname: string }[];
  teamBPlayers: { userId: string; nickname: string }[];
  recordedBy: string | null;
  recordedAt: string | null;
  note: string;
}

export interface PostseasonSeriesView {
  id: string;
  leagueId: string;
  round: number;
  totalRounds: number;
  stage: PostseasonRoundStage;
  stageLabel: string;
  title: string;
  teamAId: string;
  teamBId: string;
  teamAName: string;
  teamBName: string;
  teamARank: number;
  teamBRank: number;
  formatLabel: string;
  maxSets: number;
  winsRequired: number;
  hasAceMatch: boolean;
  regularSets: number;
  voiceChatRequired: boolean;
  status: PostseasonSeriesStatus;
  winsA: number;
  winsB: number;
  winnerTeamId: string | null;
  winnerTeamName: string | null;
  acePending: boolean;
  aceWinnerName: string | null;
  /** 예: '1조 3 : 2 2조 (7판 4선 + 에결 O)' */
  scoreLabel: string;
  sets: PostseasonSetView[];
  lineups: PostseasonLineupView[];
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  /** 시리즈 기본 예정 시각(ISO) — 미설정이면 null */
  scheduledAt: string | null;
  /** 양 팀 엔트리 동시 공개 시각(ISO) */
  revealedAt: string | null;
  /** 양 팀 제출 완료(또는 강제 공개)로 엔트리가 공개된 상태인지 */
  isRevealed: boolean;
  /** 마지막 베네핏/패널티 세트 추첨 방식·시드 (없으면 null) */
  drawMethod: PostseasonDrawMethod | null;
  drawSeed: string | null;
}

export interface PostseasonView {
  leagueId: string;
  started: boolean;
  status: PostseasonStatus | 'NOT_STARTED';
  /** 참가 인원 기준 자동 포맷 */
  format: PostseasonFormat;
  formatLabel: string;
  maxSets: number;
  winsRequired: number;
  hasAceMatch: boolean;
  regularSets: number;
  minGamesForPostseason: number;
  allowIneligiblePlayers: boolean;
  allowDuplicateSetPlayers: boolean;
  voiceChatRequired: boolean;
  voiceChatNotice: string;
  series: PostseasonSeriesView[];
  modifiers: PostseasonModifiers | null;
  eligibility: PostseasonEligibilityRow[];
  championTeamId: string | null;
  championTeamName: string | null;
  myCaptainTeamIds: string[];
  canManage: boolean;
  canStart: boolean;
  startedAt: string | null;
  updatedAt: string | null;
}

export interface PostseasonViewOptions {
  viewerId?: string | null;
  viewerRole?: ClanRole | null;
  /** 현재 시각(ISO) — 예정 시각이 지난 미체크인 팀의 잠정 지각 미리보기 계산에 사용 */
  now?: string;
}

function buildEligibility(league: LeagueState, minGames: number, allowIneligible: boolean): PostseasonEligibilityRow[] {
  const rows: PostseasonEligibilityRow[] = [];
  const seen = new Set<string>();
  const teams = [...league.teams].sort((a, b) => a.slot - b.slot);
  for (const team of teams) {
    for (const member of team.members) {
      if (seen.has(member.userId)) continue;
      seen.add(member.userId);
      const gamesPlayed = countPlayerGamesPlayed(league, member.userId);
      const met = gamesPlayed >= minGames;
      const exempt = !met && allowIneligible;
      rows.push({
        userId: member.userId,
        nickname: member.nickname,
        teamId: team.id,
        teamName: team.name,
        gamesPlayed,
        minGames,
        eligible: met,
        exempt,
        label: met
          ? `자격 충족 (${gamesPlayed}판)`
          : exempt
            ? `관리자 예외 허용 (${gamesPlayed}/${minGames}판)`
            : `자격 미달 (${gamesPlayed}/${minGames}판)`,
      });
    }
  }
  return rows;
}

function emptyLineupView(
  teamId: string,
  teamName: string,
  canSubmit: boolean,
  regularSets: number,
  isRevealed: boolean,
): PostseasonLineupView {
  return {
    teamId,
    teamName,
    submitted: false,
    submittedBy: null,
    submittedByName: null,
    proxy: false,
    submittedAt: null,
    updatedAt: null,
    sets: [],
    acePlayerIds: [],
    acePlayerNames: [],
    duplicatePlayers: [],
    warnings: [`${regularSets}개 세트 엔트리가 아직 제출되지 않았습니다.`],
    canSubmit,
    hidden: false,
    isRevealed,
  };
}

/** 팀별 지각 내역(체크인 기준 + 기록된 지각 결과) */
function teamLateViewOf(args: {
  teamId: string;
  teamName: string;
  checkInAt: string | null;
  actualStartedAt: string | null;
  scheduledAt: string | null;
  nowIso: string;
  nowMs: number;
  status: 'scheduled' | 'completed';
  lateMinutes: number | null;
  lateTeamId: string | null;
  lateAdjustment: number;
  lateForfeit: boolean;
}): PostseasonTeamLateView {
  const { teamId, teamName, checkInAt, actualStartedAt, scheduledAt, nowIso, nowMs, status } = args;
  const schedMs = scheduledAt ? Date.parse(scheduledAt) : NaN;
  const schedValid = scheduledAt !== null && Number.isFinite(schedMs);
  let arrivedAt: string | null = checkInAt;
  let provisional = false;
  if (!arrivedAt) {
    if (status === 'completed') {
      arrivedAt = actualStartedAt;
    } else if (schedValid && Number.isFinite(nowMs) && nowMs > schedMs) {
      arrivedAt = nowIso;
      provisional = true;
    }
  }
  let minutes = schedValid && arrivedAt ? calculateLateMinutes(scheduledAt, arrivedAt) : null;
  let verdict: PostseasonLateVerdict | null = minutes === null ? null : evaluatePostseasonLate(minutes).verdict;
  let adjustment = 0;
  let forfeit = false;
  let label: string;
  if (status === 'completed') {
    if (args.lateTeamId === teamId && args.lateMinutes !== null) {
      minutes = args.lateMinutes;
      const evaluated = evaluatePostseasonLate(minutes);
      verdict = evaluated.verdict;
      adjustment = args.lateAdjustment;
      forfeit = args.lateForfeit;
      label = evaluated.label;
    } else {
      adjustment = 0;
      forfeit = false;
      if (minutes === null) {
        verdict = null;
        label = '지각 없음';
      } else {
        verdict = evaluatePostseasonLate(minutes).verdict;
        label = minutes >= POSTSEASON_LATE_PENALTY_MINUTES ? `지각 ${minutes}분` : '정상';
      }
    }
  } else if (minutes === null) {
    label = '체크인 전';
  } else {
    const evaluated = evaluatePostseasonLate(minutes);
    verdict = evaluated.verdict;
    adjustment = evaluated.adjustment;
    forfeit = evaluated.forfeit;
    label = evaluated.label;
  }
  return {
    teamId,
    teamName,
    checkInAt,
    arrivedAt,
    lateMinutes: minutes,
    verdict,
    adjustment,
    forfeit,
    provisional,
    label,
  };
}

/** 세트 단위 자동 지각 미리보기 (`정상` / `지각 7분 (-100점)` / `지각 18분 (탈주패)`) */
function buildLatePreview(args: {
  series: PostseasonSeries;
  set: PostseasonSetResult;
  scheduledAt: string | null;
  teamA: PostseasonTeamLateView;
  teamB: PostseasonTeamLateView;
}): PostseasonLatePreview {
  const { series, set, scheduledAt, teamA, teamB } = args;
  const nameOf = (teamId: string | null): string | null =>
    teamId === series.teamAId ? series.teamAName : teamId === series.teamBId ? series.teamBName : null;
  const provisional = teamA.provisional || teamB.provisional;
  if (set.status === 'completed') {
    const source: PostseasonAutoLateSource | null = set.autoLateSource ?? (set.lateMinutes !== null ? 'manual' : null);
    const lateTeamId = set.lateTeamId ?? null;
    const minutes = set.lateMinutes;
    return {
      source,
      lateTeamId,
      lateTeamName: nameOf(lateTeamId),
      lateMinutes: minutes,
      adjustment: set.lateAdjustment,
      forfeit: set.lateForfeit,
      provisional: false,
      label: minutes === null ? '지각 없음' : formatPostseasonLateLabel(minutes),
      teamA,
      teamB,
    };
  }
  if (!scheduledAt) {
    return {
      source: null,
      lateTeamId: null,
      lateTeamName: null,
      lateMinutes: null,
      adjustment: 0,
      forfeit: false,
      provisional,
      label: '일정 미설정',
      teamA,
      teamB,
    };
  }
  const candidates: { teamId: string; teamName: string; minutes: number }[] = [];
  if (teamA.lateMinutes !== null) {
    candidates.push({ teamId: teamA.teamId, teamName: teamA.teamName, minutes: teamA.lateMinutes });
  }
  if (teamB.lateMinutes !== null) {
    candidates.push({ teamId: teamB.teamId, teamName: teamB.teamName, minutes: teamB.lateMinutes });
  }
  const anyoneCheckedIn = Boolean(set.teamACheckInAt || set.teamBCheckInAt);
  if (candidates.length === 0) {
    return {
      source: null,
      lateTeamId: null,
      lateTeamName: null,
      lateMinutes: null,
      adjustment: 0,
      forfeit: false,
      provisional,
      label: '체크인 대기',
      teamA,
      teamB,
    };
  }
  let worst = candidates[0]!;
  for (const candidate of candidates.slice(1)) {
    if (candidate.minutes > worst.minutes) worst = candidate;
  }
  if (!anyoneCheckedIn && worst.minutes < POSTSEASON_LATE_PENALTY_MINUTES) {
    return {
      source: null,
      lateTeamId: null,
      lateTeamName: null,
      lateMinutes: null,
      adjustment: 0,
      forfeit: false,
      provisional,
      label: '체크인 대기',
      teamA,
      teamB,
    };
  }
  const evaluated = evaluatePostseasonLate(worst.minutes);
  const penalized = evaluated.verdict !== 'normal';
  return {
    source: 'checkin',
    lateTeamId: penalized ? worst.teamId : null,
    lateTeamName: penalized ? worst.teamName : null,
    lateMinutes: worst.minutes,
    adjustment: evaluated.adjustment,
    forfeit: evaluated.forfeit,
    provisional,
    label: evaluated.label,
    teamA,
    teamB,
  };
}

/** 포스트시즌 뷰 모델 생성 (시리즈·엔트리·자격·베네핏/패널티·화공 필수 안내 포함) */
export function buildPostseasonView(
  league: LeagueState,
  ps: PostseasonState | null,
  options: PostseasonViewOptions = {},
): PostseasonView {
  const viewerId = options.viewerId ?? null;
  const viewerRole = options.viewerRole ?? null;
  const canManage = viewerRole === 'leader' || viewerRole === 'officer';
  const myCaptainTeamIds = viewerId
    ? league.teams.filter((team) => team.captainId === viewerId).map((team) => team.id)
    : [];
  const autoFormat = getPostseasonFormat(league.participants.length);

  if (!ps) {
    const defaults = resolvePostseasonFormat(league);
    const eligibility = buildEligibility(league, POSTSEASON_MIN_GAMES_DEFAULT, false);
    return {
      leagueId: league.id,
      started: false,
      status: 'NOT_STARTED',
      format: autoFormat,
      formatLabel: defaults.label,
      maxSets: defaults.maxSets,
      winsRequired: defaults.winsRequired,
      hasAceMatch: defaults.hasAceMatch,
      regularSets: defaults.regularSets,
      minGamesForPostseason: POSTSEASON_MIN_GAMES_DEFAULT,
      allowIneligiblePlayers: false,
      allowDuplicateSetPlayers: false,
      voiceChatRequired: true,
      voiceChatNotice: POSTSEASON_VOICE_CHAT_NOTICE,
      series: [],
      modifiers: null,
      eligibility,
      championTeamId: null,
      championTeamName: null,
      myCaptainTeamIds,
      canManage,
      canStart: canManage && league.status === 'COMPLETED' && league.teams.length >= 2,
      startedAt: null,
      updatedAt: null,
    };
  }

  const eligibility = buildEligibility(league, ps.minGamesForPostseason, ps.allowIneligiblePlayers);
  const eligibilityByUser = new Map(eligibility.map((row) => [row.userId, row]));
  const memberName = (userId: string): string => eligibilityByUser.get(userId)?.nickname ?? nicknameOf(league, userId);
  const nowIso = options.now ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso);

  const seriesViews: PostseasonSeriesView[] = ps.series.map((series) => {
    const bothLineupsSubmitted =
      series.lineups.some((entry) => entry.teamId === series.teamAId) &&
      series.lineups.some((entry) => entry.teamId === series.teamBId);
    // 양 팀 제출 완료 또는 revealedAt 기록 시 동시 공개
    const isRevealed = Boolean(series.revealedAt) || bothLineupsSubmitted;
    const lineupViewFor = (teamId: string, teamName: string): PostseasonLineupView => {
      const canSubmit = (canManage || myCaptainTeamIds.includes(teamId)) && series.status !== 'COMPLETED';
      const lineup = series.lineups.find((entry) => entry.teamId === teamId);
      if (!lineup) return emptyLineupView(teamId, teamName, canSubmit, series.regularSets, isRevealed);
      const team = league.teams.find((entry) => entry.id === teamId);
      const viewerOnTeam =
        viewerId !== null &&
        (team?.captainId === viewerId || (team?.members.some((member) => member.userId === viewerId) ?? false));
      // 블라인드 엔트리: 양 팀 제출 전에는 본인 조원·관리자만 볼 수 있고, 상대 조회자에게는 명단을 완전히 마스킹
      if (!isRevealed && !canManage && !viewerOnTeam) {
        return {
          teamId,
          teamName,
          submitted: true,
          submittedBy: null,
          submittedByName: null,
          proxy: lineup.proxy,
          submittedAt: lineup.submittedAt,
          updatedAt: lineup.updatedAt,
          sets: [],
          acePlayerIds: [],
          acePlayerNames: [],
          duplicatePlayers: [],
          warnings: [],
          canSubmit,
          hidden: true,
          isRevealed: false,
        };
      }
      const warnings: string[] = [];
      const sets: PostseasonLineupSetView[] = lineup.sets.map((entry) => {
        const ineligibleNames = entry.playerIds
          .map((id) => eligibilityByUser.get(id))
          .filter((row): row is PostseasonEligibilityRow => row !== undefined && !row.eligible)
          .map((row) => row.nickname);
        return {
          setNumber: entry.setNumber,
          playerIds: [...entry.playerIds],
          playerNames: entry.playerIds.map((id) => memberName(id)),
          ineligibleNames,
          eligible: ineligibleNames.length === 0,
        };
      });
      const playerSets = new Map<string, number[]>();
      for (const entry of lineup.sets) {
        for (const id of entry.playerIds) {
          const list = playerSets.get(id) ?? [];
          list.push(entry.setNumber);
          playerSets.set(id, list);
        }
      }
      const duplicatePlayers: { userId: string; nickname: string; setNumbers: number[] }[] = [];
      for (const [userId, setNumbers] of playerSets.entries()) {
        if (setNumbers.length > 1) duplicatePlayers.push({ userId, nickname: memberName(userId), setNumbers });
      }
      if (duplicatePlayers.length > 0) {
        warnings.push(
          `시리즈 내 중복 출전: ${duplicatePlayers.map((entry) => `${entry.nickname}(${entry.setNumbers.join(', ')}세트)`).join(', ')}`,
        );
      }
      const ineligibleSelected = new Set<string>();
      for (const entry of lineup.sets) {
        for (const id of entry.playerIds) {
          const row = eligibilityByUser.get(id);
          if (row && !row.eligible) ineligibleSelected.add(row.nickname);
        }
      }
      for (const id of lineup.acePlayerIds) {
        const row = eligibilityByUser.get(id);
        if (row && !row.eligible) ineligibleSelected.add(row.nickname);
      }
      if (ineligibleSelected.size > 0) {
        warnings.push(`최소 ${ps.minGamesForPostseason}판 미달 선수 포함: ${[...ineligibleSelected].join(', ')}`);
      }
      const filled = new Set(lineup.sets.map((entry) => entry.setNumber));
      const missing = Array.from({ length: series.regularSets }, (_, i) => i + 1).filter((n) => !filled.has(n));
      if (missing.length > 0) warnings.push(`미입력 세트: ${missing.join(', ')}세트`);
      return {
        teamId,
        teamName,
        submitted: true,
        submittedBy: lineup.submittedBy,
        submittedByName: lineup.submittedByName,
        proxy: lineup.proxy,
        submittedAt: lineup.submittedAt,
        updatedAt: lineup.updatedAt,
        sets,
        acePlayerIds: [...lineup.acePlayerIds],
        acePlayerNames: lineup.acePlayerIds.map((id) => memberName(id)),
        duplicatePlayers,
        warnings,
        canSubmit,
        hidden: false,
        isRevealed,
      };
    };

    const lineupA = lineupViewFor(series.teamAId, series.teamAName);
    const lineupB = lineupViewFor(series.teamBId, series.teamBName);
    const lineupByTeam = new Map([
      [series.teamAId, series.lineups.find((entry) => entry.teamId === series.teamAId)],
      [series.teamBId, series.lineups.find((entry) => entry.teamId === series.teamBId)],
    ]);
    const playersForSet = (teamId: string, set: PostseasonSetResult): { userId: string; nickname: string }[] => {
      const lineup = lineupByTeam.get(teamId);
      if (!lineup) return [];
      const ids = set.isAceMatch
        ? lineup.acePlayerIds
        : (lineup.sets.find((entry) => entry.setNumber === set.setNumber)?.playerIds ?? []);
      return ids.map((id) => ({ userId: id, nickname: memberName(id) }));
    };
    const teamNameById = (teamId: string | null): string | null =>
      teamId === series.teamAId ? series.teamAName : teamId === series.teamBId ? series.teamBName : null;
    const aceSet = series.sets.find((entry) => entry.isAceMatch);
    const sets: PostseasonSetView[] = series.sets.map((set) => {
      const effectiveScheduledAt = effectivePostseasonScheduledAt(series, set);
      const lateTeamA = teamLateViewOf({
        teamId: series.teamAId,
        teamName: series.teamAName,
        checkInAt: set.teamACheckInAt ?? null,
        actualStartedAt: set.actualStartedAt ?? null,
        scheduledAt: effectiveScheduledAt,
        nowIso,
        nowMs,
        status: set.status,
        lateMinutes: set.lateMinutes,
        lateTeamId: set.lateTeamId,
        lateAdjustment: set.lateAdjustment,
        lateForfeit: set.lateForfeit,
      });
      const lateTeamB = teamLateViewOf({
        teamId: series.teamBId,
        teamName: series.teamBName,
        checkInAt: set.teamBCheckInAt ?? null,
        actualStartedAt: set.actualStartedAt ?? null,
        scheduledAt: effectiveScheduledAt,
        nowIso,
        nowMs,
        status: set.status,
        lateMinutes: set.lateMinutes,
        lateTeamId: set.lateTeamId,
        lateAdjustment: set.lateAdjustment,
        lateForfeit: set.lateForfeit,
      });
      const latePreview = buildLatePreview({ series, set, scheduledAt: effectiveScheduledAt, teamA: lateTeamA, teamB: lateTeamB });
      return {
        setNumber: set.setNumber,
        isAceMatch: set.isAceMatch,
        label: set.isAceMatch ? '에결' : `세트 ${set.setNumber}`,
        status: set.status,
        scoreA: set.scoreA,
        scoreB: set.scoreB,
        adjustmentA: set.adjustmentA,
        adjustmentB: set.adjustmentB,
        modifierAdjustmentA: set.modifierAdjustmentA,
        modifierAdjustmentB: set.modifierAdjustmentB,
        lateMinutes: set.lateMinutes,
        lateTeamId: set.lateTeamId,
        lateTeamName: teamNameById(set.lateTeamId),
        lateAdjustment: set.lateAdjustment,
        lateForfeit: set.lateForfeit,
        scheduledAt: effectiveScheduledAt,
        ownScheduledAt: set.scheduledAt ?? null,
        teamACheckInAt: set.teamACheckInAt ?? null,
        teamBCheckInAt: set.teamBCheckInAt ?? null,
        actualStartedAt: set.actualStartedAt ?? null,
        autoLateSource: set.autoLateSource ?? null,
        lateTeamA,
        lateTeamB,
        latePreview,
        effectiveScoreA: set.effectiveScoreA,
        effectiveScoreB: set.effectiveScoreB,
        winnerTeamId: set.winnerTeamId,
        winnerTeamName: teamNameById(set.winnerTeamId),
        teamAPlayers: playersForSet(series.teamAId, set),
        teamBPlayers: playersForSet(series.teamBId, set),
        recordedBy: set.recordedBy,
        recordedAt: set.recordedAt,
        note: set.note,
      };
    });
    return {
      id: series.id,
      leagueId: series.leagueId,
      round: series.round,
      totalRounds: series.totalRounds,
      stage: series.stage,
      stageLabel: series.stage === 'final' ? '결승' : '준결승',
      title: series.title,
      teamAId: series.teamAId,
      teamBId: series.teamBId,
      teamAName: series.teamAName,
      teamBName: series.teamBName,
      teamARank: series.teamARank,
      teamBRank: series.teamBRank,
      formatLabel: series.formatLabel,
      maxSets: series.maxSets,
      winsRequired: series.winsRequired,
      hasAceMatch: series.hasAceMatch,
      regularSets: series.regularSets,
      voiceChatRequired: series.voiceChatRequired,
      status: series.status,
      winsA: series.winsA,
      winsB: series.winsB,
      winnerTeamId: series.winnerTeamId,
      winnerTeamName: teamNameById(series.winnerTeamId),
      acePending: seriesAcePending(series),
      aceWinnerName: aceSet && aceSet.status === 'completed' && aceSet.winnerTeamId ? teamNameById(aceSet.winnerTeamId) : null,
      scoreLabel: `${series.teamAName} ${series.winsA} : ${series.winsB} ${series.teamBName} (${series.formatLabel})`,
      sets,
      lineups: [lineupA, lineupB],
      createdAt: series.createdAt,
      startedAt: series.startedAt,
      completedAt: series.completedAt,
      scheduledAt: series.scheduledAt ?? null,
      revealedAt: series.revealedAt ?? null,
      isRevealed,
      drawMethod: series.drawMethod ?? ps.modifiers?.draw?.method ?? null,
      drawSeed: series.drawSeed ?? ps.modifiers?.draw?.seed ?? null,
    };
  });

  return {
    leagueId: league.id,
    started: true,
    status: ps.status,
    format: autoFormat,
    formatLabel: ps.formatLabel,
    maxSets: ps.maxSets,
    winsRequired: ps.winsRequired,
    hasAceMatch: ps.hasAceMatch,
    regularSets: ps.regularSets,
    minGamesForPostseason: ps.minGamesForPostseason,
    allowIneligiblePlayers: ps.allowIneligiblePlayers,
    allowDuplicateSetPlayers: ps.allowDuplicateSetPlayers,
    voiceChatRequired: ps.voiceChatRequired,
    voiceChatNotice: POSTSEASON_VOICE_CHAT_NOTICE,
    series: seriesViews,
    modifiers: ps.modifiers ? { ...ps.modifiers, draw: ps.modifiers.draw ?? null } : null,
    eligibility,
    championTeamId: ps.championTeamId,
    championTeamName: ps.championTeamName,
    myCaptainTeamIds,
    canManage,
    canStart: false,
    startedAt: ps.startedAt,
    updatedAt: ps.updatedAt,
  };
}
