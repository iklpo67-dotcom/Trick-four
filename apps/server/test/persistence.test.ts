import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Seat } from '@trickfour/game-engine';
import { INITIAL_RATING } from '@trickfour/game-engine';
import { InMemoryMatchStore } from '../src/persistence/inMemoryStore';
import { JsonFileMatchStore } from '../src/persistence/jsonFileStore';
import { computeSettlement, finalizeMatchRecord } from '../src/persistence/finalize';
import type { MatchRecord, MatchPlayerRecord } from '../src/persistence/types';

function player(seat: Seat, profileId: string | null, isBot = false, abandoned = false): MatchPlayerRecord {
  return {
    seat,
    profileId,
    nickname: isBot ? `봇${seat + 1}` : `유저${seat}`,
    isBot,
    abandoned,
    mmrBefore: null,
    mmrAfter: null,
    mmrDelta: null,
  };
}

function seedRegularRatings(store: InMemoryMatchStore, ids = ['u0', 'u1', 'u2', 'u3']): void {
  for (const profileId of ids) {
    store.saveRating({ profileId, mmr: 1200, gamesPlayed: 10, wins: 5, peakMmr: 1200, updatedAt: 't' });
  }
}

function matchRecord(overrides: Partial<MatchRecord> = {}): MatchRecord {
  const players = overrides.players ?? [
    player(0, 'u0'),
    player(1, 'u1'),
    player(2, 'u2'),
    player(3, 'u3'),
  ];
  return {
    id: 'match-1',
    mode: 'ranked',
    rulesetVersion: 'trickfour-classic-v1',
    status: 'in_progress',
    winnerTeam: 0,
    scoreTeam0: 1015,
    scoreTeam1: 595,
    roundsPlayed: 6,
    isBotMatch: players.some((p) => p.isBot),
    seedHash: 'hash',
    startedAt: '2026-12-27T00:00:00.000Z',
    endedAt: null,
    finalizedAt: null,
    players,
    ...overrides,
  };
}

describe('InMemoryMatchStore', () => {
  it('기본 레이팅은 1200/0판이고 리더보드를 MMR 내림차순으로 돌려준다', () => {
    const store = new InMemoryMatchStore();
    expect(store.getRating('new-user').mmr).toBe(INITIAL_RATING);
    expect(store.getRating('new-user').gamesPlayed).toBe(0);
    store.saveRating({ profileId: 'a', mmr: 1300, gamesPlayed: 5, wins: 3, peakMmr: 1300, updatedAt: 't' });
    store.saveRating({ profileId: 'b', mmr: 1500, gamesPlayed: 8, wins: 6, peakMmr: 1510, updatedAt: 't' });
    expect(store.getLeaderboard().map((r) => r.profileId)).toEqual(['b', 'a']);
  });
});

