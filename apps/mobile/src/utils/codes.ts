/** 식별자 · 초대 코드 유틸 (순수 함수 — 단위 테스트 대상) */

type CryptoLike = { randomUUID?: () => string };

function randomHex(bytes: number): string {
  let out = '';
  for (let i = 0; i < bytes; i += 1) out += Math.floor(Math.random() * 256).toString(16).padStart(2, '0');
  return out;
}

/**
 * 액션 멱등 ID (UUID v4 형식).
 * Hermes/RN에는 crypto.randomUUID가 없을 수 있어 안전한 fallback을 둔다.
 * (서버는 actionId를 최근 512개 기억해 중복 전송만 거부하므로 충돌만 피하면 된다)
 */
export function newActionId(): string {
  const maybeCrypto = (globalThis as { crypto?: CryptoLike }).crypto;
  if (maybeCrypto && typeof maybeCrypto.randomUUID === 'function') {
    try {
      return maybeCrypto.randomUUID();
    } catch {
      /* fallthrough */
    }
  }
  const hex = randomHex(16);
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  const version = ((parseInt(hex.slice(12, 14), 16) & 0x0f) | 0x40).toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${version}${hex.slice(14, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

/** 초대 코드 정규화: 공백/하이픈 제거 + 대문자 */
export function normalizeInviteCode(input: string): string {
  return input.replace(/[\s-]+/g, '').toUpperCase();
}

/** 6자리 영문 대문자/숫자 초대 코드인지 (서버는 trim+uppercase 후 조회) */
export function isValidInviteCode(input: string): boolean {
  return /^[A-Z0-9]{6}$/.test(normalizeInviteCode(input));
}

/** requestId 등 짧은 요청 식별자 */
export function newRequestId(): string {
  return `req_${Date.now().toString(36)}_${randomHex(4)}`;
}
