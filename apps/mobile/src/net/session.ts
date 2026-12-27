/** HTTP 클라이언트 — 게스트 세션 발급 · 헬스 체크 · 리더보드 (fetch 주입 가능) */

import { toHttpUrl } from './config';
import type { HealthResponse, LeaderboardRow, PublicUser } from './protocol';

export type FetchLike = (input: string, init?: {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface GuestSession {
  token: string;
  user: PublicUser;
  protocolVersion: string | null;
}

interface ErrorBody {
  error?: unknown;
  message?: unknown;
}

function errorMessageFrom(body: unknown, status: number): string {
  if (body && typeof body === 'object') {
    const b = body as ErrorBody;
    if (typeof b.message === 'string' && b.message.length > 0) return b.message;
    if (typeof b.error === 'string' && b.error.length > 0) return b.error;
  }
  return `요청이 실패했습니다 (HTTP ${status})`;
}

/** POST /auth/guest — 닉네임으로 게스트 세션 토큰을 발급받는다 */
export async function requestGuestSession(
  serverUrl: string,
  nickname: string,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<GuestSession> {
  const url = toHttpUrl(serverUrl, '/auth/guest');
  let response: { ok: boolean; status: number; json(): Promise<unknown> };
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(nickname.trim().length > 0 ? { nickname: nickname.trim() } : {}),
    });
  } catch {
    throw new Error('서버에 연결할 수 없습니다. 서버 주소와 네트워크를 확인하세요.');
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) throw new Error(errorMessageFrom(body, response.status));

  const data = body as { token?: unknown; user?: unknown; protocolVersion?: unknown } | null;
  if (!data || typeof data.token !== 'string' || !data.user || typeof data.user !== 'object') {
    throw new Error('게스트 세션 응답 형식이 올바르지 않습니다.');
  }
  const user = data.user as { userId?: unknown; nickname?: unknown; isGuest?: unknown };
  if (typeof user.userId !== 'string' || typeof user.nickname !== 'string') {
    throw new Error('게스트 세션 사용자 정보가 올바르지 않습니다.');
  }
  return {
    token: data.token,
    user: { userId: user.userId, nickname: user.nickname, isGuest: user.isGuest !== false },
    protocolVersion: typeof data.protocolVersion === 'string' ? data.protocolVersion : null,
  };
}

/** GET /health — 설정 화면의 서버 연결 테스트 */
export async function fetchHealth(
  serverUrl: string,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<HealthResponse> {
  const url = toHttpUrl(serverUrl, '/health');
  let response: { ok: boolean; status: number; json(): Promise<unknown> };
  try {
    response = await fetchImpl(url);
  } catch {
    throw new Error('서버에 연결할 수 없습니다. 서버 주소와 네트워크를 확인하세요.');
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) throw new Error(errorMessageFrom(body, response.status));
  const data = body as Partial<HealthResponse> | null;
  if (!data || data.status !== 'ok') throw new Error('서버 상태가 정상이 아닙니다.');
  return {
    status: data.status,
    service: typeof data.service === 'string' ? data.service : '@trickfour/server',
    protocolVersion: typeof data.protocolVersion === 'string' ? data.protocolVersion : '?',
    rulesetVersion: typeof data.rulesetVersion === 'string' ? data.rulesetVersion : '?',
    now: typeof data.now === 'string' ? data.now : '',
    rooms: data.rooms,
    queue: data.queue,
    connections: data.connections,
  };
}

/** GET /leaderboard?limit=N */
export async function fetchLeaderboard(
  serverUrl: string,
  limit = 20,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<LeaderboardRow[]> {
  const url = toHttpUrl(serverUrl, `/leaderboard?limit=${encodeURIComponent(String(limit))}`);
  let response: { ok: boolean; status: number; json(): Promise<unknown> };
  try {
    response = await fetchImpl(url);
  } catch {
    throw new Error('서버에 연결할 수 없어 랭킹을 불러오지 못했습니다.');
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) throw new Error(errorMessageFrom(body, response.status));
  const data = body as { leaderboard?: unknown } | null;
  if (!data || !Array.isArray(data.leaderboard)) return [];
  const rows: LeaderboardRow[] = [];
  for (const item of data.leaderboard) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    if (typeof row.profileId !== 'string') continue;
    rows.push({
      profileId: row.profileId,
      mmr: typeof row.mmr === 'number' ? row.mmr : 0,
      gamesPlayed: typeof row.gamesPlayed === 'number' ? row.gamesPlayed : 0,
      wins: typeof row.wins === 'number' ? row.wins : 0,
      peakMmr: typeof row.peakMmr === 'number' ? row.peakMmr : 0,
    });
  }
  return rows;
}
