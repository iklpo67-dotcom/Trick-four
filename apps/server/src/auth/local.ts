/**
 * 로컬/개발용 세션 제공자 (HMAC 서명 토큰)
 *
 * 외부 인증 서비스 없이도 게스트/개발 사용자 세션을 발급·검증한다.
 * 토큰 형식: tf1.<base64url(payload)>.<base64url(HMAC-SHA256)>
 * payload: { sub, nick, guest, iat }
 */

import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { type IssuedSession, type SessionProvider, type SessionUser, defaultGuestNickname, sanitizeNickname } from './types.js';

const PREFIX = 'tf1';

interface LocalTokenPayload {
  sub: string;
  nick: string;
  guest: boolean;
  iat: number;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

export class LocalSessionProvider implements SessionProvider {
  constructor(private readonly secret: string) {
    if (!secret || secret.length < 8) {
      throw new Error('SESSION_SECRET은 8자 이상이어야 합니다.');
    }
  }

  issueGuest(nickname?: string): IssuedSession {
    const userId = `guest_${randomBytes(6).toString('hex')}`;
    const nick = sanitizeNickname(nickname) ?? defaultGuestNickname(randomInt);
    return this.issueUser(userId, nick, true);
  }

  issueUser(userId: string, nickname: string, isGuest = false): IssuedSession {
    if (!userId || userId.length > 64) throw new Error('잘못된 userId입니다.');
    const nick = sanitizeNickname(nickname) ?? defaultGuestNickname(randomInt);
    const payload: LocalTokenPayload = { sub: userId, nick, guest: isGuest, iat: Date.now() };
    const body = b64url(JSON.stringify(payload));
    const signature = this.sign(body);
    return {
      token: `${PREFIX}.${body}.${signature}`,
      user: { userId, nickname: nick, isGuest, provider: 'local' },
    };
  }

  verify(token: string): SessionUser | null {
    if (typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== PREFIX) return null;
    const [, body, signature] = parts as [string, string, string];
    const expected = this.sign(body);
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<LocalTokenPayload>;
      if (typeof payload.sub !== 'string' || typeof payload.nick !== 'string') return null;
      return {
        userId: payload.sub,
        nickname: payload.nick,
        isGuest: payload.guest === true,
        provider: 'local',
      };
    } catch {
      return null;
    }
  }

  private sign(body: string): string {
    return createHmac('sha256', this.secret).update(`${PREFIX}.${body}`).digest('base64url');
  }
}
