import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import { LegalDocumentBody } from '../src/components/LegalSheet';
import { LEGAL_DOCUMENTS, LEGAL_DOCUMENT_ORDER } from '../src/legal/documents';
import { configuredServerUrl, defaultServerUrl } from '../src/net/config';
import { type FetchLike, fetchLeaderboard, requestAccountDeletion, AccountDeleteError } from '../src/net/session';
import { leaderboardDisplayName, shortId } from '../src/utils/format';

function mockFetch(handler: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
  ok: boolean;
  status: number;
  body: unknown;
}): { fetchImpl: FetchLike; calls: { url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }[] } {
  const calls: { url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const result = handler(url, init);
    return { ok: result.ok, status: result.status, json: async () => result.body };
  };
  return { fetchImpl, calls };
}

describe('리더보드 닉네임 표시', () => {
  it('fetchLeaderboard는 nickname이 있으면 포함하고, 없으면 기존 행 모양을 유지한다', async () => {
    const { fetchImpl } = mockFetch(() => ({
      ok: true,
      status: 200,
      body: {
        leaderboard: [
          { profileId: 'p1', nickname: '길현', mmr: 1350, gamesPlayed: 12, wins: 7, peakMmr: 1400 },
          { profileId: 'p2', nickname: null, mmr: 1200, gamesPlayed: 1, wins: 0, peakMmr: 1200 },
          { profileId: 'p3', nickname: '   ', mmr: 1100 },
          { profileId: 'p4', mmr: 1000 },
        ],
      },
    }));
    const rows = await fetchLeaderboard('http://localhost:2567', 20, fetchImpl);
    expect(rows).toEqual([
      { profileId: 'p1', nickname: '길현', mmr: 1350, gamesPlayed: 12, wins: 7, peakMmr: 1400 },
      { profileId: 'p2', mmr: 1200, gamesPlayed: 1, wins: 0, peakMmr: 1200 },
      { profileId: 'p3', mmr: 1100, gamesPlayed: 0, wins: 0, peakMmr: 0 },
      { profileId: 'p4', mmr: 1000, gamesPlayed: 0, wins: 0, peakMmr: 0 },
    ]);
    expect('nickname' in rows[1]!).toBe(false);
  });

  it('leaderboardDisplayName: 닉네임 우선, 없으면 profileId 축약 fallback', () => {
    expect(leaderboardDisplayName({ profileId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', nickname: '달별' })).toBe('달별');
    expect(leaderboardDisplayName({ profileId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', nickname: '  ' })).toBe(
      shortId('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 8, 4),
    );
    expect(leaderboardDisplayName({ profileId: 'guest_1234567890abcdef', nickname: null })).toBe('guest_12…cdef');
    expect(leaderboardDisplayName({ profileId: 'short' })).toBe('short');
  });
});

describe('DELETE /account (모바일 HTTP 클라이언트)', () => {
  it('Bearer 토큰과 함께 DELETE /account를 보내고 삭제 결과를 파싱한다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      ok: true,
      status: 200,
      body: { deleted: true, profileId: 'guest_1', deletedAt: '2026-12-27T03:00:00.000Z', anonymizedMatches: 2 },
    }));
    const result = await requestAccountDeletion('http://10.0.2.2:2567/', 'tf1.abc.def', fetchImpl);
    expect(result).toEqual({
      deleted: true,
      profileId: 'guest_1',
      deletedAt: '2026-12-27T03:00:00.000Z',
      anonymizedMatches: 2,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://10.0.2.2:2567/account');
    expect(calls[0]!.init?.method).toBe('DELETE');
    expect(calls[0]!.init?.headers?.authorization).toBe('Bearer tf1.abc.def');
  });

  it('401·404/405·네트워크 오류를 상태가 보존된 AccountDeleteError로 구분한다', async () => {
    const unauthorized = mockFetch(() => ({ ok: false, status: 401, body: { error: 'INVALID_TOKEN', message: '세션 토큰이 유효하지 않습니다.' } }));
    await expect(requestAccountDeletion('http://x:2567', 'bad', unauthorized.fetchImpl)).rejects.toMatchObject({
      name: 'AccountDeleteError',
      status: 401,
      message: '세션 토큰이 유효하지 않습니다.',
    });

    for (const status of [404, 405]) {
      const oldServer = mockFetch(() => ({ ok: false, status, body: {} }));
      const error = await requestAccountDeletion('http://x:2567', 'tok', oldServer.fetchImpl).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AccountDeleteError);
      expect((error as AccountDeleteError).unsupported).toBe(true);
      expect((error as AccountDeleteError).offline).toBe(false);
    }

    const offline: FetchLike = async () => {
      throw new Error('ECONNREFUSED');
    };
    const offlineError = await requestAccountDeletion('http://x:2567', 'tok', offline).catch((e: unknown) => e);
    expect(offlineError).toBeInstanceOf(AccountDeleteError);
    expect((offlineError as AccountDeleteError).offline).toBe(true);
    expect((offlineError as AccountDeleteError).status).toBe(0);

    const malformed = mockFetch(() => ({ ok: true, status: 200, body: { deleted: false } }));
    await expect(requestAccountDeletion('http://x:2567', 'tok', malformed.fetchImpl)).rejects.toThrow('응답 형식');
  });
});

describe('운영 서버 주소 설정 (EXPO_PUBLIC_SERVER_URL)', () => {
  const originalEnv = process.env.EXPO_PUBLIC_SERVER_URL;

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.EXPO_PUBLIC_SERVER_URL;
    else process.env.EXPO_PUBLIC_SERVER_URL = originalEnv;
  });

  it('환경변수가 있으면 플랫폼 기본값보다 우선하고, 잘못된 값이면 기본값을 쓴다', () => {
    expect(defaultServerUrl('android', 'https://api.trickfour.app/')).toBe('https://api.trickfour.app');
    expect(defaultServerUrl('ios', 'wss://game.example.com')).toBe('https://game.example.com');
    expect(defaultServerUrl('android', 'not a url')).toBe('http://10.0.2.2:2567');
    expect(defaultServerUrl('android', '   ')).toBe('http://10.0.2.2:2567');
    expect(defaultServerUrl('android', null)).toBe('http://10.0.2.2:2567');
  });

  it('configuredServerUrl은 EXPO_PUBLIC_SERVER_URL을 읽는다', () => {
    delete process.env.EXPO_PUBLIC_SERVER_URL;
    expect(configuredServerUrl()).toBeNull();
    process.env.EXPO_PUBLIC_SERVER_URL = ' https://api.trickfour.app ';
    expect(configuredServerUrl()).toBe('https://api.trickfour.app');
  });
});

describe('앱 내 약관·정책 문서', () => {
  it('이용약관 / 개인정보처리방침 / 오픈소스 라이선스 3종이 모두 있고 섹션이 비어 있지 않다', () => {
    expect(LEGAL_DOCUMENT_ORDER).toEqual(['terms', 'privacy', 'licenses']);
    for (const key of LEGAL_DOCUMENT_ORDER) {
      const doc = LEGAL_DOCUMENTS[key];
      expect(doc.key).toBe(key);
      expect(doc.title.length).toBeGreaterThan(1);
      expect(doc.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(doc.sections.length).toBeGreaterThanOrEqual(key === 'licenses' ? 3 : 5);
      for (const section of doc.sections) {
        expect(section.heading.length).toBeGreaterThan(0);
        expect((section.paragraphs?.length ?? 0) + (section.items?.length ?? 0)).toBeGreaterThan(0);
      }
    }
  });

  it('약관은 부정행위·탈주·면책을, 방침은 수집 항목·보관·계정 삭제 방법·문의처를 담는다', () => {
    const terms = JSON.stringify(LEGAL_DOCUMENTS.terms);
    expect(terms).toContain('부정행위');
    expect(terms).toContain('탈주');
    expect(terms).toContain('면책');
    expect(terms).toContain('계정 삭제');

    const privacy = JSON.stringify(LEGAL_DOCUMENTS.privacy);
    expect(privacy).toContain('수집하는 정보');
    expect(privacy).toContain('보관 기간');
    expect(privacy).toContain('계정 삭제 방법');
    expect(privacy).toContain('익명화');
    expect(privacy).toContain('[연락처 이메일]');
    expect(privacy).toContain('설정 화면 → 계정 삭제');

    const licenses = JSON.stringify(LEGAL_DOCUMENTS.licenses);
    expect(licenses).toContain('MIT');
    expect(licenses).toContain('react-native');
  });

  it('문서 어디에도 원작 상표명이 들어가지 않는다', () => {
    const all = JSON.stringify(LEGAL_DOCUMENTS).toLowerCase();
    expect(all).not.toContain('tichu');
    expect(all).toContain('해·달·별·구름');
  });

  it('LegalDocumentBody는 제목·요약·섹션·시행일을 렌더한다', () => {
    const termsHtml = renderToStaticMarkup(<LegalDocumentBody documentKey="terms" />);
    expect(termsHtml).toContain('1. 목적과 적용');
    expect(termsHtml).toContain('부정행위');
    expect(termsHtml).toContain('최종 개정:');

    const privacyHtml = renderToStaticMarkup(<LegalDocumentBody documentKey="privacy" />);
    expect(privacyHtml).toContain('1. 수집하는 정보');
    expect(privacyHtml).toContain('계정 삭제 방법');

    const licensesHtml = renderToStaticMarkup(<LegalDocumentBody documentKey="licenses" />);
    expect(licensesHtml).toContain('오픈소스');
    expect(licensesHtml).toContain('MIT');
  });
});
