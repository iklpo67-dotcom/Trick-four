/**
 * 트릭포(TrickFour) 5단계 — 클랜 내전 리그 공용 순수 로직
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
  | 'MATCH_NOT_FOUND';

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
 * 픽 수 = 남은 풀 인원 (제한 없음).
 */
export function buildDraftOrder(teamIds: string[], pickCount: number, mode: DraftMode): DraftSlot[] {
  const n = teamIds.length;
  if (n === 0 || pickCount <= 0) return [];
  const order: DraftSlot[] = [];
  for (let p = 0; p < pickCount; p += 1) {
    const round = Math.floor(p / n);
    const pos = p % n;
    const index = mode === 'snake' && round % 2 === 1 ? n - 1 - pos : pos;
    order.push({ pickNumber: p + 1, round: round + 1, pickInRound: pos + 1, teamId: teamIds[index]! });
  }
  return order;
}

/** 해당 픽의 팀 id (픽 인덱스 0-based) */
export function draftTeamIdAtPick(teamIds: string[], pickIndex: number, mode: DraftMode): string | null {
  const n = teamIds.length;
  if (n === 0 || pickIndex < 0) return null;
  const round = Math.floor(pickIndex / n);
  const pos = pickIndex % n;
  const index = mode === 'snake' && round % 2 === 1 ? n - 1 - pos : pos;
  return teamIds[index] ?? null;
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
  /** 승 3 · 무 1 · 패 0 */
  points: number;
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
    scoreFor: 0,
    scoreAgainst: 0,
    diff: 0,
  };
}

function applyCompletedMatch(stats: Map<string, TeamStats>, match: LeagueMatch): void {
  if (match.status !== 'completed' || match.scoreA === null || match.scoreB === null) return;
  const a = stats.get(match.teamAId);
  const b = stats.get(match.teamBId);
  if (!a || !b) return;
  a.played += 1;
  b.played += 1;
  a.scoreFor += match.scoreA;
  a.scoreAgainst += match.scoreB;
  b.scoreFor += match.scoreB;
  b.scoreAgainst += match.scoreA;
  a.diff = a.scoreFor - a.scoreAgainst;
  b.diff = b.scoreFor - b.scoreAgainst;
  if (match.scoreA > match.scoreB) {
    a.wins += 1;
    a.points += 3;
    b.losses += 1;
  } else if (match.scoreA < match.scoreB) {
    b.wins += 1;
    b.points += 3;
    a.losses += 1;
  } else {
    a.draws += 1;
    b.draws += 1;
    a.points += 1;
    b.points += 1;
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
export function computeStandings(state: Pick<LeagueState, 'teams' | 'matches' | 'championTeamId'>): StandingRow[] {
  const stats = new Map<string, TeamStats>();
  for (const team of state.teams) stats.set(team.id, emptyStats(team));
  for (const match of state.matches) applyCompletedMatch(stats, match);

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
        if (ids.has(match.teamAId) && ids.has(match.teamBId)) applyCompletedMatch(mini, match);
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
  createdBy: string;
  now: string;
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
  if (state.status === 'DRAFTING') {
    const totalPicks = state.participants.filter((p) => !state.captainIds.includes(p.userId)).length;
    return buildDraftOrder(teamIds, totalPicks, state.draftMode);
  }
  return buildDraftOrder(teamIds, state.picks.length, state.draftMode);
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
  match.winnerTeamId = a > b ? match.teamAId : b > a ? match.teamBId : null;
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

/** 종료일이 지난 ACTIVE 리그를 자동 종료한다 (변경되면 true) */
export function expireLeagueIfNeeded(state: LeagueState, nowMs: number): boolean {
  if (state.status !== 'ACTIVE') return false;
  const today = isoDateOf(nowMs);
  if (today <= state.endDate) return false;
  completeLeague(state, new Date(nowMs).toISOString());
  return true;
}

/** 리그 설정 변경 (진행 중 새 클랜원 추가 허용 토글 등) */
export function updateLeagueSettings(
  state: LeagueState,
  patch: { allowMidLeagueJoin?: boolean },
  now: string,
): void {
  if (state.status === 'COMPLETED') {
    throw new LeagueError('INVALID_STATUS', '종료된 리그의 설정은 변경할 수 없습니다.');
  }
  if (typeof patch.allowMidLeagueJoin === 'boolean') {
    state.allowMidLeagueJoin = patch.allowMidLeagueJoin;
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
    };
  });

  const standings = computeStandings(state);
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
