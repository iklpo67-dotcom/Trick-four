import { describe, expect, it } from 'vitest';

import {
  fetchHealth,
  fetchLeaderboard,
  requestGuestSession,
  type FetchLike,
} from '../src/net/session';
import {
  MemoryStorage,
  STORAGE_KEYS,
  SecureStoreAdapter,
  WebStorageAdapter,
  createDeviceStorage,
  loadJson,
  saveJson,
  type SecureStoreLike,
} from '../src/net/storageCore';
import { createStore } from '../src/state/createStore';

function mockFetch(
  handler: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    ok: boolean;
    status: number;
    body: unknown;
  },
): { fetchImpl: FetchLike; calls: { url: string; init?: { method?: string; body?: string; headers?: Record<string, string> } }[] } {
  const calls: { url: string; init?: { method?: string; body?: string; headers?: Record<string, string> } }[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const result = handler(url, init);
    return {
      ok: result.ok,
      status: result.status,
      json: async () => result.body,
    };
  };
  return { fetchImpl, calls };
}

describe('HTTP 클라이언트 — 게스트 세션', () => {
  it('POST /auth/guest 로 닉네임을 보내고 토큰·사용자를 파싱한다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      ok: true,
      status: 201,
      body: {
        token: 'tf1.abc.def',
        user: { userId: 'guest_1', nickname: '길현', isGuest: true },
        protocolVersion: '1.0.0',
      },
    }));
    const session = await requestGuestSession('http://10.0.2.2:2567', ' 길현 ', fetchImpl);
    expect(session).toEqual({
      token: 'tf1.abc.def',
      user: { userId: 'guest_1', nickname: '길현', isGuest: true },
      protocolVersion: '1.0.0',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://10.0.2.2:2567/auth/guest');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(calls[0]!.init?.headers?.['content-type']).toBe('application/json');
    expect(JSON.parse(calls[0]!.init!.body!)).toEqual({ nickname: '길현' });
  });

  it('빈 닉네임은 빈 객체를 보내고 서버가 기본 닉네임을 정하게 한다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      ok: true,
      status: 201,
      body: { token: 't', user: { userId: 'g', nickname: '게스트1234', isGuest: true } },
    }));
    const session = await requestGuestSession('localhost:2567', '   ', fetchImpl);
    expect(JSON.parse(calls[0]!.init!.body!)).toEqual({});
    expect(session.user.nickname).toBe('게스트1234');
    expect(session.protocolVersion).toBeNull();
  });

  it('서버 오류 응답·잘못된 응답·네트워크 실패를 알기 쉬운 메시지로 던진다', async () => {
    const errorFetch = mockFetch(() => ({ ok: false, status: 403, body: { error: 'GUESTS_DISABLED', message: '게스트 로그인이 비활성화되어 있습니다.' } }));
    await expect(requestGuestSession('http://x:2567', 'a', errorFetch.fetchImpl)).rejects.toThrow(
      '게스트 로그인이 비활성화되어 있습니다.',
    );

    const badFetch = mockFetch(() => ({ ok: true, status: 200, body: { nope: true } }));
    await expect(requestGuestSession('http://x:2567', 'a', badFetch.fetchImpl)).rejects.toThrow('형식이 올바르지 않습니다');

    const failingFetch: FetchLike = async () => {
      throw new Error('ECONNREFUSED');
    };
    await expect(requestGuestSession('http://x:2567', 'a', failingFetch)).rejects.toThrow('서버에 연결할 수 없습니다');
  });
});

describe('HTTP 클라이언트 — 헬스 체크·리더보드', () => {
  it('fetchHealth는 정상 응답을 반환한다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      ok: true,
      status: 200,
      body: {
        status: 'ok',
        service: '@trickfour/server',
        protocolVersion: '1.0.0',
        rulesetVersion: 'trickfour-classic-v1',
        now: '2026-12-27T00:00:00.000Z',
        connections: 2,
      },
    }));
    const health = await fetchHealth('http://localhost:2567/', fetchImpl);
    expect(calls[0]!.url).toBe('http://localhost:2567/health');
    expect(health).toMatchObject({ status: 'ok', service: '@trickfour/server', connections: 2 });
  });

  it('fetchHealth는 status가 ok가 아니거나 실패하면 오류', async () => {
    const notOk = mockFetch(() => ({ ok: true, status: 200, body: { status: 'degraded' } }));
    await expect(fetchHealth('http://localhost:2567', notOk.fetchImpl)).rejects.toThrow('서버 상태가 정상이 아닙니다');
    const down: FetchLike = async () => {
      throw new Error('network');
    };
    await expect(fetchHealth('http://localhost:2567', down)).rejects.toThrow('서버에 연결할 수 없습니다');
  });

  it('fetchLeaderboard는 행을 검증·정규화하고 잘못된 행은 건너뛴다', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      ok: true,
      status: 200,
      body: {
        leaderboard: [
          { profileId: 'p1', mmr: 1350, gamesPlayed: 12, wins: 7, peakMmr: 1400 },
          { profileId: 'p2', mmr: 1200 },
          { nope: true },
          null,
        ],
      },
    }));
    const rows = await fetchLeaderboard('http://localhost:2567', 5, fetchImpl);
    expect(calls[0]!.url).toBe('http://localhost:2567/leaderboard?limit=5');
    expect(rows).toEqual([
      { profileId: 'p1', mmr: 1350, gamesPlayed: 12, wins: 7, peakMmr: 1400 },
      { profileId: 'p2', mmr: 1200, gamesPlayed: 0, wins: 0, peakMmr: 0 },
    ]);
  });

  it('fetchLeaderboard: 빈 배열·오류 처리', async () => {
    const empty = mockFetch(() => ({ ok: true, status: 200, body: { leaderboard: [] } }));
    await expect(fetchLeaderboard('http://localhost:2567', 20, empty.fetchImpl)).resolves.toEqual([]);
    const broken = mockFetch(() => ({ ok: true, status: 200, body: {} }));
    await expect(fetchLeaderboard('http://localhost:2567', 20, broken.fetchImpl)).resolves.toEqual([]);
    const error = mockFetch(() => ({ ok: false, status: 500, body: { message: '서버 오류' } }));
    await expect(fetchLeaderboard('http://localhost:2567', 20, error.fetchImpl)).rejects.toThrow('서버 오류');
    const down: FetchLike = async () => {
      throw new Error('network');
    };
    await expect(fetchLeaderboard('http://localhost:2567', 20, down)).rejects.toThrow('랭킹을 불러오지 못했습니다');
  });
});

