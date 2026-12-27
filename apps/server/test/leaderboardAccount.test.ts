import { createHmac } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Seat } from '@trickfour/game-engine';
import { InMemoryMatchStore } from '../src/persistence/inMemoryStore';
import type { AccountDeletionResult, LeaderboardRow, MatchPlayerRecord, MatchRecord } from '../src/persistence/types';
import { type TrickFourServer, createTrickFourServer } from '../src/server';
import { TestClient, sleep, testConfig } from './helpers';

let server: TrickFourServer;
let httpUrl = '';
let wsUrl = '';
const clients: TestClient[] = [];

function track<T extends TestClient>(client: T): T {
  clients.push(client);
  return client;
}

async function guest(nickname: string): Promise<{ token: string; userId: string; nickname: string }> {
  const res = await fetch(`${httpUrl}/auth/guest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nickname }),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { token: string; user: { userId: string; nickname: string } };
  return { token: body.token, userId: body.user.userId, nickname: body.user.nickname };
}

function player(seat: Seat, profileId: string | null, nickname: string, isBot = false): MatchPlayerRecord {
  return { seat, profileId, nickname, isBot, abandoned: false, mmrBefore: null, mmrAfter: null, mmrDelta: null };
}

function matchRecord(id: string, players: MatchPlayerRecord[]): MatchRecord {
  return {
    id,
    mode: 'ranked',
    rulesetVersion: 'trickfour-classic-v1',
    status: 'in_progress',
    winnerTeam: null,
    scoreTeam0: 0,
    scoreTeam1: 0,
    roundsPlayed: 0,
    isBotMatch: players.some((p) => p.isBot),
    seedHash: 'hash',
    startedAt: '2026-12-27T00:00:00.000Z',
    endedAt: null,
    finalizedAt: null,
    players,
  };
}

function signJwt(payload: Record<string, unknown>, secret: string): string {
  const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64(payload);
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

/** 닉네임이 붙은 리더보드를 돌려주는 테스트용 저장소 (SupabaseMatchStore의 동작을 모사) */
class NicknameStore extends InMemoryMatchStore {
  override getLeaderboard(limit = 50): LeaderboardRow[] {
    return super.getLeaderboard(limit).map((row, index) => ({ ...row, nickname: `플레이어${index + 1}` }));
  }
}

/** fetchLeaderboard(원격 RPC)가 실패하는 저장소 — 서버는 캐시로 대체해야 한다 */
class FailingRemoteLeaderboardStore extends NicknameStore {
  async fetchLeaderboard(): Promise<LeaderboardRow[]> {
    throw new Error('supabase down');
  }
}

/** fetchLeaderboard(원격 RPC)가 최신 리더보드를 돌려주는 저장소 */
class RemoteLeaderboardStore extends NicknameStore {
  async fetchLeaderboard(limit = 50): Promise<LeaderboardRow[]> {
    return [
      {
        profileId: '33333333-3333-4333-8333-333333333333',
        nickname: '원격닉',
        mmr: 1600,
        gamesPlayed: 9,
        wins: 7,
        peakMmr: 1620,
      },
    ].slice(0, limit);
  }
}

/** deleteAccount가 호출되었는지 기록하는 저장소 */
class SpyDeleteStore extends InMemoryMatchStore {
  deletedIds: string[] = [];
  override async deleteAccount(profileId: string): Promise<AccountDeletionResult> {
    this.deletedIds.push(profileId);
    return super.deleteAccount(profileId);
  }
}

beforeAll(async () => {
  server = createTrickFourServer({
    config: testConfig({
      port: 0,
      host: '127.0.0.1',
      supabaseJwtSecret: 'super-secret',
      heartbeatIntervalMs: 60_000,
      heartbeatTimeoutMs: 120_000,
      rateLimitPerSecond: 5000,
    }),
    logger: () => undefined,
  });
  const addr = await server.listen(0, '127.0.0.1');
  httpUrl = `http://127.0.0.1:${addr.port}`;
  wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
});

afterEach(() => {
  while (clients.length > 0) clients.pop()!.close();
});

afterAll(async () => {
  await server.close();
});

