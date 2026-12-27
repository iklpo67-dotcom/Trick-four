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
