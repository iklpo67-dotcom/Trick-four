import { describe, expect, it } from 'vitest';
import { MatchmakingQueue } from '../src/matchmaking/MatchmakingQueue';
import type { MatchmadeGroup } from '../src/matchmaking/types';
import { testConfig } from './helpers';

function makeQueue(overrides: Parameters<typeof testConfig>[0] = {}) {
  let now = 1_000_000;
  const groups: MatchmadeGroup[] = [];
  const config = testConfig({
    matchTickMs: 10,
    botFillCasualMs: 20_000,
    botFillRankedMs: 60_000,
    queueDisconnectGraceMs: 30_000,
    tolerance: { base: 100, growthPerSecond: 10, max: 600 },
    ...overrides,
  });
  const queue = new MatchmakingQueue({
    config,
    clock: () => now,
    onMatched: (group) => groups.push(group),
  });
  let seq = 0;
  const enqueue = (userId: string, mode: 'casual' | 'ranked', mmr = 1200, allowBotFill?: boolean) => {
    seq += 1;
    return queue.enqueue(
      {
        userId,
        nickname: `유저${seq}`,
        connectionId: `conn-${userId}`,
        mode,
        mmr,
        gamesPlayed: 5,
        ...(allowBotFill !== undefined ? { allowBotFill } : {}),
      },
      now,
    );
  };
  return {
    queue,
    groups,
    enqueue,
    advance: (ms: number) => {
      now += ms;
    },
    now: () => now,
    tick: () => queue.tick(now),
  };
}

