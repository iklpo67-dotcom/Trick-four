/**
 * 세션 서비스: 로컬 토큰(tf1.*)과 Supabase JWT(JWT 3단 형식)를 구분해 인증한다.
 */

import { LocalSessionProvider } from './local.js';
import { SupabaseJwtVerifier } from './supabaseJwt.js';
import type { IssuedSession, SessionUser } from './types.js';

export type AuthFailureCode = 'AUTH_REQUIRED' | 'INVALID_TOKEN' | 'GUESTS_DISABLED';

export type AuthenticateResult =
  | { ok: true; user: SessionUser }
  | { ok: false; code: AuthFailureCode; message: string };

export interface SessionServiceOptions {
  sessionSecret: string;
  supabaseJwtSecret?: string | null;
  supabaseJwtAudience?: string;
  allowGuests?: boolean;
  now?: () => number;
}

function looksLikeJwt(token: string): boolean {
  const parts = token.split('.');
  return parts.length === 3 && !token.startsWith('tf1.');
}

export class SessionService {
  readonly allowGuests: boolean;
  private readonly local: LocalSessionProvider;
  private readonly supabase: SupabaseJwtVerifier;

  constructor(options: SessionServiceOptions) {
    this.allowGuests = options.allowGuests !== false;
    this.local = new LocalSessionProvider(options.sessionSecret);
    this.supabase = new SupabaseJwtVerifier({
      secret: options.supabaseJwtSecret ?? null,
      audience: options.supabaseJwtAudience,
      now: options.now,
    });
  }

  /** 게스트(익명) 세션 발급 */
  issueGuest(nickname?: string): IssuedSession {
    if (!this.allowGuests) {
      throw new Error('게스트 로그인이 비활성화되어 있습니다.');
    }
    return this.local.issueGuest(nickname);
  }

  /** 개발/테스트/로컬 계정 세션 발급 */
  issueLocalUser(userId: string, nickname: string, isGuest = false): IssuedSession {
    return this.local.issueUser(userId, nickname, isGuest);
  }

  authenticate(token: string | null | undefined): AuthenticateResult {
    if (token === null || token === undefined || token === '') {
      return { ok: false, code: 'AUTH_REQUIRED', message: '세션 토큰이 필요합니다.' };
    }
    if (looksLikeJwt(token)) {
      const result = this.supabase.verify(token);
      if (result.valid) return { ok: true, user: result.user };
      return { ok: false, code: 'INVALID_TOKEN', message: result.message };
    }
    const user = this.local.verify(token);
    if (user) return { ok: true, user };
    return { ok: false, code: 'INVALID_TOKEN', message: '세션 토큰이 유효하지 않습니다.' };
  }
}
