/**
 * Supabase REST/RPC 기반 MatchStore — 4단계 실 DB 어댑터 (`@supabase/supabase-js` 없이 Node 표준 fetch만 사용)
 *
 * 설계
 *  - `MatchStore` 인터페이스는 동기(예: `getRating`, `finalizeMatch`)이므로, 읽기는 프로세스 내 캐시에서 즉시 응답하고
 *    쓰기는 직렬화된 비동기 큐(`pending`)로 Supabase에 반영한다(가벼운 write-through 캐시).
 *  - 원격 호출(POST/GET, 모두 service role key 사용):
 *      · `finalize_match` RPC   — 멱등 Elo 정산 (sql/001_init.sql)
 *      · `get_leaderboard` RPC  — 닉네임 포함 리더보드 (sql/002_leaderboard_and_account.sql)
 *      · `delete_account` RPC   — 계정 삭제·전적 익명화 (sql/001_init.sql)
 *      · `ratings` / `matches` / `match_players` / `profiles` 테이블 REST 조회·upsert
 *  - `initialize()`로 기동 시 레이팅·닉네임을 캐시에 적재하고, `flush()`로 대기 중인 쓰기 완료를 기다린다.
 *  - 로컬 게스트 토큰(tf1.*)의 userId(`guest_...`)는 UUID가 아니므로 DB(uuid 컬럼)에 쓰지 않고 메모리에만 유지한다.
 *    운영(Supabase Auth)에서는 JWT `sub`(UUID) 사용자를 쓰거나 ALLOW_GUESTS=false 로 게스트를 막는다 (docs/DEPLOY.md).
 */

import { INITIAL_RATING } from '@trickfour/game-engine';
import { InMemoryMatchStore, scrubProfileFromSnapshot } from './inMemoryStore.js';
import type {
  AccountDeletionResult,
  FinalizeOutcome,
  FinalizeSettlement,
  LeaderboardRow,
  MatchRecord,
  RatingRecord,
} from './types.js';

// -----------------------------------------------------------------------------
// fetch 주입 타입 · 오류
// -----------------------------------------------------------------------------

export interface SupabaseFetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type SupabaseFetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<SupabaseFetchResponse>;

export type StoreLogger = (level: 'info' | 'warn' | 'error', message: string, detail?: unknown) => void;

export class SupabaseStoreError extends Error {
  readonly status: number;
  readonly detail: unknown;

  constructor(message: string, status: number, detail?: unknown) {
    super(message);
    this.name = 'SupabaseStoreError';
    this.status = status;
    this.detail = detail;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Postgres uuid 컬럼에 넣을 수 있는 값인지 (로컬 게스트 ID `guest_...`는 false) */
export function isUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function errorMessageFrom(body: unknown, status: number, method: string, path: string): string {
  if (body && typeof body === 'object') {
    const b = body as { message?: unknown; error?: unknown; details?: unknown };
    if (typeof b.message === 'string' && b.message.length > 0) return `Supabase ${method} ${path} 실패 (${status}): ${b.message}`;
    if (typeof b.error === 'string' && b.error.length > 0) return `Supabase ${method} ${path} 실패 (${status}): ${b.error}`;
    if (typeof b.details === 'string' && b.details.length > 0) return `Supabase ${method} ${path} 실패 (${status}): ${b.details}`;
  }
  return `Supabase ${method} ${path} 실패 (HTTP ${status})`;
}

// -----------------------------------------------------------------------------
// PostgREST 클라이언트 (service role)
// -----------------------------------------------------------------------------

export interface SupabaseRestClientOptions {
  /** 프로젝트 URL (예: https://xxxx.supabase.co) */
  url: string;
  /** service role key — 서버 전용, 클라이언트에 노출 금지 */
  serviceRoleKey: string;
  fetchImpl?: SupabaseFetchLike;
}

export class SupabaseRestClient {
  /** 예: https://xxxx.supabase.co/rest/v1 */
  readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: SupabaseFetchLike;

  constructor(options: SupabaseRestClientOptions) {
    const url = options.url.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/i.test(url)) {
      throw new Error(`Supabase URL이 올바르지 않습니다: ${options.url}`);
    }
    const key = options.serviceRoleKey.trim();
    if (key.length === 0) throw new Error('SUPABASE_SERVICE_ROLE_KEY가 비어 있습니다.');
    this.baseUrl = `${url}/rest/v1`;
    this.serviceRoleKey = key;
    this.fetchImpl = options.fetchImpl ?? (fetch as unknown as SupabaseFetchLike);
  }

  /** service role 인증 헤더 (apikey + Authorization Bearer) */
  headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      apikey: this.serviceRoleKey,
      authorization: `Bearer ${this.serviceRoleKey}`,
      accept: 'application/json',
      ...extra,
    };
  }

  async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    options: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<T> {
    const hasBody = options.body !== undefined;
    const headers = this.headers({
      ...(hasBody ? { 'content-type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    });
    let response: SupabaseFetchResponse;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
      });
    } catch (error) {
      throw new SupabaseStoreError(
        `Supabase 요청 실패 (${method} ${path}): 네트워크 오류 — ${error instanceof Error ? error.message : String(error)}`,
        0,
        error,
      );
    }
    let parsed: unknown = null;
    try {
      parsed = await response.json();
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      throw new SupabaseStoreError(errorMessageFrom(parsed, response.status, method, path), response.status, parsed);
    }
    return parsed as T;
  }

  /** PostgREST RPC — POST /rpc/{fn} */
  rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    return this.request<T>('POST', `/rpc/${fn}`, { body: args });
  }

  /** 테이블 조회 — GET /{table}?{query} (예: select=id,nickname&limit=100) */
  select<T>(table: string, query: string): Promise<T> {
    return this.request<T>('GET', `/${table}?${query}`);
  }

  /** upsert — POST /{table}?on_conflict=... (Prefer: resolution=merge-duplicates) */
  upsert<T = unknown>(table: string, rows: unknown, onConflict?: string): Promise<T> {
    const query = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : '';
    return this.request<T>('POST', `/${table}${query}`, {
      body: rows,
      headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
    });
  }
}

