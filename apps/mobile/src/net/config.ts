/** 서버 주소 정규화 · 접속 URL 계산 (순수 함수 — 단위 테스트 대상) */

/**
 * 사용자가 입력한 서버 주소를 `http(s)://host[:port][/path]` 형태로 정규화한다.
 * ws:// · wss:// 로 입력해도 http(s):// 로 바꿔 저장하고, WS URL은 toWsUrl에서 다시 계산한다.
 */
export function normalizeServerUrl(raw: string): string {
  let value = raw.trim();
  if (value.length === 0) throw new Error('서버 주소를 입력하세요. 예: http://10.0.2.2:2567');

  if (/^ws:\/\//i.test(value)) value = `http://${value.slice(5)}`;
  else if (/^wss:\/\//i.test(value)) value = `https://${value.slice(6)}`;
  else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/^https?:\/\//i.test(value)) {
    throw new Error('http(s) 또는 ws(s) 주소만 사용할 수 있습니다. 예: http://192.168.0.10:2567');
  } else if (!/^https?:\/\//i.test(value)) value = `http://${value}`;

  value = value.replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+(\/[^\s]*)?$/i.test(value)) {
    throw new Error('올바른 서버 주소가 아닙니다. 예: http://192.168.0.10:2567');
  }
  return value;
}

/** HTTP 엔드포인트 URL (예: /auth/guest) */
export function toHttpUrl(serverUrl: string, path: string): string {
  const base = normalizeServerUrl(serverUrl);
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

/** WebSocket URL (`?token=` 쿼리 포함 — 로컬 서버·Supabase JWT 모두 지원) */
export function toWsUrl(serverUrl: string, token: string): string {
  const base = normalizeServerUrl(serverUrl);
  const wsBase = base.startsWith('https://') ? `wss://${base.slice(8)}` : `ws://${base.slice(7)}`;
  return `${wsBase}/ws?token=${encodeURIComponent(token)}`;
}

/** 화면 표시용 WS 주소 (토큰은 가림) */
export function maskedWsUrl(serverUrl: string): string {
  try {
    const base = normalizeServerUrl(serverUrl);
    const wsBase = base.startsWith('https://') ? `wss://${base.slice(8)}` : `ws://${base.slice(7)}`;
    return `${wsBase}/ws?token=•••`;
  } catch {
    return '—';
  }
}

/**
 * 플랫폼별 기본 서버 주소.
 * - EXPO_PUBLIC_SERVER_URL(빌드 환경변수)이 있으면 그것을 우선 사용한다 (운영 URL 전환 — docs/DEPLOY.md)
 * - Android 에뮬레이터: 호스트 PC의 localhost는 10.0.2.2
 * - iOS 시뮬레이터 / 웹: localhost
 * - 실기기(Expo Go): PC의 LAN IP (예: http://192.168.0.10:2567)를 설정 화면에서 입력
 */
export function defaultServerUrl(platformOS: string, configuredUrl?: string | null): string {
  if (configuredUrl !== undefined && configuredUrl !== null && configuredUrl.trim().length > 0) {
    try {
      return normalizeServerUrl(configuredUrl);
    } catch {
      // 잘못된 환경변수는 무시하고 플랫폼 기본값을 사용한다
    }
  }
  return platformOS === 'android' ? 'http://10.0.2.2:2567' : 'http://localhost:2567';
}

/** 빌드 시 주입되는 운영 서버 주소 (Expo: EXPO_PUBLIC_ 접두사 환경변수는 번들에 인라인된다) */
export function configuredServerUrl(): string | null {
  // Expo/Metro 가 번들 시점에 `process.env.EXPO_PUBLIC_SERVER_URL` 리터럴을 치환한다.
  const value = typeof process !== 'undefined' ? process.env?.EXPO_PUBLIC_SERVER_URL : undefined;
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/** 웹 배포판에서 온라인 서버가 아직 연결되지 않았을 때의 공통 안내 */
export const WEB_PRACTICE_NOTICE =
  '온라인 멀티플레이는 서버 주소를 연결한 뒤 이용할 수 있어요. 지금은 “혼자 연습(AI 3명)”으로 바로 플레이할 수 있습니다.';

/** 서버 미설정 웹 배포판의 리더보드 안내 */
export const WEB_LEADERBOARD_NOTICE = '온라인 랭킹은 서버 주소를 연결한 뒤 이용할 수 있어요.';

/** 서버 주소가 설정되어 있는지 (빈 문자열 = 미설정) */
export function hasServerUrl(serverUrl: string | null | undefined): boolean {
  return typeof serverUrl === 'string' && serverUrl.trim().length > 0;
}

/**
 * 로컬 개발 호스트인지 판별한다.
 * localhost/127.0.0.1/::1/0.0.0.0/.local(개발 PC)만 true — Vercel·Cloudflare·Netlify 같은 배포 도메인은 false.
 */
export function isLocalDevHostname(hostname: string | null | undefined): boolean {
  if (!hostname) return true;
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (host.length === 0) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '0.0.0.0' || host === '10.0.2.2') return true;
  if (host.startsWith('127.')) return true;
  if (host.endsWith('.local')) return true;
  return false;
}

/** 웹에서 현재 접속 중인 호스트 이름 (SSR·단위 테스트 환경에서는 null) */
export function currentWebHostname(): string | null {
  try {
    const loc = (globalThis as { location?: { hostname?: string } }).location;
    return typeof loc?.hostname === 'string' ? loc.hostname : null;
  } catch {
    return null;
  }
}

/**
 * 앱 시작 시 초기 서버 주소.
 * - 빌드 환경변수(EXPO_PUBLIC_SERVER_URL)가 있으면 항상 우선한다.
 * - 웹을 localhost가 아닌 배포 도메인에서 열었고 환경변수도 없으면 ''(서버 미설정)로 두어,
 *   홈 화면이 localhost:2567 연결 실패 대신 “혼자 연습(AI 3명) 바로 가능 + 온라인은 서버 연결 후” 안내를 보여 준다.
 * - 그 외에는 플랫폼 기본값(Android 에뮬레이터 10.0.2.2 / iOS·웹 localhost).
 */
export function initialServerUrl(
  platformOS: string,
  configuredUrl?: string | null,
  hostname?: string | null,
): string {
  if (configuredUrl !== undefined && configuredUrl !== null && configuredUrl.trim().length > 0) {
    return defaultServerUrl(platformOS, configuredUrl);
  }
  if (platformOS === 'web' && hostname !== undefined && hostname !== null && !isLocalDevHostname(hostname)) {
    return '';
  }
  return defaultServerUrl(platformOS, null);
}
