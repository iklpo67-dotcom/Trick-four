/**
 * Supabase Auth JWT 검증 어댑터
 *
 * - Supabase 프로젝트의 JWT 시크릿(HS256, 레거시 anon/service JWT 서명 방식)으로
 *   WebSocket 핸드셰이크에서 받은 액세스 토큰을 검증한다.
 * - `sub`(= auth.users.id)를 사용자 ID로 사용하고, user_metadata에서 닉네임을 꺼낸다.
 * - 익명 로그인(is_anonymous=true)은 게스트로 표시한다.
 * - 비대칭 서명(JWKS) 검증은 같은 인터페이스(verify) 뒤에 추가하면 된다.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { type SessionUser, sanitizeNickname } from './types.js';

export type JwtVerifyFailureCode =
  | 'NOT_CONFIGURED'
  | 'INVALID_TOKEN'
  | 'TOKEN_EXPIRED'
  | 'UNSUPPORTED_ALG'
  | 'INVALID_AUDIENCE';

export type JwtVerifyResult =
  | { valid: true; user: SessionUser }
  | { valid: false; code: JwtVerifyFailureCode; message: string };

export interface SupabaseJwtVerifierOptions {
  /** HS256 서명 검증용 시크릿 (Supabase JWT Secret). null이면 비활성 */
  secret: string | null;
  /** 기대 audience (기본 'authenticated') */
  audience?: string;
  /** 테스트용 시계 */
  now?: () => number;
}

interface JwtPayload {
  sub?: unknown;
  exp?: unknown;
  nbf?: unknown;
  aud?: unknown;
  is_anonymous?: unknown;
  user_metadata?: Record<string, unknown>;
  email?: unknown;
}

function decodeSegment(segment: string): unknown {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

export class SupabaseJwtVerifier {
  private readonly audience: string;
  private readonly now: () => number;

  constructor(private readonly options: SupabaseJwtVerifierOptions) {
    this.audience = options.audience ?? 'authenticated';
    this.now = options.now ?? (() => Date.now());
  }

  get configured(): boolean {
    return typeof this.options.secret === 'string' && this.options.secret.length > 0;
  }

  verify(token: string): JwtVerifyResult {
    if (!this.configured) {
      return { valid: false, code: 'NOT_CONFIGURED', message: 'SUPABASE_JWT_SECRET이 설정되지 않았습니다.' };
    }
    if (typeof token !== 'string') {
      return { valid: false, code: 'INVALID_TOKEN', message: '토큰 형식이 올바르지 않습니다.' };
    }
    const parts = token.split('.');
    if (parts.length !== 3) {
      return { valid: false, code: 'INVALID_TOKEN', message: 'JWT 형식이 올바르지 않습니다.' };
    }
    const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

    let header: { alg?: unknown };
    let payload: JwtPayload;
    try {
      header = decodeSegment(headerPart) as { alg?: unknown };
      payload = decodeSegment(payloadPart) as JwtPayload;
    } catch {
      return { valid: false, code: 'INVALID_TOKEN', message: 'JWT를 해석할 수 없습니다.' };
    }

    if (header.alg !== 'HS256') {
      return { valid: false, code: 'UNSUPPORTED_ALG', message: `지원하지 않는 JWT 알고리즘입니다: ${String(header.alg)}` };
    }

    const expected = createHmac('sha256', this.options.secret as string)
      .update(`${headerPart}.${payloadPart}`)
      .digest();
    let actual: Buffer;
    try {
      actual = Buffer.from(signaturePart, 'base64url');
    } catch {
      return { valid: false, code: 'INVALID_TOKEN', message: '서명을 해석할 수 없습니다.' };
    }
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return { valid: false, code: 'INVALID_TOKEN', message: 'JWT 서명이 유효하지 않습니다.' };
    }

    const nowSec = Math.floor(this.now() / 1000);
    if (typeof payload.exp === 'number' && payload.exp <= nowSec) {
      return { valid: false, code: 'TOKEN_EXPIRED', message: 'JWT가 만료되었습니다.' };
    }
    if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 30) {
      return { valid: false, code: 'INVALID_TOKEN', message: 'JWT가 아직 유효하지 않습니다.' };
    }
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      return { valid: false, code: 'INVALID_TOKEN', message: 'JWT에 sub가 없습니다.' };
    }
    if (this.audience) {
      const aud = payload.aud;
      const audOk =
        typeof aud === 'string' ? aud === this.audience : Array.isArray(aud) && aud.includes(this.audience);
      if (!audOk) {
        return { valid: false, code: 'INVALID_AUDIENCE', message: 'JWT audience가 올바르지 않습니다.' };
      }
    }

    const meta = payload.user_metadata ?? {};
    const rawNick =
      (typeof meta.nickname === 'string' && meta.nickname) ||
      (typeof meta.full_name === 'string' && meta.full_name) ||
      (typeof meta.name === 'string' && meta.name) ||
      null;
    const nickname = sanitizeNickname(rawNick) ?? `플레이어-${payload.sub.slice(0, 4)}`;

    return {
      valid: true,
      user: {
        userId: payload.sub,
        nickname,
        isGuest: payload.is_anonymous === true,
        provider: 'supabase',
      },
    };
  }
}
