/**
 * 서버 설정 — 환경변수를 읽어 기본값과 함께 검증한다.
 * 외부 의존성(zod 등) 없이 가볍게 유지한다.
 */

export interface MatchmakingToleranceConfig {
  base: number;
  growthPerSecond: number;
  max: number;
}

export interface ServerConfig {
  host: string;
  port: number;
  /** 배포 시 공개 주소 (문서/로그용, 예: https://api.trickfour.app) */
  publicUrl: string | null;

  /** 로컬/개발 세션 토큰 서명 비밀값 */
  sessionSecret: string;
  /** Supabase 프로젝트 URL (예: https://xxxx.supabase.co). SERVICE_ROLE_KEY와 함께 있으면 실 DB 저장소 사용 */
  supabaseUrl: string | null;
  /** Supabase service role key — 서버에서만 사용 (REST/RPC 쓰기·계정 삭제). 절대 클라이언트 노출 금지 */
  supabaseServiceRoleKey: string | null;
  /** Supabase 레거시 JWT 시크릿 (HS256 검증). 없으면 Supabase JWT 검증 비활성 */
  supabaseJwtSecret: string | null;
  /** Supabase JWT aud 클레임 기대값 (기본 'authenticated') */
  supabaseJwtAudience: string;
  /** 게스트(익명) 로그인 허용 (기본 true) */
  allowGuests: boolean;

  /** JSON 파일 저장소 경로. null이면 인메모리 저장소 사용 (Supabase 설정이 있으면 Supabase 저장소 우선) */
  matchStorePath: string | null;
  /** 5단계: 클랜·내전 리그 JSON 파일 저장소 경로. null이면 인메모리 관리 */
  clanStorePath: string | null;

  /** 매칭 워커 틱 주기 */
  matchTickMs: number;
  /** 오프턴 폭탄 반응 윈도우 (안내 메시지 기준) */
  bombWindowMs: number;
  /** 턴 제한 시간: 리드 */
  turnTimeLeadMs: number;
  /** 턴 제한 시간: 추종 */
  turnTimeFollowMs: number;
  /** 그랜드 콜 / 교환 / 스몰 콜 결정 제한 시간 */
  callTimeMs: number;
  /** 용 양도 제한 시간 */
  dragonGiftTimeMs: number;
  /** 라운드 종료 후 다음 라운드 자동 시작까지 대기 */
  roundEndDelayMs: number;
  /** 매치 종료 후 결과 화면 유지 시간 (이후 방 정리) */
  endedRoomTtlMs: number;
  /** 봇 액션 간 지연 (연출/부하 조절) */
  botMoveDelayMs: number;
  /** 연결 끊김 후 AI 봇 대리 전환까지의 유예 */
  disconnectGraceMs: number;
  /** 매치 내 턴 타임아웃 누적 몇 회부터 봇 대리로 전환할지 */
  botTakeoverAfterTimeouts: number;
  /** 매칭 큐에서 연결이 끊긴 참가자를 자동 제거하기까지의 유예 */
  queueDisconnectGraceMs: number;
  /** 일반전(캐주얼): 대기 시간 초과 시 AI 봇 자동 충원 기준 (기본 ON) */
  botFillCasualMs: number;
  /** 랭크전: 봇 충원 옵트인 시 기준 (기본 OFF) */
  botFillRankedMs: number;
  /** 랭크 매칭 허용 폭 (대기 시간에 따라 확대) */
  tolerance: MatchmakingToleranceConfig;

  /** WebSocket 하트비트 */
  heartbeatIntervalMs: number;
  heartbeatTimeoutMs: number;

  /** 매치 목표 점수 (기본 1000; 개발/테스트에서 낮춰 사용 가능) */
  targetScore: number;
  /** 수신 메시지 최대 크기 (바이트) */
  maxMessageBytes: number;
  /** 연결당 초당 메시지 수 제한 */
  rateLimitPerSecond: number;
}

export const DEFAULT_CONFIG: ServerConfig = {
  host: '0.0.0.0',
  port: 2567,
  publicUrl: null,
  sessionSecret: 'trickfour-dev-session-secret-change-me',
  supabaseUrl: null,
  supabaseServiceRoleKey: null,
  supabaseJwtSecret: null,
  supabaseJwtAudience: 'authenticated',
  allowGuests: true,
  matchStorePath: null,
  clanStorePath: null,
  matchTickMs: 1000,
  bombWindowMs: 2000,
  turnTimeLeadMs: 25_000,
  turnTimeFollowMs: 20_000,
  callTimeMs: 20_000,
  dragonGiftTimeMs: 15_000,
  roundEndDelayMs: 6_000,
  endedRoomTtlMs: 300_000,
  botMoveDelayMs: 600,
  disconnectGraceMs: 30_000,
  botTakeoverAfterTimeouts: 2,
  queueDisconnectGraceMs: 30_000,
  botFillCasualMs: 20_000,
  botFillRankedMs: 60_000,
  tolerance: { base: 100, growthPerSecond: 10, max: 600 },
  heartbeatIntervalMs: 5_000,
  heartbeatTimeoutMs: 15_000,
  targetScore: 1000,
  maxMessageBytes: 16 * 1024,
  rateLimitPerSecond: 40,
};

function readInt(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    throw new Error(`환경변수 ${key}는 0 이상의 정수여야 합니다 (현재: ${raw})`);
  }
  return value;
}

