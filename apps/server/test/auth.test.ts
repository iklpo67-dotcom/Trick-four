import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LocalSessionProvider } from '../src/auth/local';
import { SupabaseJwtVerifier } from '../src/auth/supabaseJwt';
import { SessionService } from '../src/auth/session';
import { sanitizeNickname } from '../src/auth/types';

function b64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function signJwt(
  payload: Record<string, unknown>,
  secret: string,
  header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' },
): string {
  const h = b64url(JSON.stringify(header));
  const p = b64url(JSON.stringify(payload));
  const sig = createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url');
  return `${h}.${p}.${sig}`;
}

const SECRET = 'test-session-secret-1234';

describe('LocalSessionProvider', () => {
  it('게스트 세션을 발급하고 검증한다 (기본 닉네임: 게스트+4자리)', () => {
    const provider = new LocalSessionProvider(SECRET);
    const issued = provider.issueGuest();
    expect(issued.token.startsWith('tf1.')).toBe(true);
    expect(issued.user.userId.startsWith('guest_')).toBe(true);
    expect(issued.user.nickname).toMatch(/^게스트\d{4}$/);
    expect(issued.user.isGuest).toBe(true);
    expect(provider.verify(issued.token)).toEqual(issued.user);
  });

  it('지정 닉네임과 개발 사용자 세션을 발급한다', () => {
    const provider = new LocalSessionProvider(SECRET);
    const guest = provider.issueGuest('  트릭   포  ');
    expect(guest.user.nickname).toBe('트릭 포');
    const user = provider.issueUser('user-123', '길현');
    expect(user.user.isGuest).toBe(false);
    expect(provider.verify(user.token)?.userId).toBe('user-123');
  });

  it('변조/다른 비밀값으로 서명된 토큰은 거부한다', () => {
    const provider = new LocalSessionProvider(SECRET);
    const other = new LocalSessionProvider('another-secret-9876');
    const issued = provider.issueGuest('테스터');
    expect(provider.verify(`${issued.token}x`)).toBeNull();
    expect(provider.verify(other.issueGuest('테스터').token)).toBeNull();
    expect(provider.verify('not-a-token')).toBeNull();
    const [prefix, body, sig] = issued.token.split('.') as [string, string, string];
    const tampered = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
    tampered.sub = 'guest_hacker';
    expect(provider.verify(`${prefix}.${b64url(JSON.stringify(tampered))}.${sig}`)).toBeNull();
  });

  it('8자 미만 비밀값은 거부한다', () => {
    expect(() => new LocalSessionProvider('short')).toThrow();
  });
});

describe('SupabaseJwtVerifier', () => {
  const now = () => 1_800_000_000_000; // sec 1_800_000_000
  const verifier = new SupabaseJwtVerifier({ secret: 'super-secret', audience: 'authenticated', now });

  it('유효한 HS256 Supabase JWT를 검증하고 사용자 정보를 만든다', () => {
    const token = signJwt(
      {
        sub: '11111111-2222-3333-4444-555555555555',
        aud: 'authenticated',
        exp: 1_800_000_000 + 3600,
        user_metadata: { nickname: '길현' },
      },
      'super-secret',
    );
    const result = verifier.verify(token);
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.user).toEqual({
        userId: '11111111-2222-3333-4444-555555555555',
        nickname: '길현',
        isGuest: false,
        provider: 'supabase',
      });
    }
  });

  it('익명 로그인(is_anonymous)은 게스트로 표시하고 닉네임이 없으면 기본값을 쓴다', () => {
    const token = signJwt(
      { sub: 'anon-1234-5678', aud: 'authenticated', exp: 1_800_000_000 + 60, is_anonymous: true },
      'super-secret',
    );
    const result = verifier.verify(token);
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.user.isGuest).toBe(true);
      expect(result.user.nickname).toBe('플레이어-anon');
    }
  });

  it('만료·서명 오류·audience 불일치·지원하지 않는 알고리즘을 거부한다', () => {
    const expired = signJwt(
      { sub: 'u1', aud: 'authenticated', exp: 1_800_000_000 - 1 },
      'super-secret',
    );
    const expiredResult = verifier.verify(expired);
    expect(expiredResult.valid).toBe(false);
    if (!expiredResult.valid) expect(expiredResult.code).toBe('TOKEN_EXPIRED');

    const wrongSecret = signJwt({ sub: 'u1', aud: 'authenticated', exp: 1_800_000_000 + 60 }, 'other');
    const wrongResult = verifier.verify(wrongSecret);
    expect(wrongResult.valid).toBe(false);
    if (!wrongResult.valid) expect(wrongResult.code).toBe('INVALID_TOKEN');

    const wrongAud = signJwt({ sub: 'u1', aud: 'anon', exp: 1_800_000_000 + 60 }, 'super-secret');
    const audResult = verifier.verify(wrongAud);
    expect(audResult.valid).toBe(false);
    if (!audResult.valid) expect(audResult.code).toBe('INVALID_AUDIENCE');

    const rs256 = signJwt(
      { sub: 'u1', aud: 'authenticated', exp: 1_800_000_000 + 60 },
      'super-secret',
      { alg: 'RS256', typ: 'JWT' },
    );
    const algResult = verifier.verify(rs256);
    expect(algResult.valid).toBe(false);
    if (!algResult.valid) expect(algResult.code).toBe('UNSUPPORTED_ALG');

    expect(verifier.verify('garbage').valid).toBe(false);
  });

  it('시크릿이 없으면 NOT_CONFIGURED를 돌려준다', () => {
    const disabled = new SupabaseJwtVerifier({ secret: null, now });
    expect(disabled.configured).toBe(false);
    const result = disabled.verify('a.b.c');
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.code).toBe('NOT_CONFIGURED');
  });
});

describe('SessionService', () => {
  it('로컬 토큰과 Supabase JWT를 구분하여 인증한다', () => {
    const fixedNow = 1_800_000_000_000;
    const service = new SessionService({
      sessionSecret: SECRET,
      supabaseJwtSecret: 'super-secret',
      now: () => fixedNow,
    });
    const guest = service.issueGuest('손님');
    const localResult = service.authenticate(guest.token);
    expect(localResult.ok).toBe(true);
    if (localResult.ok) expect(localResult.user.nickname).toBe('손님');

    const jwt = signJwt(
      { sub: 'supa-user', aud: 'authenticated', exp: Math.floor(fixedNow / 1000) + 60, user_metadata: { nickname: '슈파' } },
      'super-secret',
    );
    const jwtResult = service.authenticate(jwt);
    expect(jwtResult.ok).toBe(true);
    if (jwtResult.ok) {
      expect(jwtResult.user.provider).toBe('supabase');
      expect(jwtResult.user.userId).toBe('supa-user');
    }

    expect(service.authenticate(null).ok).toBe(false);
    expect(service.authenticate('tf1.bad.token').ok).toBe(false);
  });

  it('게스트 비활성화 시 게스트 발급을 막는다', () => {
    const service = new SessionService({ sessionSecret: SECRET, allowGuests: false });
    expect(() => service.issueGuest()).toThrow();
  });
});

describe('sanitizeNickname', () => {
  it('제어문자를 제거하고 공백을 정리하며 잘못된 입력은 null', () => {
    expect(sanitizeNickname('  배\t길현  ')).toBe('배길현');
    expect(sanitizeNickname('')).toBeNull();
    expect(sanitizeNickname(123)).toBeNull();
    expect(sanitizeNickname('a'.repeat(100))).toBeNull();
    expect(sanitizeNickname('가'.repeat(24))).toHaveLength(24);
  });
});