describe('Elo 정산 (finalizeMatchRecord / computeSettlement)', () => {
  it('랭크전 4인 동일 레이팅에서 팀 승리: 승자 +16 / 패자 −16, 전적·이력 반영', () => {
    const store = new InMemoryMatchStore();
    seedRegularRatings(store);
    const match = matchRecord();
    store.saveMatch(match);
    const outcome = finalizeMatchRecord(store, {
      match,
      endedAt: '2026-12-27T01:00:00.000Z',
      finalizedAt: '2026-12-27T01:00:00.000Z',
    });
    expect(outcome.alreadyFinalized).toBe(false);
    const deltas = outcome.settlement.players.map((p) => [p.seat, p.mmrDelta]);
    expect(deltas).toEqual([
      [0, 16],
      [1, -16],
      [2, 16],
      [3, -16],
    ]);
    expect(outcome.settlement.players[0]!.mmrAfter).toBe(1216);
    expect(store.getRating('u0')).toMatchObject({ mmr: 1216, gamesPlayed: 11, wins: 6, peakMmr: 1216 });
    expect(store.getRating('u1')).toMatchObject({ mmr: 1184, gamesPlayed: 11, wins: 5 });
    expect(store.getRatingEvents('u0')).toHaveLength(1);
    expect(store.getRatingEvents('u0')[0]).toMatchObject({ matchId: 'match-1', delta: 16, mmrAfter: 1216 });
    const saved = store.getMatch('match-1')!;
    expect(saved.status).toBe('completed');
    expect(saved.finalizedAt).toBe('2026-12-27T01:00:00.000Z');
    expect(saved.players[2]!.mmrDelta).toBe(16);
  });

  it('멱등: 같은 매치를 두 번 정산해도 레이팅·이력은 한 번만 반영된다', () => {
    const store = new InMemoryMatchStore();
    seedRegularRatings(store);
    const match = matchRecord();
    const first = finalizeMatchRecord(store, {
      match,
      endedAt: '2026-12-27T01:00:00.000Z',
      finalizedAt: '2026-12-27T01:00:00.000Z',
    });
    const second = finalizeMatchRecord(store, {
      match,
      endedAt: '2026-12-27T01:05:00.000Z',
      finalizedAt: '2026-12-27T01:05:00.000Z',
    });
    expect(first.alreadyFinalized).toBe(false);
    expect(second.alreadyFinalized).toBe(true);
    expect(second.settlement).toEqual(first.settlement);
    expect(store.getRating('u0').mmr).toBe(1216);
    expect(store.getRating('u0').gamesPlayed).toBe(11);
    expect(store.getRatingEvents('u0')).toHaveLength(1);
    // 저장소에 직접 같은 정산을 다시 넣어도 무시된다
    const again = store.finalizeMatch(first.settlement);
    expect(again.alreadyFinalized).toBe(true);
    expect(store.getRating('u0').mmr).toBe(1216);
  });

  it('무승부(동점)는 0.5 점수로 처리한다', () => {
    const store = new InMemoryMatchStore();
    const match = matchRecord({ winnerTeam: null, scoreTeam0: 500, scoreTeam1: 500 });
    const outcome = finalizeMatchRecord(store, { match, endedAt: 'e', finalizedAt: 'f' });
    // 1200 동일·배치(K=64)에서 E=0.5 → 변동 0, 경기 수만 증가
    expect(outcome.settlement.players.map((p) => p.mmrDelta)).toEqual([0, 0, 0, 0]);
    expect(store.getRating('u0').gamesPlayed).toBe(1);
  });

  it('커스텀/캐주얼 매치는 Elo를 반영하지 않는다', () => {
    const store = new InMemoryMatchStore();
    const match = matchRecord({ id: 'casual-1', mode: 'casual' });
    const outcome = finalizeMatchRecord(store, { match, endedAt: 'e', finalizedAt: 'f' });
    expect(outcome.settlement.events).toHaveLength(0);
    expect(outcome.settlement.players.every((p) => p.mmrDelta === null)).toBe(true);
    expect(store.getRating('u0').gamesPlayed).toBe(0);
    expect(store.getMatch('casual-1')!.status).toBe('completed');
  });

  it('봇 포함 랭크전은 사람 변동 계수 ×0.5 (봇은 레이팅 없음)', () => {
    const store = new InMemoryMatchStore();
    const match = matchRecord({
      id: 'bot-match',
      players: [player(0, 'human0'), player(1, 'human1'), player(2, null, true), player(3, null, true)],
    });
    // 팀A {0(human), 2(bot)} vs 팀B {1(human), 3(bot)}, 팀A 승 → human0 +32×0.5=+16, human1 −16
    const outcome = finalizeMatchRecord(store, { match, endedAt: 'e', finalizedAt: 'f' });
    const bySeat = new Map(outcome.settlement.players.map((p) => [p.seat, p]));
    expect(bySeat.get(0)!.mmrDelta).toBe(16);
    expect(bySeat.get(1)!.mmrDelta).toBe(-16);
    expect(bySeat.get(2)!.mmrDelta).toBeNull();
    expect(bySeat.get(3)!.mmrDelta).toBeNull();
    expect(outcome.settlement.events).toHaveLength(2);
  });

  it('탈주자: 패배 처리 + 추가 감점(−10), 팀원 보호 50%, 상대 승리 보상 상한 +16', () => {
    // 팀B(seats 1,3)가 이긴 상황에서 팀A(seats 0,2)의 seat 0이 탈주
    const players = [
      player(0, 'abandoner', false, true),
      player(1, 'opp1'),
      player(2, 'teammate'),
      player(3, 'opp3'),
    ];
    const ratings = new Map([
      ['abandoner', { profileId: 'abandoner', mmr: 1200, gamesPlayed: 20, wins: 10, peakMmr: 1200, updatedAt: 't' }],
      ['opp1', { profileId: 'opp1', mmr: 1000, gamesPlayed: 20, wins: 5, peakMmr: 1000, updatedAt: 't' }],
      ['teammate', { profileId: 'teammate', mmr: 1200, gamesPlayed: 20, wins: 10, peakMmr: 1200, updatedAt: 't' }],
      ['opp3', { profileId: 'opp3', mmr: 1000, gamesPlayed: 20, wins: 5, peakMmr: 1000, updatedAt: 't' }],
    ]);
    const match = matchRecord({ id: 'abandon-match', winnerTeam: 1, players });
    const settlement = computeSettlement({
      match,
      ratings,
      endedAt: 'e',
      finalizedAt: 'f',
    });
    const bySeat = new Map(settlement.players.map((p) => [p.seat, p]));
    // 팀 평균: A=1200, B=1000 → B가 약체 업셋 승리: opp는 +17(반올림) → 상한 +16
    for (const seat of [1, 3] as Seat[]) {
      const p = bySeat.get(seat)!;
      expect(p.mmrDelta).toBeLessThanOrEqual(16);
      expect(p.mmrDelta).toBeGreaterThan(0);
      expect(p.mmrDelta).toBe(16);
    }
    // 팀원: 패배 감소 50% 완화 (기본 -17 → -8)
    const teammate = bySeat.get(2)!;
    expect(teammate.mmrDelta).toBe(Math.round((teammate.mmrDelta ?? 0))); // 정수
    expect(teammate.mmrDelta).toBeGreaterThan(-17);
    expect(teammate.mmrDelta).toBeLessThanOrEqual(-1);
    // 탈주자: 패배 Elo + 추가 −10
    const abandoner = bySeat.get(0)!;
    expect(abandoner.abandoned).toBe(true);
    expect(abandoner.mmrDelta).toBeLessThanOrEqual(-10);
    expect(abandoner.mmrAfter).toBe(1200 + (abandoner.mmrDelta ?? 0));
  });

  it('탈주자가 이긴 팀에 있어도 탈주자 본인은 패배로 정산한다', () => {
    const players = [
      player(0, 'abandoner', false, true),
      player(1, 'opp1'),
      player(2, 'teammate'),
      player(3, 'opp3'),
    ];
    const ratings = new Map(
      ['abandoner', 'opp1', 'teammate', 'opp3'].map((id) => [
        id,
        { profileId: id, mmr: 1200, gamesPlayed: 20, wins: 10, peakMmr: 1200, updatedAt: 't' },
      ]),
    );
    const match = matchRecord({ id: 'abandon-win', winnerTeam: 0, players });
    const settlement = computeSettlement({ match, ratings, endedAt: 'e', finalizedAt: 'f' });
    const bySeat = new Map(settlement.players.map((p) => [p.seat, p]));
    expect(bySeat.get(0)!.mmrDelta).toBe(-16 - 10);
    expect(bySeat.get(2)!.mmrDelta).toBe(16); // 팀원은 승리 정상 반영
    expect(bySeat.get(1)!.mmrDelta).toBe(-16);
  });

  it('최소 레이팅(100) 아래로 내려가지 않는다', () => {
    const players = [player(0, 'low'), player(1, 'o1'), player(2, 'o2'), player(3, 'o3')];
    const ratings = new Map(
      ['low', 'o1', 'o2', 'o3'].map((id) => [
        id,
        { profileId: id, mmr: 100, gamesPlayed: 30, wins: 0, peakMmr: 1200, updatedAt: 't' },
      ]),
    );
    const match = matchRecord({ id: 'floor', winnerTeam: 1, players });
    const settlement = computeSettlement({ match, ratings, endedAt: 'e', finalizedAt: 'f' });
    expect(settlement.players.find((p) => p.seat === 0)!.mmrAfter).toBe(100);
    expect(settlement.players.find((p) => p.seat === 0)!.mmrDelta).toBe(0);
  });
});

describe('JsonFileMatchStore', () => {
  it('파일에 저장되고 재시작 후에도 레이팅·멱등 상태가 유지된다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'trickfour-store-'));
    const path = join(dir, 'matches.json');
    try {
      const store = new JsonFileMatchStore(path);
      seedRegularRatings(store);
      const match = matchRecord({ id: 'json-1' });
      store.saveMatch(match);
      const first = finalizeMatchRecord(store, { match, endedAt: 'e', finalizedAt: 'f' });
      expect(first.alreadyFinalized).toBe(false);

      const reopened = new JsonFileMatchStore(path);
      expect(reopened.getRating('u0').mmr).toBe(1216);
      expect(reopened.getRatingEvents('u0')).toHaveLength(1);
      expect(reopened.getMatch('json-1')!.finalizedAt).toBe('f');
      const again = finalizeMatchRecord(reopened, { match, endedAt: 'e2', finalizedAt: 'f2' });
      expect(again.alreadyFinalized).toBe(true);
      expect(reopened.getRating('u0').mmr).toBe(1216);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