function readBool(env: NodeJS.ProcessEnv, key: string, fallback: boolean): boolean {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  const normalized = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  throw new Error(`환경변수 ${key}는 true/false여야 합니다 (현재: ${raw})`);
}

function readOptional(env: NodeJS.ProcessEnv, key: string): string | null {
  const raw = env[key];
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const port = readInt(env, 'PORT', DEFAULT_CONFIG.port);
  if (port > 65535) throw new Error(`PORT는 65535 이하여야 합니다 (현재: ${port})`);
  const supabaseUrl = readOptional(env, 'SUPABASE_URL');
  if (supabaseUrl !== null && !/^https?:\/\/[^\s/]+/i.test(supabaseUrl)) {
    throw new Error(`환경변수 SUPABASE_URL은 http(s)://로 시작하는 주소여야 합니다 (현재: ${supabaseUrl})`);
  }
  return {
    host: env.HOST?.trim() || DEFAULT_CONFIG.host,
    port,
    publicUrl: readOptional(env, 'PUBLIC_URL'),
    sessionSecret: readOptional(env, 'SESSION_SECRET') ?? DEFAULT_CONFIG.sessionSecret,
    supabaseUrl,
    supabaseServiceRoleKey: readOptional(env, 'SUPABASE_SERVICE_ROLE_KEY'),
    supabaseJwtSecret: readOptional(env, 'SUPABASE_JWT_SECRET'),
    supabaseJwtAudience: readOptional(env, 'SUPABASE_JWT_AUDIENCE') ?? DEFAULT_CONFIG.supabaseJwtAudience,
    allowGuests: readBool(env, 'ALLOW_GUESTS', DEFAULT_CONFIG.allowGuests),
    matchStorePath: readOptional(env, 'MATCH_STORE_PATH'),
    clanStorePath: readOptional(env, 'CLAN_STORE_PATH'),
    matchTickMs: readInt(env, 'MATCH_TICK_MS', DEFAULT_CONFIG.matchTickMs),
    bombWindowMs: readInt(env, 'BOMB_WINDOW_MS', DEFAULT_CONFIG.bombWindowMs),
    turnTimeLeadMs: readInt(env, 'TURN_TIME_LEAD_MS', DEFAULT_CONFIG.turnTimeLeadMs),
    turnTimeFollowMs: readInt(env, 'TURN_TIME_FOLLOW_MS', DEFAULT_CONFIG.turnTimeFollowMs),
    callTimeMs: readInt(env, 'CALL_TIME_MS', DEFAULT_CONFIG.callTimeMs),
    dragonGiftTimeMs: readInt(env, 'DRAGON_GIFT_TIME_MS', DEFAULT_CONFIG.dragonGiftTimeMs),
    roundEndDelayMs: readInt(env, 'ROUND_END_DELAY_MS', DEFAULT_CONFIG.roundEndDelayMs),
    endedRoomTtlMs: readInt(env, 'ENDED_ROOM_TTL_MS', DEFAULT_CONFIG.endedRoomTtlMs),
    botMoveDelayMs: readInt(env, 'BOT_MOVE_DELAY_MS', DEFAULT_CONFIG.botMoveDelayMs),
    disconnectGraceMs: readInt(env, 'DISCONNECT_GRACE_MS', DEFAULT_CONFIG.disconnectGraceMs),
    botTakeoverAfterTimeouts: readInt(
      env,
      'BOT_TAKEOVER_AFTER_TIMEOUTS',
      DEFAULT_CONFIG.botTakeoverAfterTimeouts,
    ),
    queueDisconnectGraceMs: readInt(env, 'QUEUE_DISCONNECT_GRACE_MS', DEFAULT_CONFIG.queueDisconnectGraceMs),
    botFillCasualMs: readInt(env, 'BOT_FILL_CASUAL_MS', DEFAULT_CONFIG.botFillCasualMs),
    botFillRankedMs: readInt(env, 'BOT_FILL_RANKED_MS', DEFAULT_CONFIG.botFillRankedMs),
    tolerance: {
      base: readInt(env, 'MATCH_TOLERANCE_BASE', DEFAULT_CONFIG.tolerance.base),
      growthPerSecond: readInt(env, 'MATCH_TOLERANCE_GROWTH', DEFAULT_CONFIG.tolerance.growthPerSecond),
      max: readInt(env, 'MATCH_TOLERANCE_MAX', DEFAULT_CONFIG.tolerance.max),
    },
    heartbeatIntervalMs: readInt(env, 'HEARTBEAT_INTERVAL_MS', DEFAULT_CONFIG.heartbeatIntervalMs),
    heartbeatTimeoutMs: readInt(env, 'HEARTBEAT_TIMEOUT_MS', DEFAULT_CONFIG.heartbeatTimeoutMs),
    targetScore: readInt(env, 'TARGET_SCORE', DEFAULT_CONFIG.targetScore),
    maxMessageBytes: readInt(env, 'MAX_MESSAGE_BYTES', DEFAULT_CONFIG.maxMessageBytes),
    rateLimitPerSecond: readInt(env, 'RATE_LIMIT_PER_SECOND', DEFAULT_CONFIG.rateLimitPerSecond),
  };
}

export function resolveConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const merged: ServerConfig = { ...DEFAULT_CONFIG, ...overrides };
  merged.tolerance = { ...DEFAULT_CONFIG.tolerance, ...(overrides.tolerance ?? {}) };
  return merged;
}