describe('GET /leaderboard — nickname 필드', () => {
  it('로컬 저장소 리더보드는 nickname: null 로 응답한다 (기존 필드 유지)', async () => {
    const g = await guest('리더보드1');
    server.store.saveRating({ profileId: g.userId, mmr: 1320, gamesPlayed: 4, wins: 3, peakMmr: 1320, updatedAt: 't' });
    const res = await fetch(`${httpUrl}/leaderboard?limit=5`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { leaderboard: Record<string, unknown>[] };
    const mine = body.leaderboard.find((row) => row.profileId === g.userId);
    expect(mine).toMatchObject({ profileId: g.userId, nickname: null, mmr: 1320, gamesPlayed: 4, wins: 3, peakMmr: 1320 });
  });

  it('닉네임을 가진 저장소는 nickname을 포함해 응답한다', async () => {
    const store = new NicknameStore();
    store.saveRating({ profileId: 'user-a', mmr: 1400, gamesPlayed: 5, wins: 4, peakMmr: 1400, updatedAt: 't' });
    const host = createTrickFourServer({ config: testConfig({ port: 0, host: '127.0.0.1' }), store, logger: () => undefined });
    const addr = await host.listen(0, '127.0.0.1');
    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/leaderboard?limit=20`);
      const body = (await res.json()) as { leaderboard: LeaderboardRow[] };
      expect(body.leaderboard).toEqual([
        { profileId: 'user-a', nickname: '플레이어1', mmr: 1400, gamesPlayed: 5, wins: 4, peakMmr: 1400 },
      ]);
    } finally {
      await host.close();
    }
  });

  it('원격 리더보드 조회를 우선 사용하고, 실패하면 캐시(닉네임 포함)로 대체한다', async () => {
    const remoteStore = new RemoteLeaderboardStore();
    const hostA = createTrickFourServer({ config: testConfig({ port: 0, host: '127.0.0.1' }), store: remoteStore, logger: () => undefined });
    const addrA = await hostA.listen(0, '127.0.0.1');
    try {
      const res = await fetch(`http://127.0.0.1:${addrA.port}/leaderboard`);
      const body = (await res.json()) as { leaderboard: LeaderboardRow[] };
      expect(body.leaderboard).toEqual([
        { profileId: '33333333-3333-4333-8333-333333333333', nickname: '원격닉', mmr: 1600, gamesPlayed: 9, wins: 7, peakMmr: 1620 },
      ]);
    } finally {
      await hostA.close();
    }

    const failingStore = new FailingRemoteLeaderboardStore();
    failingStore.saveRating({ profileId: 'user-b', mmr: 1250, gamesPlayed: 2, wins: 1, peakMmr: 1250, updatedAt: 't' });
    const warnings: string[] = [];
    const hostB = createTrickFourServer({
      config: testConfig({ port: 0, host: '127.0.0.1' }),
      store: failingStore,
      logger: (level, message) => {
        if (level === 'warn') warnings.push(message);
      },
    });
    const addrB = await hostB.listen(0, '127.0.0.1');
    try {
      const res = await fetch(`http://127.0.0.1:${addrB.port}/leaderboard`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { leaderboard: LeaderboardRow[] };
      expect(body.leaderboard[0]).toMatchObject({ profileId: 'user-b', nickname: '플레이어1', mmr: 1250 });
      expect(warnings.some((w) => w.includes('leaderboard fetch failed'))).toBe(true);
    } finally {
      await hostB.close();
    }
  });
});

describe('DELETE /account — 인증된 본인 계정 삭제', () => {
  it('토큰이 없거나 잘못되면 401을 돌려주고 아무것도 삭제하지 않는다', async () => {
    const missing = await fetch(`${httpUrl}/account`, { method: 'DELETE' });
    expect(missing.status).toBe(401);
    expect(((await missing.json()) as { error: string }).error).toBe('AUTH_REQUIRED');

    const invalid = await fetch(`${httpUrl}/account`, {
      method: 'DELETE',
      headers: { authorization: 'Bearer tf1.invalid.token' },
    });
    expect(invalid.status).toBe(401);
    expect(((await invalid.json()) as { error: string }).error).toBe('INVALID_TOKEN');
  });

  it('게스트 세션 토큰: 레이팅·이력이 삭제되고 매치 참가 기록이 익명화되며 연결이 종료된다', async () => {
    const g = await guest('삭제할게스트');
    const other = await guest('남는친구');
    server.store.saveRating({ profileId: g.userId, mmr: 1400, gamesPlayed: 7, wins: 5, peakMmr: 1400, updatedAt: 't' });
    server.store.saveRating({ profileId: other.userId, mmr: 1100, gamesPlayed: 3, wins: 1, peakMmr: 1200, updatedAt: 't' });
    const matchId = `match-${g.userId}`;
    server.store.saveMatch(
      matchRecord(matchId, [
        player(0, g.userId, '삭제할게스트'),
        player(1, other.userId, '남는친구'),
        player(2, null, 'AI 별', true),
        player(3, null, 'AI 구름', true),
      ]),
    );

    // 실시간 연결(WebSocket)을 열어 두면 계정 삭제 시 서버가 연결을 닫아야 한다
    const client = track(new TestClient(wsUrl, g.token));
    await client.connect();
    await client.waitFor('welcome');

    const res = await fetch(`${httpUrl}/account`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { deleted: boolean; profileId: string; deletedAt: string; anonymizedMatches: number };
    expect(body.deleted).toBe(true);
    expect(body.profileId).toBe(g.userId);
    expect(Number.isNaN(Date.parse(body.deletedAt))).toBe(false);
    expect(body.anonymizedMatches).toBe(1);

    // 레이팅·이력 파기 + 매치 기록 익명화
    expect(server.store.getRating(g.userId)).toMatchObject({ mmr: 1200, gamesPlayed: 0, wins: 0 });
    expect(server.store.getRatingEvents(g.userId)).toHaveLength(0);
    const saved = server.store.getMatch(matchId)!;
    expect(saved.players.find((p) => p.seat === 0)).toMatchObject({ profileId: null, nickname: '탈퇴한 사용자' });
    expect(saved.players.find((p) => p.seat === 1)).toMatchObject({ profileId: other.userId, nickname: '남는친구' });
    // 다른 사용자의 데이터는 그대로
    expect(server.store.getRating(other.userId)).toMatchObject({ mmr: 1100, gamesPlayed: 3 });

    // 연결 종료 확인
    const startedAt = Date.now();
    while (!client.closed && Date.now() - startedAt < 2000) await sleep(10);
    expect(client.closed).toBe(true);
  });

  it('Supabase JWT(HS256): sub 사용자로 deleteAccount를 호출한다', async () => {
    const spy = new SpyDeleteStore();
    const host = createTrickFourServer({
      config: testConfig({ port: 0, host: '127.0.0.1', supabaseJwtSecret: 'jwt-secret-for-test' }),
      store: spy,
      logger: () => undefined,
    });
    const addr = await host.listen(0, '127.0.0.1');
    const sub = '44444444-4444-4444-8444-444444444444';
    const jwt = signJwt(
      { sub, aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 600, user_metadata: { nickname: '슈파사용자' } },
      'jwt-secret-for-test',
    );
    spy.saveRating({ profileId: sub, mmr: 1500, gamesPlayed: 5, wins: 4, peakMmr: 1500, updatedAt: 't' });
    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/account`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${jwt}` },
      });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { profileId: string }).profileId).toBe(sub);
      expect(spy.deletedIds).toEqual([sub]);
      expect(spy.getRating(sub)).toMatchObject({ mmr: 1200, gamesPlayed: 0 });
    } finally {
      await host.close();
    }
  });

  it('/health와 / 가 저장소 종류와 DELETE /account 엔드포인트를 안내한다', async () => {
    const health = (await (await fetch(`${httpUrl}/health`)).json()) as { store: { kind: string; matches: number } };
    expect(health.store.kind).toBe('memory');
    expect(typeof health.store.matches).toBe('number');
    const root = (await (await fetch(`${httpUrl}/`)).json()) as { endpoints: string[] };
    expect(root.endpoints).toContain('DELETE /account');
  });
});
