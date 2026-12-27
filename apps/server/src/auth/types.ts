/** 인증/세션 공통 타입 */

export interface SessionUser {
  userId: string;
  nickname: string;
  isGuest: boolean;
  provider: 'local' | 'supabase';
}

export interface IssuedSession {
  token: string;
  user: SessionUser;
}

export interface SessionProvider {
  issueGuest(nickname?: string): IssuedSession;
  issueUser(userId: string, nickname: string, isGuest?: boolean): IssuedSession;
  verify(token: string): SessionUser | null;
}

/** 닉네임 정규화: 제어문자 제거·공백 정리·2~12자 제한. 부적절하면 null */
export function sanitizeNickname(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const normalized = input.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (normalized.length < 1 || normalized.length > 24) return null;
  return normalized.slice(0, 24);
}

/** 게스트 기본 닉네임: "게스트" + 4자리 숫자 */
export function defaultGuestNickname(randomInt: (max: number) => number): string {
  const digits = String(randomInt(10000)).padStart(4, '0');
  return `게스트${digits}`;
}
