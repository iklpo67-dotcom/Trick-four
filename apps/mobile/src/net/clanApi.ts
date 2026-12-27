/**
 * 5단계 — 클랜·내전 리그 HTTP 클라이언트 (apps/server REST API)
 * 기존 게스트 세션 토큰(Bearer)을 그대로 사용한다. fetch 주입 가능(테스트).
 */

import { toHttpUrl } from './config';
import type { FetchLike } from './session';
import type {
  AddHallOfFameRequest,
  AddHallOfFameResponse,
  ApplyPostseasonModifiersRequest,
  CheckInPostseasonSetRequest,
  ClanDetail,
  ClanJoinRequestInfo,
  ClanListResponse,
  ClanRole,
  CreateClanRequest,
  CreateLeagueRequest,
  DrawPostseasonBenefitRequest,
  HallOfFameListResponse,
  JoinClanResponse,
  JoinLeagueQueueRequest,
  LeagueDetail,
  LeagueQueueJoinResponse,
  LeagueQueueLeaveResponse,
  LeagueQueueSnapshot,
  LeaveClanResponse,
  PostseasonResponse,
  PostseasonView,
  RecordPostseasonSetRequest,
  ResolveLeagueMatchRequest,
  SetPostseasonScheduleRequest,
  StartPostseasonRequest,
  SubmitPostseasonLineupRequest,
} from './clanProtocol';

export class ClanApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ClanApiError';
    this.status = status;
    this.code = code;
  }
}

function errorMessageFrom(body: unknown, status: number): { code: string; message: string } {
  if (body && typeof body === 'object') {
    const b = body as { error?: unknown; message?: unknown };
    const code = typeof b.error === 'string' && b.error.length > 0 ? b.error : `HTTP_${status}`;
    const message =
      typeof b.message === 'string' && b.message.length > 0 ? b.message : `요청이 실패했습니다 (HTTP ${status})`;
    return { code, message };
  }
  return { code: `HTTP_${status}`, message: `요청이 실패했습니다 (HTTP ${status})` };
}

