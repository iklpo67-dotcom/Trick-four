import { describe, expect, it } from 'vitest';
import type { Seat } from '@trickfour/game-engine';
import { loadConfig } from '../src/config';
import { createTrickFourServer } from '../src/server';
import { InMemoryMatchStore } from '../src/persistence/inMemoryStore';
import { JsonFileMatchStore } from '../src/persistence/jsonFileStore';
import {
  SupabaseMatchStore,
  SupabaseRestClient,
  SupabaseStoreError,
  isUuid,
  type SupabaseFetchLike,
} from '../src/persistence/supabaseStore';
import type { FinalizeSettlement, MatchPlayerRecord, MatchRecord } from '../src/persistence/types';

const SUPABASE_URL = 'https://demo-project.supabase.co';
const SERVICE_KEY = 'service-role-key-for-test';

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

type Handler = (call: RecordedCall) => { status?: number; body?: unknown } | undefined;

function mockSupabase(handler?: Handler): {
  fetchImpl: SupabaseFetchLike;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetchImpl: SupabaseFetchLike = async (url, init) => {
    const call: RecordedCall = {
      url,
      method: init?.method ?? 'GET',
      headers: init?.headers ?? {},
      body: init?.body !== undefined ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const result = handler?.(call) ?? { status: 200, body: {} };
    const status = result.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => result.body ?? null,
    };
  };
  return { fetchImpl, calls };
}

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const MATCH_ID = '33333333-3333-4333-8333-333333333333';

function player(seat: Seat, profileId: string | null, isBot = false, abandoned = false): MatchPlayerRecord {
  return {
    seat,
    profileId,
    nickname: isBot ? `봇${seat + 1}` : profileId === U1 ? '길현' : '친구',
    isBot,
    abandoned,
    mmrBefore: null,
    mmrAfter: null,
    mmrDelta: null,
  };
}

function rankedMatch(players: MatchPlayerRecord[]): MatchRecord {
  return {
    id: MATCH_ID,
    mode: 'ranked',
    rulesetVersion: 'trickfour-classic-v1',
    status: 'completed',
    winnerTeam: 0,
    scoreTeam0: 1015,
    scoreTeam1: 585,
    roundsPlayed: 5,
    isBotMatch: players.some((p) => p.isBot),
    seedHash: 'hash',
    startedAt: '2026-12-27T00:00:00.000Z',
    endedAt: '2026-12-27T01:00:00.000Z',
    finalizedAt: null,
    players,
  };
}

function settlement(): FinalizeSettlement {
  return {
    matchId: MATCH_ID,
    mode: 'ranked',
    rulesetVersion: 'trickfour-classic-v1',
    isBotMatch: false,
    seedHash: 'hash',
    startedAt: '2026-12-27T00:00:00.000Z',
    endedAt: '2026-12-27T01:00:00.000Z',
    finalizedAt: '2026-12-27T01:00:00.000Z',
    winnerTeam: 0,
    scoreTeam0: 1015,
    scoreTeam1: 585,
    roundsPlayed: 5,
    players: [
      { ...player(0, U1), mmrBefore: 1200, mmrAfter: 1216, mmrDelta: 16 },
      { ...player(1, U2), mmrBefore: 1200, mmrAfter: 1184, mmrDelta: -16 },
      { ...player(2, null, true), mmrBefore: null, mmrAfter: null, mmrDelta: null },
      { ...player(3, null, true), mmrBefore: null, mmrAfter: null, mmrDelta: null },
    ],
    events: [
      { profileId: U1, matchId: MATCH_ID, mode: 'ranked', mmrBefore: 1200, mmrAfter: 1216, delta: 16, createdAt: '2026-12-27T01:00:00.000Z' },
      { profileId: U2, matchId: MATCH_ID, mode: 'ranked', mmrBefore: 1200, mmrAfter: 1184, delta: -16, createdAt: '2026-12-27T01:00:00.000Z' },
    ],
  };
}