describe('MatchmakingQueue — 사람 매칭', () => {
  it('일반전: 대기 오래된 4명이 즉시 매칭되고 팀 밸런싱된다', () => {
    const q = makeQueue();
    q.enqueue('a', 'casual', 1200);
    q.enqueue('b', 'casual', 1250);
    q.advance(10);
    q.enqueue('c', 'casual', 1150);
    q.enqueue('d', 'casual', 1300);
    q.tick();
    expect(q.groups).toHaveLength(1);
    const group = q.groups[0]!;
    expect(group.mode).toBe('casual');
    expect(group.seats.every((s) => s !== null)).toBe(true);
    const mmrs = group.seats.map((s) => s!.userId);
    expect(new Set(mmrs).size).toBe(4);
    // 팀 평균 차 최소 배치인지: 가능한 3분할 중 최소
    const byUser: Record<string, number> = { a: 1200, b: 1250, c: 1150, d: 1300 };
    const seatMmr = group.seats.map((s) => byUser[s!.userId]!);
    const diff = Math.abs((seatMmr[0]! + seatMmr[2]!) / 2 - (seatMmr[1]! + seatMmr[3]!) / 2);
    expect(diff).toBeLessThanOrEqual(0.0001);
    expect(q.queue.size()).toBe(0);
  });

  it('랭크전: 허용 폭이 대기 시간에 따라 넓어지다가 4명이 묶인다', () => {
    const q = makeQueue();
    q.enqueue('p1', 'ranked', 1200);
    q.enqueue('p2', 'ranked', 1350);
    q.enqueue('p3', 'ranked', 1700);
    q.enqueue('p4', 'ranked', 1900);
    q.tick();
    expect(q.groups).toHaveLength(0); // tol 100: 1350-1200=150 > 100
    q.advance(5_000); // tol 150 ≤ 1350-1200 → 1200 기준 2명뿐
    q.tick();
    expect(q.groups).toHaveLength(0);
    q.advance(20_000); // tol 350: 1200→1350(150),1700(500) no
    q.tick();
    expect(q.groups).toHaveLength(0);
    q.advance(25_000); // 총 50초 → tol 600: 1350 기준 모두 600 이내
    q.tick();
    expect(q.groups).toHaveLength(1);
    const group = q.groups[0]!;
    expect(group.mode).toBe('ranked');
    const seatMmrs = group.seats.map((s) => ({ p1: 1200, p2: 1350, p3: 1700, p4: 1900 }[s!.userId]));
    const diffA = Math.abs((seatMmrs[0]! + seatMmrs[2]!) / 2 - (seatMmrs[1]! + seatMmrs[3]!) / 2);
    const allDifferences = [
      [seatMmrs[0]!, seatMmrs[2]!, seatMmrs[1]!, seatMmrs[3]!],
      [seatMmrs[0]!, seatMmrs[1]!, seatMmrs[2]!, seatMmrs[3]!],
      [seatMmrs[0]!, seatMmrs[3]!, seatMmrs[1]!, seatMmrs[2]!],
    ].map(([a, c, b, d]) => Math.abs((a! + c!) / 2 - (b! + d!) / 2));
    expect(diffA).toBeLessThanOrEqual(Math.min(...allDifferences) + 0.0001);
  });

  it('일반전 8명은 중복 없이 2개 매치로 나뉜다', () => {
    const q = makeQueue();
    for (const id of ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8']) q.enqueue(id, 'casual');
    q.advance(1);
    q.tick();
    expect(q.groups).toHaveLength(2);
    const all = q.groups.flatMap((g) => g.seats.map((s) => s!.userId));
    expect(all).toHaveLength(8);
    expect(new Set(all).size).toBe(8);
    expect(q.queue.size()).toBe(0);
  });

  it('취소(leave)한 참가자는 매칭되지 않는다', () => {
    const q = makeQueue();
    q.enqueue('a', 'casual');
    q.enqueue('b', 'casual');
    q.enqueue('c', 'casual');
    q.enqueue('d', 'casual');
    expect(q.queue.leave('d')).toBe(true);
    q.tick();
    expect(q.groups).toHaveLength(0);
    q.enqueue('e', 'casual');
    q.tick();
    expect(q.groups).toHaveLength(1);
    expect(q.groups[0]!.seats.map((s) => s!.userId).sort()).toEqual(['a', 'b', 'c', 'e']);
  });
});

describe('MatchmakingQueue — AI 봇 충원', () => {
  it('일반전은 기본 ON: 20초 대기 후 봇으로 채워진다', () => {
    const q = makeQueue();
    q.enqueue('solo', 'casual');
    q.advance(19_999);
    q.tick();
    expect(q.groups).toHaveLength(0);
    q.advance(1);
    q.tick();
    expect(q.groups).toHaveLength(1);
    const group = q.groups[0]!;
    expect(group.seats.filter((s) => s === null)).toHaveLength(3);
    expect(group.seats[0]!.userId).toBe('solo');
    expect(q.queue.size()).toBe(0);
  });

  it('일반전 3명 + 봇 1명으로 채운다', () => {
    const q = makeQueue();
    q.enqueue('h1', 'casual');
    q.enqueue('h2', 'casual');
    q.enqueue('h3', 'casual');
    q.advance(20_000);
    q.tick();
    expect(q.groups).toHaveLength(1);
    const group = q.groups[0]!;
    expect(group.seats.filter((s) => s !== null)).toHaveLength(3);
    expect(group.seats.filter((s) => s === null)).toHaveLength(1);
    expect(q.queue.size()).toBe(0);
  });

  it('일반전: 봇 채우기 옵션을 끈 참가자는 봇 충원 대상에서 빠진다', () => {
    const q = makeQueue();
    q.enqueue('h1', 'casual', 1200, true);
    q.enqueue('h2', 'casual', 1200, true);
    q.enqueue('noBots', 'casual', 1200, false);
    q.advance(20_000);
    q.tick();
    expect(q.groups).toHaveLength(1);
    const group = q.groups[0]!;
    expect(group.seats.filter((s) => s !== null)).toHaveLength(2);
    expect(group.seats.filter((s) => s === null)).toHaveLength(2);
    expect(group.seats.map((s) => s?.userId)).not.toContain('noBots');
    expect(q.queue.size()).toBe(1); // noBots는 계속 대기
  });

  it('랭크전은 기본 OFF: 옵트인 없이는 아무리 기다려도 봇이 채우지 않는다', () => {
    const q = makeQueue();
    q.enqueue('r1', 'ranked', 1200);
    q.enqueue('r2', 'ranked', 1200);
    q.advance(600_000);
    q.tick();
    expect(q.groups).toHaveLength(0);
    expect(q.queue.size()).toBe(2);
  });

  it('랭크전 옵트인: 60초 후 사람 2명 + 봇 2명 (팀당 봇 1명)', () => {
    const q = makeQueue();
    q.enqueue('r1', 'ranked', 1200, true);
    q.enqueue('r2', 'ranked', 1250, true);
    q.advance(59_999);
    q.tick();
    expect(q.groups).toHaveLength(0);
    q.advance(1);
    q.tick();
    expect(q.groups).toHaveLength(1);
    const group = q.groups[0]!;
    expect(group.mode).toBe('ranked');
    expect(group.seats[0]).not.toBeNull();
    expect(group.seats[1]).not.toBeNull();
    expect(group.seats[2]).toBeNull();
    expect(group.seats[3]).toBeNull();
  });

  it('랭크전 옵트인: 사람 3명이면 좌석 0·1·2 + 봇 1명 (팀당 봇 1명 유지)', () => {
    const q = makeQueue();
    q.enqueue('r1', 'ranked', 1200, true);
    q.enqueue('r2', 'ranked', 1210, true);
    q.enqueue('r3', 'ranked', 1220, true);
    q.advance(60_000);
    q.tick();
    expect(q.groups).toHaveLength(1);
    const group = q.groups[0]!;
    expect([group.seats[0], group.seats[1], group.seats[2]].every((s) => s !== null)).toBe(true);
    expect(group.seats[3]).toBeNull();
    // 팀 {0,2} 사람 2명 / 팀 {1,3} 사람 1명 + 봇 1명 → 팀당 봇 1명 이하
  });

  it('랭크전 옵트인: 사람이 1명뿐이면 봇 충원하지 않는다', () => {
    const q = makeQueue();
    q.enqueue('r1', 'ranked', 1200, true);
    q.advance(120_000);
    q.tick();
    expect(q.groups).toHaveLength(0);
    expect(q.queue.size()).toBe(1);
  });
});

describe('MatchmakingQueue — 연결 상태', () => {
  it('연결이 끊긴 참가자는 매칭 대상에서 빠지고, 유예 후 큐에서 제거된다', () => {
    const q = makeQueue();
    q.enqueue('a', 'casual', 1200, false);
    q.enqueue('b', 'casual', 1200, false);
    q.enqueue('c', 'casual', 1200, false);
    q.enqueue('d', 'casual', 1200, false);
    q.queue.markDisconnected('conn-d');
    q.tick();
    expect(q.groups).toHaveLength(0);
    expect(q.queue.size()).toBe(4); // 아직 유예 중
    q.advance(29_999);
    q.tick();
    expect(q.queue.size()).toBe(4);
    q.advance(1);
    q.tick();
    expect(q.queue.size()).toBe(3);
    expect(q.queue.has('d')).toBe(false);
  });

  it('유예 안에 재접속하면 다시 큐에 남아 매칭된다', () => {
    const q = makeQueue();
    for (const id of ['a', 'b', 'c', 'd']) q.enqueue(id, 'casual', 1200, false);
    q.queue.markDisconnected('conn-a');
    q.advance(10_000);
    q.queue.markReconnected('a', 'conn-a2');
    q.tick();
    expect(q.groups).toHaveLength(1);
    expect(q.groups[0]!.seats.map((s) => s!.userId).sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('이미 대기 중인 사용자의 재요청은 같은 티켓을 돌려준다', () => {
    const q = makeQueue();
    const first = q.enqueue('a', 'casual');
    const second = q.enqueue('a', 'casual');
    expect(second.alreadyQueued).toBe(true);
    expect(second.entry.ticketId).toBe(first.entry.ticketId);
    expect(q.queue.size()).toBe(1);
  });
});