// -----------------------------------------------------------------------------
// SupabaseMatchStore
// -----------------------------------------------------------------------------

export interface SupabaseMatchStoreOptions {
  url: string;
  serviceRoleKey: string;
  fetchImpl?: SupabaseFetchLike;
  logger?: StoreLogger;
  now?: () => number;
}

interface LeaderboardRpcRow {
  profile_id?: unknown;
  nickname?: unknown;
  mmr?: unknown;
  games_played?: unknown;
  wins?: unknown;
  peak_mmr?: unknown;
}

interface RatingTableRow {
  profile_id?: unknown;
  mmr?: unknown;
  games_played?: unknown;
  wins?: unknown;
  peak_mmr?: unknown;
  updated_at?: unknown;
}

interface ProfileTableRow {
  id?: unknown;
  nickname?: unknown;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export class SupabaseMatchStore extends InMemoryMatchStore {
  override readonly kind = 'supabase' as const;

  readonly client: SupabaseRestClient;
  private readonly logger: StoreLogger;
  private readonly now: () => number;
  private readonly nicknames = new Map<string, string>();
  /** 직렬화된 비동기 쓰기 큐 (성공·실패와 무관하게 다음 작업이 이어진다) */
  private pending: Promise<void> = Promise.resolve();
  private lastWriteError: Error | null = null;

  constructor(options: SupabaseMatchStoreOptions) {
    super();
    this.client = new SupabaseRestClient({
      url: options.url,
      serviceRoleKey: options.serviceRoleKey,
      fetchImpl: options.fetchImpl,
    });
    this.logger = options.logger ?? (() => undefined);
    this.now = options.now ?? (() => Date.now());
  }

  // ---------------------------------------------------------------------------
  // 초기 적재 · 대기열
  // ---------------------------------------------------------------------------

  /** 기동 시 1회: 레이팅·닉네임 캐시를 Supabase에서 적재한다 */
  async initialize(): Promise<void> {
    const [ratings, profiles] = await Promise.all([
      this.client.select<RatingTableRow[]>(
        'ratings',
        'select=profile_id,mmr,games_played,wins,peak_mmr,updated_at&limit=10000',
      ),
      this.client.select<ProfileTableRow[]>('profiles', 'select=id,nickname&deleted_at=is.null&limit=10000'),
    ]);
    if (Array.isArray(profiles)) {
      for (const profile of profiles) {
        if (typeof profile.id === 'string' && typeof profile.nickname === 'string') {
          this.nicknames.set(profile.id, profile.nickname);
        }
      }
    }
    if (Array.isArray(ratings)) {
      for (const row of ratings) {
        if (typeof row.profile_id !== 'string') continue;
        this.snapshot.ratings[row.profile_id] = {
          profileId: row.profile_id,
          mmr: numberOr(row.mmr, INITIAL_RATING),
          gamesPlayed: numberOr(row.games_played, 0),
          wins: numberOr(row.wins, 0),
          peakMmr: numberOr(row.peak_mmr, INITIAL_RATING),
          updatedAt: typeof row.updated_at === 'string' ? row.updated_at : new Date(0).toISOString(),
        };
      }
    }
    this.logger(
      'info',
      `supabase store 초기화: 레이팅 ${Object.keys(this.snapshot.ratings).length}건, 프로필 ${this.nicknames.size}건`,
    );
  }

  /** 대기 중인 원격 쓰기 완료 대기. 마지막 쓰기가 실패했으면 1회 오류를 던진다 */
  async flush(): Promise<void> {
    await this.pending;
    const error = this.lastWriteError;
    this.lastWriteError = null;
    if (error) throw error;
  }

  private enqueue(label: string, task: () => Promise<void>): void {
    this.pending = this.pending.then(task).catch((error: unknown) => {
      this.logger('error', `supabase store write 실패 (${label})`, error);
      this.lastWriteError = error instanceof Error ? error : new Error(String(error));
    });
  }

  // ---------------------------------------------------------------------------
  // MatchStore 구현
  // ---------------------------------------------------------------------------

  /** 리더보드는 캐시 + 닉네임 맵에서 즉시 반환 (원격 최신값은 fetchLeaderboard가 담당) */
  override getLeaderboard(limit = 50): LeaderboardRow[] {
    return super.getLeaderboard(limit).map((row) => ({
      ...row,
      nickname: this.nicknames.get(row.profileId) ?? null,
    }));
  }

  /** get_leaderboard RPC — 닉네임 포함 최신 리더보드 */
  async fetchLeaderboard(limit = 50): Promise<LeaderboardRow[]> {
    const rows = await this.client.rpc<LeaderboardRpcRow[]>('get_leaderboard', { p_limit: limit });
    if (!Array.isArray(rows)) return [];
    const result: LeaderboardRow[] = [];
    for (const row of rows) {
      if (!row || typeof row.profile_id !== 'string') continue;
      const nickname = typeof row.nickname === 'string' && row.nickname.length > 0 ? row.nickname : null;
      if (nickname) this.nicknames.set(row.profile_id, nickname);
      result.push({
        profileId: row.profile_id,
        nickname,
        mmr: numberOr(row.mmr, INITIAL_RATING),
        gamesPlayed: numberOr(row.games_played, 0),
        wins: numberOr(row.wins, 0),
        peakMmr: numberOr(row.peak_mmr, INITIAL_RATING),
      });
    }
    return result;
  }

  override saveRating(rating: RatingRecord): void {
    super.saveRating(rating);
    if (!isUuid(rating.profileId)) {
      // 로컬 게스트(tf1)는 UUID가 아니라 ratings.profile_id(uuid)에 저장할 수 없다 — 프로세스 메모리에만 유지
      return;
    }
    const row = {
      profile_id: rating.profileId,
      mmr: rating.mmr,
      games_played: rating.gamesPlayed,
      wins: rating.wins,
      peak_mmr: rating.peakMmr,
      updated_at: rating.updatedAt,
    };
    this.enqueue('ratings.upsert', () => this.client.upsert('ratings', row, 'profile_id').then(() => undefined));
  }

  override saveMatch(match: MatchRecord): void {
    const wasFinalized = this.snapshot.matches[match.id]?.finalizedAt != null;
    super.saveMatch(match);
    if (wasFinalized) return; // 이미 정산된 매치는 덮어쓰지 않는다 (finalize_match RPC가 최종 기록)
    this.enqueue('matches.upsert', () => this.pushMatch(match));
  }

  override finalizeMatch(settlement: FinalizeSettlement): FinalizeOutcome {
    const outcome = super.finalizeMatch(settlement);
    if (!outcome.alreadyFinalized) {
      this.enqueue('rpc.finalize_match', () => this.pushFinalize(outcome.settlement));
    }
    return outcome;
  }

  /**
   * 계정 삭제 — 대기 중인 쓰기가 끝난 뒤 delete_account RPC로 DB를 정리하고 로컬 캐시도 같은 규칙으로 정리한다.
   * 로컬 게스트(UUID 아님)는 원격 계정이 없으므로 캐시만 정리한다.
   */
  override async deleteAccount(profileId: string): Promise<AccountDeletionResult> {
    await this.pending;
    let deletedAt = new Date(this.now()).toISOString();
    if (isUuid(profileId)) {
      const result = await this.client.rpc<{ deleted?: unknown; profile_id?: unknown; deleted_at?: unknown }>(
        'delete_account',
        { p_profile_id: profileId },
      );
      if (result && typeof result.deleted_at === 'string') deletedAt = result.deleted_at;
    } else {
      this.logger('info', 'delete_account: 로컬 게스트(UUID 아님) — 원격 계정 없음, 캐시만 정리');
    }
    const anonymizedMatches = scrubProfileFromSnapshot(this.snapshot, profileId);
    this.nicknames.delete(profileId);
    return { deleted: true, profileId, deletedAt, anonymizedMatches };
  }

  // ---------------------------------------------------------------------------
  // 원격 쓰기 매핑 (snake_case ↔ 도메인 타입)
  // ---------------------------------------------------------------------------

  private async pushMatch(match: MatchRecord): Promise<void> {
    await this.client.upsert(
      'matches',
      {
        id: match.id,
        mode: match.mode,
        ruleset_version: match.rulesetVersion,
        status: match.status,
        winner_team: match.winnerTeam,
        score_team0: match.scoreTeam0,
        score_team1: match.scoreTeam1,
        rounds_played: match.roundsPlayed,
        is_bot_match: match.isBotMatch,
        seed_hash: match.seedHash,
        started_at: match.startedAt,
        ended_at: match.endedAt,
        finalized_at: match.finalizedAt,
      },
      'id',
    );
    if (match.players.length === 0) return;
    await this.client.upsert(
      'match_players',
      match.players.map((player) => ({
        match_id: match.id,
        seat: player.seat,
        profile_id: isUuid(player.profileId) ? player.profileId : null,
        nickname: player.nickname,
        is_bot: player.isBot,
        abandoned: player.abandoned,
        mmr_before: player.mmrBefore,
        mmr_after: player.mmrAfter,
        mmr_delta: player.mmrDelta,
      })),
      'match_id,seat',
    );
  }

  private async pushFinalize(settlement: FinalizeSettlement): Promise<void> {
    const winnerTeam = settlement.winnerTeam;
    const players = settlement.players.map((player) => ({
      seat: player.seat,
      profile_id: isUuid(player.profileId) ? player.profileId : null,
      nickname: player.nickname,
      is_bot: player.isBot,
      abandoned: player.abandoned,
      mmr_before: player.mmrBefore,
      mmr_after: player.mmrAfter,
      mmr_delta: player.mmrDelta,
    }));
    // p_events[].won 은 ratings.wins 증가 판정에 쓰인다 (탈주자는 승리여도 패배 처리)
    const events = settlement.events
      .filter((event) => isUuid(event.profileId))
      .map((event) => {
        const player = settlement.players.find((p) => p.profileId === event.profileId);
        const won = winnerTeam !== null && player !== undefined && !player.abandoned && player.seat % 2 === winnerTeam;
        return {
          profile_id: event.profileId,
          mmr_before: event.mmrBefore,
          mmr_after: event.mmrAfter,
          delta: event.delta,
          won,
        };
      });

    const result = await this.client.rpc<{ already_finalized?: unknown; finalized_at?: unknown }>('finalize_match', {
      p_match_id: settlement.matchId,
      p_mode: settlement.mode,
      p_ruleset_version: settlement.rulesetVersion,
      p_winner_team: settlement.winnerTeam,
      p_score_team0: settlement.scoreTeam0,
      p_score_team1: settlement.scoreTeam1,
      p_rounds_played: settlement.roundsPlayed,
      p_is_bot_match: settlement.isBotMatch,
      p_seed_hash: settlement.seedHash,
      p_started_at: settlement.startedAt,
      p_ended_at: settlement.endedAt,
      p_players: players,
      p_events: events,
    });
    if (result && result.already_finalized === true) {
      this.logger(
        'warn',
        `finalize_match: ${settlement.matchId} 는 DB에서 이미 정산됨 — 로컬 정산 결과를 유지합니다(다중 인스턴스 동시 정산 주의)`,
      );
    }
  }
}