async function requestJson<T>(
  serverUrl: string,
  path: string,
  options: { method?: string; token?: string | null; body?: unknown } = {},
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<T> {
  const url = toHttpUrl(serverUrl, path);
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  let response: { ok: boolean; status: number; json(): Promise<unknown> };
  try {
    response = await fetchImpl(url, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch {
    throw new ClanApiError(0, 'NETWORK_ERROR', '서버에 연결할 수 없습니다. 서버 주소와 네트워크를 확인하세요.');
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    const { code, message } = errorMessageFrom(body, response.status);
    throw new ClanApiError(response.status, code, message);
  }
  return body as T;
}

function seg(value: string): string {
  return encodeURIComponent(value);
}

// ---------------------------------------------------------------------------
// 클랜
// ---------------------------------------------------------------------------

export async function fetchClanList(
  serverUrl: string,
  token: string | null,
  options: { q?: string; limit?: number } = {},
  fetchImpl?: FetchLike,
): Promise<ClanListResponse> {
  const params = new URLSearchParams();
  if (options.q && options.q.trim().length > 0) params.set('q', options.q.trim());
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  const qs = params.toString();
  const data = await requestJson<Partial<ClanListResponse>>(
    serverUrl,
    `/clans${qs ? `?${qs}` : ''}`,
    { token },
    fetchImpl,
  );
  return {
    clans: Array.isArray(data.clans) ? data.clans : [],
    myClanId: typeof data.myClanId === 'string' ? data.myClanId : null,
    myRole: (data.myRole as ClanRole | null) ?? null,
  };
}

export async function createClan(
  serverUrl: string,
  token: string,
  input: CreateClanRequest,
  fetchImpl?: FetchLike,
): Promise<ClanDetail> {
  const data = await requestJson<{ clan: ClanDetail }>(serverUrl, '/clans', { method: 'POST', token, body: input }, fetchImpl);
  return data.clan;
}

export async function fetchClanDetail(
  serverUrl: string,
  token: string | null,
  clanId: string,
  fetchImpl?: FetchLike,
): Promise<ClanDetail> {
  const data = await requestJson<{ clan: ClanDetail }>(serverUrl, `/clans/${seg(clanId)}`, { token }, fetchImpl);
  return data.clan;
}

export async function joinClan(
  serverUrl: string,
  token: string,
  input: { inviteCode?: string; clanId?: string; message?: string },
  fetchImpl?: FetchLike,
): Promise<JoinClanResponse> {
  return requestJson<JoinClanResponse>(serverUrl, '/clans/join', { method: 'POST', token, body: input }, fetchImpl);
}

export async function decideClanJoinRequest(
  serverUrl: string,
  token: string,
  clanId: string,
  requestId: string,
  action: 'approve' | 'reject',
  fetchImpl?: FetchLike,
): Promise<ClanDetail> {
  const data = await requestJson<{ clan: ClanDetail }>(
    serverUrl,
    `/clans/${seg(clanId)}/requests/${seg(requestId)}`,
    { method: 'POST', token, body: { action } },
    fetchImpl,
  );
  return data.clan;
}

export async function leaveClan(serverUrl: string, token: string, clanId: string, fetchImpl?: FetchLike): Promise<LeaveClanResponse> {
  return requestJson<LeaveClanResponse>(serverUrl, `/clans/${seg(clanId)}/leave`, { method: 'POST', token }, fetchImpl);
}

export async function updateClanNotice(
  serverUrl: string,
  token: string,
  clanId: string,
  notice: string,
  fetchImpl?: FetchLike,
): Promise<ClanDetail> {
  const data = await requestJson<{ clan: ClanDetail }>(
    serverUrl,
    `/clans/${seg(clanId)}/notice`,
    { method: 'PATCH', token, body: { notice } },
    fetchImpl,
  );
  return data.clan;
}

export async function updateClanMember(
  serverUrl: string,
  token: string,
  clanId: string,
  userId: string,
  patch: { role?: ClanRole; kick?: boolean },
  fetchImpl?: FetchLike,
): Promise<ClanDetail> {
  const data = await requestJson<{ clan: ClanDetail }>(
    serverUrl,
    `/clans/${seg(clanId)}/members/${seg(userId)}`,
    { method: 'PATCH', token, body: patch },
    fetchImpl,
  );
  return data.clan;
}

// ---------------------------------------------------------------------------
// 내전 리그
// ---------------------------------------------------------------------------

export async function createClanLeague(
  serverUrl: string,
  token: string,
  clanId: string,
  input: CreateLeagueRequest,
  fetchImpl?: FetchLike,
): Promise<LeagueDetail> {
  const data = await requestJson<{ league: LeagueDetail }>(
    serverUrl,
    `/clans/${seg(clanId)}/leagues`,
    { method: 'POST', token, body: input },
    fetchImpl,
  );
  return data.league;
}

export async function fetchLeague(
  serverUrl: string,
  token: string | null,
  leagueId: string,
  fetchImpl?: FetchLike,
): Promise<LeagueDetail> {
  const data = await requestJson<{ league: LeagueDetail }>(serverUrl, `/leagues/${seg(leagueId)}`, { token }, fetchImpl);
  return data.league;
}

export async function joinLeague(serverUrl: string, token: string, leagueId: string, fetchImpl?: FetchLike): Promise<LeagueDetail> {
  const data = await requestJson<{ league: LeagueDetail }>(serverUrl, `/leagues/${seg(leagueId)}/join`, { method: 'POST', token }, fetchImpl);
  return data.league;
}

export async function leaveLeague(serverUrl: string, token: string, leagueId: string, fetchImpl?: FetchLike): Promise<LeagueDetail> {
  const data = await requestJson<{ league: LeagueDetail }>(serverUrl, `/leagues/${seg(leagueId)}/leave`, { method: 'POST', token }, fetchImpl);
  return data.league;
}

export async function setLeagueCaptain(
  serverUrl: string,
  token: string,
  leagueId: string,
  input: { userId?: string; isCaptain?: boolean; captainIds?: string[] },
  fetchImpl?: FetchLike,
): Promise<LeagueDetail> {
  const data = await requestJson<{ league: LeagueDetail }>(
    serverUrl,
    `/leagues/${seg(leagueId)}/captains`,
    { method: 'POST', token, body: input },
    fetchImpl,
  );
  return data.league;
}

export async function startLeagueDraft(
  serverUrl: string,
  token: string,
  leagueId: string,
  fetchImpl?: FetchLike,
): Promise<LeagueDetail> {
  const data = await requestJson<{ league: LeagueDetail }>(
    serverUrl,
    `/leagues/${seg(leagueId)}/draft/start`,
    { method: 'POST', token },
    fetchImpl,
  );
  return data.league;
}

export async function draftLeaguePick(
  serverUrl: string,
  token: string,
  leagueId: string,
  userId: string,
  fetchImpl?: FetchLike,
): Promise<LeagueDetail> {
  const data = await requestJson<{ league: LeagueDetail }>(
    serverUrl,
    `/leagues/${seg(leagueId)}/draft/pick`,
    { method: 'POST', token, body: { userId } },
    fetchImpl,
  );
  return data.league;
}

export async function recordLeagueMatch(
  serverUrl: string,
  token: string,
  leagueId: string,
  matchId: string,
  scoreA: number,
  scoreB: number,
  fetchImpl?: FetchLike,
): Promise<LeagueDetail> {
  const data = await requestJson<{ league: LeagueDetail }>(
    serverUrl,
    `/leagues/${seg(leagueId)}/matches/${seg(matchId)}/result`,
    { method: 'POST', token, body: { scoreA, scoreB } },
    fetchImpl,
  );
  return data.league;
}

export async function completeClanLeague(
  serverUrl: string,
  token: string,
  leagueId: string,
  fetchImpl?: FetchLike,
): Promise<LeagueDetail> {
  const data = await requestJson<{ league: LeagueDetail }>(
    serverUrl,
    `/leagues/${seg(leagueId)}/complete`,
    { method: 'POST', token },
    fetchImpl,
  );
  return data.league;
}

export async function updateLeagueSettings(
  serverUrl: string,
  token: string,
  leagueId: string,
  patch: {
    allowMidLeagueJoin?: boolean;
    rules?: CreateLeagueRequest['rules'];
    draftLastRoundStartTeamIndex?: number | null;
    endsAt?: string | null;
  },
  fetchImpl?: FetchLike,
): Promise<LeagueDetail> {
  const data = await requestJson<{ league: LeagueDetail }>(
    serverUrl,
    `/leagues/${seg(leagueId)}/settings`,
    { method: 'PATCH', token, body: patch },
    fetchImpl,
  );
  return data.league;
}

export async function addLeagueTeamMember(
  serverUrl: string,
  token: string,
  leagueId: string,
  teamId: string,
  userId: string,
  fetchImpl?: FetchLike,
): Promise<LeagueDetail> {
  const data = await requestJson<{ league: LeagueDetail }>(
    serverUrl,
    `/leagues/${seg(leagueId)}/teams/${seg(teamId)}/members`,
    { method: 'POST', token, body: { userId } },
    fetchImpl,
  );
  return data.league;
}

// ---------------------------------------------------------------------------
// 6단계 — 자동 2:2 페어 매칭 · 판정 · 명예의 전당
// ---------------------------------------------------------------------------

export async function joinLeagueQueue(
  serverUrl: string,
  token: string,
  leagueId: string,
  input: JoinLeagueQueueRequest,
  fetchImpl?: FetchLike,
): Promise<LeagueQueueJoinResponse> {
  return requestJson<LeagueQueueJoinResponse>(
    serverUrl,
    `/leagues/${seg(leagueId)}/queue/join`,
    { method: 'POST', token, body: input },
    fetchImpl,
  );
}

export async function leaveLeagueQueue(
  serverUrl: string,
  token: string,
  leagueId: string,
  fetchImpl?: FetchLike,
): Promise<LeagueQueueLeaveResponse> {
  return requestJson<LeagueQueueLeaveResponse>(
    serverUrl,
    `/leagues/${seg(leagueId)}/queue/leave`,
    { method: 'POST', token },
    fetchImpl,
  );
}

export async function fetchLeagueQueue(
  serverUrl: string,
  token: string | null,
  leagueId: string,
  fetchImpl?: FetchLike,
): Promise<LeagueQueueSnapshot> {
  const data = await requestJson<{ queue: LeagueQueueSnapshot }>(
    serverUrl,
    `/leagues/${seg(leagueId)}/queue`,
    { token },
    fetchImpl,
  );
  return data.queue;
}

export async function resolveLeagueMatch(
  serverUrl: string,
  token: string,
  leagueId: string,
  matchId: string,
  input: ResolveLeagueMatchRequest,
  fetchImpl?: FetchLike,
): Promise<LeagueDetail> {
  const data = await requestJson<{ league: LeagueDetail }>(
    serverUrl,
    `/leagues/${seg(leagueId)}/matches/${seg(matchId)}/resolve`,
    { method: 'POST', token, body: input },
    fetchImpl,
  );
  return data.league;
}

export async function fetchHallOfFame(
  serverUrl: string,
  token: string | null,
  clanId: string,
  fetchImpl?: FetchLike,
): Promise<HallOfFameListResponse> {
  return requestJson<HallOfFameListResponse>(serverUrl, `/clans/${seg(clanId)}/hall-of-fame`, { token }, fetchImpl);
}

export async function addHallOfFame(
  serverUrl: string,
  token: string,
  clanId: string,
  input: AddHallOfFameRequest,
  fetchImpl?: FetchLike,
): Promise<AddHallOfFameResponse> {
  return requestJson<AddHallOfFameResponse>(
    serverUrl,
    `/clans/${seg(clanId)}/hall-of-fame`,
    { method: 'POST', token, body: input },
    fetchImpl,
  );
}

// ---------------------------------------------------------------------------
// 7단계 — 포스트시즌 (엔트리 선별 · 세트/에결 시리즈 · 지각/베네핏/패널티)
// ---------------------------------------------------------------------------

export async function fetchPostseason(
  serverUrl: string,
  token: string | null,
  leagueId: string,
  fetchImpl?: FetchLike,
): Promise<PostseasonView> {
  const data = await requestJson<PostseasonResponse>(serverUrl, `/leagues/${seg(leagueId)}/postseason`, { token }, fetchImpl);
  return data.postseason;
}

export async function startPostseason(
  serverUrl: string,
  token: string,
  leagueId: string,
  input: StartPostseasonRequest = {},
  fetchImpl?: FetchLike,
): Promise<PostseasonView> {
  const data = await requestJson<PostseasonResponse>(
    serverUrl,
    `/leagues/${seg(leagueId)}/postseason/start`,
    { method: 'POST', token, body: input },
    fetchImpl,
  );
  return data.postseason;
}

export async function submitPostseasonLineup(
  serverUrl: string,
  token: string,
  leagueId: string,
  seriesId: string,
  input: SubmitPostseasonLineupRequest,
  fetchImpl?: FetchLike,
): Promise<PostseasonView> {
  const data = await requestJson<PostseasonResponse>(
    serverUrl,
    `/leagues/${seg(leagueId)}/postseason/${seg(seriesId)}/lineup`,
    { method: 'POST', token, body: input },
    fetchImpl,
  );
  return data.postseason;
}

export async function recordPostseasonSetResult(
  serverUrl: string,
  token: string,
  leagueId: string,
  seriesId: string,
  setNumber: number,
  input: RecordPostseasonSetRequest,
  fetchImpl?: FetchLike,
): Promise<PostseasonView> {
  const data = await requestJson<PostseasonResponse>(
    serverUrl,
    `/leagues/${seg(leagueId)}/postseason/${seg(seriesId)}/sets/${seg(String(setNumber))}/result`,
    { method: 'POST', token, body: input },
    fetchImpl,
  );
  return data.postseason;
}

export async function applyPostseasonModifiers(
  serverUrl: string,
  token: string,
  leagueId: string,
  seriesId: string,
  input: ApplyPostseasonModifiersRequest,
  fetchImpl?: FetchLike,
): Promise<PostseasonView> {
  const data = await requestJson<PostseasonResponse>(
    serverUrl,
    `/leagues/${seg(leagueId)}/postseason/${seg(seriesId)}/modifiers`,
    { method: 'POST', token, body: input },
    fetchImpl,
  );
  return data.postseason;
}

export async function setPostseasonSchedule(
  serverUrl: string,
  token: string,
  leagueId: string,
  seriesId: string,
  input: SetPostseasonScheduleRequest,
  fetchImpl?: FetchLike,
): Promise<PostseasonView> {
  const data = await requestJson<PostseasonResponse>(
    serverUrl,
    `/leagues/${seg(leagueId)}/postseason/${seg(seriesId)}/schedule`,
    { method: 'POST', token, body: input },
    fetchImpl,
  );
  return data.postseason;
}

export async function checkInPostseasonSet(
  serverUrl: string,
  token: string,
  leagueId: string,
  seriesId: string,
  setNumber: number,
  input: CheckInPostseasonSetRequest,
  fetchImpl?: FetchLike,
): Promise<PostseasonView> {
  const data = await requestJson<PostseasonResponse>(
    serverUrl,
    `/leagues/${seg(leagueId)}/postseason/${seg(seriesId)}/sets/${seg(String(setNumber))}/checkin`,
    { method: 'POST', token, body: input },
    fetchImpl,
  );
  return data.postseason;
}

export async function drawPostseasonBenefit(
  serverUrl: string,
  token: string,
  leagueId: string,
  seriesId: string,
  input: DrawPostseasonBenefitRequest,
  fetchImpl?: FetchLike,
): Promise<PostseasonView> {
  const data = await requestJson<PostseasonResponse>(
    serverUrl,
    `/leagues/${seg(leagueId)}/postseason/${seg(seriesId)}/modifiers/draw`,
    { method: 'POST', token, body: input },
    fetchImpl,
  );
  return data.postseason;
}

export type { ClanJoinRequestInfo };