describe('SupabaseRestClient', () => {
  it('잘못된 URL·빈 서비스 키를 거부한다', () => {
    expect(() => new SupabaseRestClient({ url: 'not-a-url', serviceRoleKey: SERVICE_KEY })).toThrow('Supabase URL');
    expect(() => new SupabaseRestClient({ url: SUPABASE_URL, serviceRoleKey: '  ' })).toThrow('SUPABASE_SERVICE_ROLE_KEY');
  });

  it('service role 헤더(apikey + Bearer)와 /rest/v1 경로를 붙여 요청한다', async () => {
    const { fetchImpl, calls } = mockSupabase(() => ({ body: [{ ok: true }] }));
    const client = new SupabaseRestClient({ url: `${SUPABASE_URL}/`, serviceRoleKey: ` ${SERVICE_KEY} `, fetchImpl });
    expect(client.baseUrl).toBe(`${SUPABASE_URL}/rest/v1`);
    const rows = await client.rpc<{ ok: boolean }[]>('get_leaderboard', { p_limit: 5 });
    expect(rows).toEqual([{ ok: true }]);
    expect(calls[0]!.url).toBe(`${SUPABASE_URL}/rest/v1/rpc/get_leaderboard`);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.headers.apikey).toBe(SERVICE_KEY);
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${SERVICE_KEY}`);
    expect(calls[0]!.headers['content-type']).toBe('application/json');
    expect(calls[0]!.body).toEqual({ p_limit: 5 });
  });

  it('PostgREST 오류 본문의 message를 담아 SupabaseStoreError를 던진다', async () => {
    const { fetchImpl } = mockSupabase(() => ({ status: 401, body: { message: 'Invalid API key' } }));
    const client = new SupabaseRestClient({ url: SUPABASE_URL, serviceRoleKey: SERVICE_KEY, fetchImpl });
    await expect(client.rpc('delete_account', { p_profile_id: U1 })).rejects.toMatchObject({
      name: 'SupabaseStoreError',
      status: 401,
      message: expect.stringContaining('Invalid API key'),
    });
  });

  it('isUuid는 Postgres uuid만 허용한다 (로컬 게스트 ID는 false)', () => {
    expect(isUuid(U1)).toBe(true);
    expect(isUuid('guest_ab12cd34')).toBe(false);
    expect(isUuid(null)).toBe(false);
  });
});

describe('SupabaseMatchStore — 원격 쓰기 (mock fetch)', () => {
  it('saveRating는 ratings 테이블에 upsert하고, 로컬 게스트(UUID 아님)는 DB에 쓰지 않는다', async () => {
    const { fetchImpl, calls } = mockSupabase();
    const store = new SupabaseMatchStore({ url: SUPABASE_URL, serviceRoleKey: SERVICE_KEY, fetchImpl });

    store.saveRating({ profileId: U1, mmr: 1240, gamesPlayed: 3, wins: 2, peakMmr: 1250, updatedAt: '2026-12-27T02:00:00.000Z' });
    store.saveRating({ profileId: 'guest_abcd1234', mmr: 1300, gamesPlayed: 1, wins: 1, peakMmr: 1300, updatedAt: 't' });
    await store.flush();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${SUPABASE_URL}/rest/v1/ratings?on_conflict=profile_id`);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.headers.prefer).toBe('resolution=merge-duplicates,return=minimal');
    expect(calls[0]!.body).toEqual({
      profile_id: U1,
      mmr: 1240,
      games_played: 3,
      wins: 2,
      peak_mmr: 1250,
      updated_at: '2026-12-27T02:00:00.000Z',
    });
    // 게스트 레이팅은 프로세스 캐시에는 남는다
    expect(store.getRating('guest_abcd1234').mmr).toBe(1300);
  });

  it('saveMatch는 matches + match_players를 upsert하고 비UUID profile_id는 null로 보낸다', async () => {
    const { fetchImpl, calls } = mockSupabase();
    const store = new SupabaseMatchStore({ url: SUPABASE_URL, serviceRoleKey: SERVICE_KEY, fetchImpl });
    const record = rankedMatch([
      player(0, U1),
      player(1, U2),
      { ...player(2, 'guest_xxx'), nickname: '게스트0001' },
      player(3, null, true),
    ]);
    store.saveMatch(record);
    await store.flush();

    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe(`${SUPABASE_URL}/rest/v1/matches?on_conflict=id`);
    expect(calls[0]!.body).toMatchObject({
      id: MATCH_ID,
      mode: 'ranked',
      ruleset_version: 'trickfour-classic-v1',
      winner_team: 0,
      score_team0: 1015,
      score_team1: 585,
      is_bot_match: true,
      finalized_at: null,
    });
    expect(calls[1]!.url).toBe(`${SUPABASE_URL}/rest/v1/match_players?on_conflict=match_id%2Cseat`);
    const rows = calls[1]!.body as Record<string, unknown>[];
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.profile_id)).toEqual([U1, U2, null, null]);
    expect(rows[2]).toMatchObject({ seat: 2, nickname: '게스트0001', is_bot: false });
    expect(rows[3]).toMatchObject({ seat: 3, is_bot: true, profile_id: null });
  });

  it('finalizeMatch는 finalize_match RPC를 1회 호출하고, 재호출은 멱등(추가 RPC 없음)', async () => {
    const { fetchImpl, calls } = mockSupabase((call) =>
      call.url.endsWith('/rpc/finalize_match') ? { body: { already_finalized: false, match_id: MATCH_ID, finalized_at: 'f' } } : {},
    );
    const store = new SupabaseMatchStore({
      url: SUPABASE_URL,
      serviceRoleKey: SERVICE_KEY,
      fetchImpl,
      now: () => Date.parse('2026-12-27T01:00:00.000Z'),
    });
    const first = store.finalizeMatch(settlement());
    const second = store.finalizeMatch(settlement());
    await store.flush();

    expect(first.alreadyFinalized).toBe(false);
    expect(second.alreadyFinalized).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${SUPABASE_URL}/rest/v1/rpc/finalize_match`);
    const args = calls[0]!.body as Record<string, unknown>;
    expect(args).toMatchObject({
      p_match_id: MATCH_ID,
      p_mode: 'ranked',
      p_ruleset_version: 'trickfour-classic-v1',
      p_winner_team: 0,
      p_score_team0: 1015,
      p_score_team1: 585,
      p_rounds_played: 5,
      p_is_bot_match: false,
      p_seed_hash: 'hash',
      p_started_at: '2026-12-27T00:00:00.000Z',
      p_ended_at: '2026-12-27T01:00:00.000Z',
    });
    const players = args.p_players as Record<string, unknown>[];
    expect(players).toHaveLength(4);
    expect(players[0]).toMatchObject({ seat: 0, profile_id: U1, mmr_before: 1200, mmr_after: 1216, mmr_delta: 16 });
    expect(players[2]).toMatchObject({ seat: 2, profile_id: null, is_bot: true, mmr_delta: null });
    const events = args.p_events as Record<string, unknown>[];
    expect(events).toEqual([
      { profile_id: U1, mmr_before: 1200, mmr_after: 1216, delta: 16, won: true },
      { profile_id: U2, mmr_before: 1200, mmr_after: 1184, delta: -16, won: false },
    ]);
    // 로컬 캐시에도 정산 반영
    expect(store.getRating(U1).mmr).toBe(1216);
    expect(store.getRating(U2).gamesPlayed).toBe(1);
    expect(store.getFinalizeOutcome(MATCH_ID)?.alreadyFinalized).toBe(true);
  });

  it('이미 정산된 매치 기록(finalizedAt)은 saveMatch로 덮어쓰지 않는다', async () => {
    const { fetchImpl, calls } = mockSupabase();
    const store = new SupabaseMatchStore({ url: SUPABASE_URL, serviceRoleKey: SERVICE_KEY, fetchImpl });
    store.finalizeMatch(settlement());
    store.saveMatch({ ...rankedMatch([player(0, U1)]), id: MATCH_ID });
    await store.flush();
    // finalize_match RPC 1건만 (saveMatch는 이미 정산된 매치라 무시)
    expect(calls.map((c) => c.url)).toEqual([`${SUPABASE_URL}/rest/v1/rpc/finalize_match`]);
  });

  it('쓰기 실패는 flush()가 한 번 오류로 알리고 로거에 남긴다', async () => {
    const logs: string[] = [];
    const { fetchImpl } = mockSupabase(() => ({ status: 500, body: { message: 'upstream error' } }));
    const store = new SupabaseMatchStore({
      url: SUPABASE_URL,
      serviceRoleKey: SERVICE_KEY,
      fetchImpl,
      logger: (level, message) => logs.push(`${level}:${message}`),
    });
    store.saveRating({ profileId: U1, mmr: 1200, gamesPlayed: 0, wins: 0, peakMmr: 1200, updatedAt: 't' });
    await expect(store.flush()).rejects.toBeInstanceOf(SupabaseStoreError);
    expect(logs.some((l) => l.startsWith('error:supabase store write 실패'))).toBe(true);
    // 오류는 한 번 보고하면 초기화된다
    await expect(store.flush()).resolves.toBeUndefined();

    const offline: SupabaseFetchLike = async () => {
      throw new Error('ECONNREFUSED');
    };
    const store2 = new SupabaseMatchStore({ url: SUPABASE_URL, serviceRoleKey: SERVICE_KEY, fetchImpl: offline });
    store2.saveRating({ profileId: U1, mmr: 1200, gamesPlayed: 0, wins: 0, peakMmr: 1200, updatedAt: 't' });
    await expect(store2.flush()).rejects.toThrow('네트워크 오류');
  });
});

describe('SupabaseMatchStore — 리더보드 · 초기화 · 계정 삭제', () => {
  it('fetchLeaderboard는 get_leaderboard RPC(닉네임 포함)를 호출하고 캐시 닉네임을 갱신한다', async () => {
    const { fetchImpl, calls } = mockSupabase(() => ({
      body: [
        { profile_id: U2, nickname: '달별', mmr: 1500, games_played: 10, wins: 7, peak_mmr: 1520 },
        { profile_id: U1, nickname: '길현', mmr: 1420, games_played: 8, wins: 5, peak_mmr: 1430 },
        { profile_id: 123, nickname: '잘못된 행' },
        null,
      ],
    }));
    const store = new SupabaseMatchStore({ url: SUPABASE_URL, serviceRoleKey: SERVICE_KEY, fetchImpl });
    store.saveRating({ profileId: U2, mmr: 1500, gamesPlayed: 10, wins: 7, peakMmr: 1520, updatedAt: 't' });

    const rows = await store.fetchLeaderboard(10);
    expect(calls[0]!.url).toBe(`${SUPABASE_URL}/rest/v1/rpc/get_leaderboard`);
    expect(calls[0]!.body).toEqual({ p_limit: 10 });
    expect(rows).toEqual([
      { profileId: U2, nickname: '달별', mmr: 1500, gamesPlayed: 10, wins: 7, peakMmr: 1520 },
      { profileId: U1, nickname: '길현', mmr: 1420, gamesPlayed: 8, wins: 5, peakMmr: 1430 },
    ]);
    // 동기 리더보드에도 닉네임이 붙는다
    expect(store.getLeaderboard(5)).toEqual([
      { profileId: U2, nickname: '달별', mmr: 1500, gamesPlayed: 10, wins: 7, peakMmr: 1520 },
    ]);
  });

  it('initialize는 ratings·profiles를 REST로 읽어 캐시에 적재한다', async () => {
    const { fetchImpl, calls } = mockSupabase((call) => {
      if (call.url.includes('/rest/v1/ratings?')) {
        return {
          body: [
            { profile_id: U1, mmr: 1310, games_played: 6, wins: 4, peak_mmr: 1320, updated_at: '2026-12-27T00:00:00.000Z' },
          ],
        };
      }
      if (call.url.includes('/rest/v1/profiles?')) return { body: [{ id: U1, nickname: '길현' }] };
      return {};
    });
    const store = new SupabaseMatchStore({ url: SUPABASE_URL, serviceRoleKey: SERVICE_KEY, fetchImpl });
    await store.initialize();
    expect(calls.map((c) => c.url).sort()).toEqual([
      `${SUPABASE_URL}/rest/v1/profiles?select=id,nickname&deleted_at=is.null&limit=10000`,
      `${SUPABASE_URL}/rest/v1/ratings?select=profile_id,mmr,games_played,wins,peak_mmr,updated_at&limit=10000`,
    ]);
    expect(store.getRating(U1)).toMatchObject({ mmr: 1310, gamesPlayed: 6, wins: 4, peakMmr: 1320 });
    expect(store.getLeaderboard(5)[0]).toMatchObject({ profileId: U1, nickname: '길현', mmr: 1310 });
  });

  it('deleteAccount(UUID)는 대기 중 쓰기 후 delete_account RPC를 호출하고 캐시를 익명화한다', async () => {
    const { fetchImpl, calls } = mockSupabase((call) => {
      if (call.url.endsWith('/rpc/delete_account')) {
        return { body: { deleted: true, profile_id: U1, deleted_at: '2026-12-27T03:00:00.000Z' } };
      }
      return {};
    });
    const store = new SupabaseMatchStore({
      url: SUPABASE_URL,
      serviceRoleKey: SERVICE_KEY,
      fetchImpl,
      now: () => Date.parse('2026-12-27T03:00:00.000Z'),
    });
    store.saveMatch(rankedMatch([player(0, U1), player(1, U2), player(2, null, true), player(3, null, true)]));
    store.finalizeMatch(settlement());

    const result = await store.deleteAccount(U1);
    expect(result).toEqual({
      deleted: true,
      profileId: U1,
      deletedAt: '2026-12-27T03:00:00.000Z',
      anonymizedMatches: 1,
    });
    const deleteCall = calls.find((c) => c.url.endsWith('/rpc/delete_account'))!;
    expect(deleteCall.body).toEqual({ p_profile_id: U1 });
    // delete_account RPC는 대기 중인 쓰기가 모두 끝난 뒤 호출된다 (마지막 요청)
    expect(calls[calls.length - 1]!.url).toBe(`${SUPABASE_URL}/rest/v1/rpc/delete_account`);

    // 로컬 캐시: 레이팅·이력 삭제, 매치 참가 기록 익명화
    expect(store.getRating(U1)).toMatchObject({ mmr: 1200, gamesPlayed: 0 });
    expect(store.getRatingEvents(U1)).toHaveLength(0);
    const saved = store.getMatch(MATCH_ID)!;
    expect(saved.players[0]).toMatchObject({ profileId: null, nickname: '탈퇴한 사용자' });
    expect(saved.players[1]).toMatchObject({ profileId: U2, nickname: '친구' });
    // 멱등 마커는 유지된다
    expect(store.getFinalizeOutcome(MATCH_ID)?.alreadyFinalized).toBe(true);
  });

  it('deleteAccount(로컬 게스트)는 원격 호출 없이 캐시만 정리한다', async () => {
    const { fetchImpl, calls } = mockSupabase();
    const store = new SupabaseMatchStore({ url: SUPABASE_URL, serviceRoleKey: SERVICE_KEY, fetchImpl });
    store.saveRating({ profileId: 'guest_abcd1234', mmr: 1337, gamesPlayed: 2, wins: 2, peakMmr: 1337, updatedAt: 't' });
    const result = await store.deleteAccount('guest_abcd1234');
    expect(result.deleted).toBe(true);
    expect(result.profileId).toBe('guest_abcd1234');
    expect(calls).toHaveLength(0);
    expect(store.getRating('guest_abcd1234').mmr).toBe(1200);
  });
});

describe('설정 · 서버 저장소 자동 선택', () => {
  it('loadConfig는 SUPABASE_URL · SUPABASE_SERVICE_ROLE_KEY를 읽고 잘못된 URL은 거부한다', () => {
    const config = loadConfig({
      SUPABASE_URL: 'https://demo.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-key',
      SUPABASE_JWT_SECRET: 'jwt-secret',
    });
    expect(config.supabaseUrl).toBe('https://demo.supabase.co');
    expect(config.supabaseServiceRoleKey).toBe('service-key');
    expect(config.supabaseJwtSecret).toBe('jwt-secret');
    expect(loadConfig({}).supabaseUrl).toBeNull();
    expect(() => loadConfig({ SUPABASE_URL: 'ftp://wrong' })).toThrow('SUPABASE_URL');
  });

  it('URL+KEY가 모두 있으면 SupabaseMatchStore, 없으면 JSON/인메모리 저장소를 선택한다', async () => {
    const withSupabase = createTrickFourServer({
      config: { supabaseUrl: SUPABASE_URL, supabaseServiceRoleKey: SERVICE_KEY },
      logger: () => undefined,
    });
    expect(withSupabase.store).toBeInstanceOf(SupabaseMatchStore);
    expect(withSupabase.store.kind).toBe('supabase');
    await withSupabase.close();

    const urlOnly = createTrickFourServer({
      config: { supabaseUrl: SUPABASE_URL, supabaseServiceRoleKey: null },
      logger: () => undefined,
    });
    expect(urlOnly.store).toBeInstanceOf(InMemoryMatchStore);
    expect(urlOnly.store.kind).toBe('memory');
    await urlOnly.close();

    const jsonFile = createTrickFourServer({
      config: { matchStorePath: '/tmp/trickfour-test-store.json' },
      logger: () => undefined,
    });
    expect(jsonFile.store).toBeInstanceOf(JsonFileMatchStore);
    expect(jsonFile.store.kind).toBe('json');
    await jsonFile.close();
  });
});