describe('저장소 어댑터 (expo-secure-store / 웹 / 메모리 fallback)', () => {
  function fakeSecure(available = true): SecureStoreLike & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return {
      data,
      isAvailableAsync: async () => available,
      getItemAsync: async (key) => data.get(key) ?? null,
      setItemAsync: async (key, value) => {
        data.set(key, value);
      },
      deleteItemAsync: async (key) => {
        data.delete(key);
      },
    };
  }

  it('SecureStore가 되면 SecureStoreAdapter를 쓴다', async () => {
    const secure = fakeSecure(true);
    const storage = await createDeviceStorage({ secureStore: secure, webStorage: null });
    expect(storage.kind).toBe('secure-store');
    await storage.setItem('k', 'v');
    expect(await storage.getItem('k')).toBe('v');
    expect(secure.data.get('k')).toBe('v');
    await storage.removeItem('k');
    expect(await storage.getItem('k')).toBeNull();
  });

  it('SecureStore가 비활성이면 웹 localStorage로 대체하고, 없으면 메모리로 대체한다', async () => {
    const data = new Map<string, string>();
    const webStorage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
      removeItem: (key: string) => {
        data.delete(key);
      },
    };
    const web = await createDeviceStorage({ secureStore: fakeSecure(false), webStorage });
    expect(web.kind).toBe('localStorage');
    await web.setItem('a', '1');
    expect(data.get('a')).toBe('1');
    expect(await web.getItem('missing')).toBeNull();
    await web.removeItem('a');
    expect(data.has('a')).toBe(false);

    const memory = await createDeviceStorage({ secureStore: null, webStorage: null });
    expect(memory.kind).toBe('memory');
    await memory.setItem('m', 'x');
    expect(await memory.getItem('m')).toBe('x');
    await memory.removeItem('m');
    expect(await memory.getItem('m')).toBeNull();
  });

  it('SecureStoreAdapter는 내부 예외를 삼키고 null을 반환한다', async () => {
    const throwing: SecureStoreLike = {
      getItemAsync: async () => {
        throw new Error('keychain locked');
      },
      setItemAsync: async () => {
        throw new Error('boom');
      },
      deleteItemAsync: async () => {
        throw new Error('boom');
      },
    };
    const adapter = new SecureStoreAdapter(throwing);
    await expect(adapter.getItem('k')).resolves.toBeNull();
    await expect(adapter.setItem('k', 'v')).rejects.toThrow('boom');
    await expect(adapter.removeItem('k')).resolves.toBeUndefined();
  });

  it('WebStorageAdapter는 접근 예외를 무시한다', async () => {
    const broken = new WebStorageAdapter({
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    await expect(broken.getItem('k')).resolves.toBeNull();
    await expect(broken.setItem('k', 'v')).resolves.toBeUndefined();
    await expect(broken.removeItem('k')).resolves.toBeUndefined();
  });

  it('loadJson/saveJson 라운드트립과 실패 처리', async () => {
    const storage = new MemoryStorage();
    expect(await loadJson(storage, STORAGE_KEYS.settings)).toBeNull();
    expect(await saveJson(storage, STORAGE_KEYS.settings, { serverUrl: 'http://x:2567', haptics: true })).toBe(true);
    expect(await loadJson(storage, STORAGE_KEYS.settings)).toEqual({ serverUrl: 'http://x:2567', haptics: true });

    await storage.setItem(STORAGE_KEYS.profile, '{not json');
    expect(await loadJson(storage, STORAGE_KEYS.profile)).toBeNull();

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(await saveJson(storage, STORAGE_KEYS.session, circular)).toBe(false);
  });
});

describe('createStore (최소 외부 스토어)', () => {
  it('구독·부분 갱신·함수형 갱신·변경 없음 시 무알림', () => {
    const store = createStore({ count: 0, name: 'a' });
    let notifications = 0;
    const unsubscribe = store.subscribe(() => {
      notifications += 1;
    });

    store.setState({ count: 1 });
    expect(store.getState()).toEqual({ count: 1, name: 'a' });
    expect(notifications).toBe(1);

    store.setState((state) => ({ count: state.count + 1 }));
    expect(store.getState().count).toBe(2);
    expect(notifications).toBe(2);

    // 같은 값이면 알리지 않는다
    store.setState({ count: 2 });
    expect(notifications).toBe(2);

    unsubscribe();
    store.setState({ count: 5 });
    expect(store.getState().count).toBe(5);
    expect(notifications).toBe(2);

    // 원본 상태 객체를 변이하지 않는다
    const before = store.getState();
    store.setState({ name: 'b' });
    expect(before.name).toBe('a');
    expect(store.getState().name).toBe('b');
  });
});
