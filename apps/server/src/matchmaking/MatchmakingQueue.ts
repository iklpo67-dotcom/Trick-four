/**
 * MatchmakingQueue — 일반전(casual)/랭크전(ranked) 분리 랜덤 매칭 큐
 *
 * docs/ARCHITECTURE.md §4.5, §8.3, §8.4:
 *  - 랭크전: Elo 허용 범위(matchmakingTolerance)를 대기 시간에 따라 점진 확대 → 4명 그룹핑
 *           → 3가지 2:2 분할 중 팀 평균 MMR 차가 최소인 배치
 *  - 일반전: MMR 무시, 대기 오래된 순 4명
 *  - 봇 충원: 대기 시간 초과 시(AI 봇 채우기 옵션 ON일 때만)
 *           일반전 기본 ON · 20초 후 / 랭크전 옵트인 · 60초 후, 팀당 최대 1봇(사람 2~3명+봇)
 *  - 연결이 끊긴 참가자는 queueDisconnectGraceMs 유예 후 자동 제거
 */

import { matchmakingTolerance } from '@trickfour/game-engine';
import type { ServerConfig } from '../config.js';
import type { MatchmadeEntrant, MatchmadeGroup, QueueEntry } from './types.js';

export interface EnqueueInput {
  userId: string;
  nickname: string;
  connectionId: string;
  mode: 'casual' | 'ranked';
  mmr: number;
  gamesPlayed: number;
  /** 미지정 시 일반전은 true, 랭크전은 false */
  allowBotFill?: boolean;
}

export interface MatchmakingQueueOptions {
  config: ServerConfig;
  clock?: () => number;
  newTicketId?: () => string;
  onMatched: (group: MatchmadeGroup) => void;
  onError?: (code: string, error: unknown) => void;
}

export interface EnqueueResult {
  ok: true;
  entry: QueueEntry;
  /** 이미 대기 중이던 경우 true */
  alreadyQueued: boolean;
}

export class MatchmakingQueue {
  private readonly entries = new Map<string, QueueEntry>();
  private readonly config: ServerConfig;
  private readonly clock: () => number;
  private readonly newTicketId: () => string;
  private readonly onMatched: (group: MatchmadeGroup) => void;
  private readonly onError?: (code: string, error: unknown) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticketSeq = 0;

  constructor(options: MatchmakingQueueOptions) {
    this.config = options.config;
    this.clock = options.clock ?? (() => Date.now());
    this.newTicketId = options.newTicketId ?? (() => `ticket-${(this.ticketSeq += 1)}-${Math.random().toString(36).slice(2, 8)}`);
    this.onMatched = options.onMatched;
    this.onError = options.onError;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (err) {
        this.onError?.('matchmaking_tick_failed', err);
      }
    }, Math.max(10, this.config.matchTickMs));
    // 서버 종료를 막지 않도록
    if (typeof this.timer === 'object' && this.timer !== null && 'unref' in this.timer) {
      (this.timer as { unref: () => void }).unref();
    }
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  enqueue(input: EnqueueInput, now: number = this.clock()): EnqueueResult {
    const existing = this.entries.get(input.userId);
    if (existing) {
      existing.connectionId = input.connectionId;
      existing.connected = true;
      existing.disconnectedAt = null;
      return { ok: true, entry: existing, alreadyQueued: true };
    }
    const entry: QueueEntry = {
      ticketId: this.newTicketId(),
      userId: input.userId,
      nickname: input.nickname,
      connectionId: input.connectionId,
      mode: input.mode,
      mmr: input.mmr,
      gamesPlayed: input.gamesPlayed,
      allowBotFill: input.allowBotFill ?? input.mode === 'casual',
      enqueuedAt: now,
      connected: true,
      disconnectedAt: null,
    };
    this.entries.set(input.userId, entry);
    return { ok: true, entry, alreadyQueued: false };
  }

  leave(userId: string): boolean {
    return this.entries.delete(userId);
  }

  has(userId: string): boolean {
    return this.entries.has(userId);
  }

  get(userId: string): QueueEntry | undefined {
    const entry = this.entries.get(userId);
    return entry ? { ...entry } : undefined;
  }

  /** 같은 모드 대기열에서의 1-based 순번 */
  position(userId: string): number {
    const entry = this.entries.get(userId);
    if (!entry) return 0;
    const sameMode = this.sortedByWait(entry.mode);
    return sameMode.findIndex((e) => e.userId === userId) + 1;
  }

  size(mode?: 'casual' | 'ranked'): number {
    if (!mode) return this.entries.size;
    let count = 0;
    for (const entry of this.entries.values()) if (entry.mode === mode) count += 1;
    return count;
  }

  list(): QueueEntry[] {
    return [...this.entries.values()].map((entry) => ({ ...entry }));
  }

  markDisconnected(connectionId: string): void {
    const now = this.clock();
    for (const entry of this.entries.values()) {
      if (entry.connectionId === connectionId && entry.connected) {
        entry.connected = false;
        entry.disconnectedAt = now;
      }
    }
  }

  markReconnected(userId: string, connectionId: string): void {
    const entry = this.entries.get(userId);
    if (!entry) return;
    entry.connected = true;
    entry.disconnectedAt = null;
    entry.connectionId = connectionId;
  }

  private sortedByWait(mode: 'casual' | 'ranked'): QueueEntry[] {
    return [...this.entries.values()]
      .filter((entry) => entry.mode === mode)
      .sort((a, b) => a.enqueuedAt - b.enqueuedAt || a.ticketId.localeCompare(b.ticketId));
  }

  /** 1회 매칭 틱 — 테스트에서는 시간을 인자로 직접 제어한다 */
  tick(now: number = this.clock()): void {
    // 연결 끊김 유예가 지난 참가자는 큐에서 제거
    for (const entry of [...this.entries.values()]) {
      if (!entry.connected && entry.disconnectedAt !== null) {
        if (now - entry.disconnectedAt >= this.config.queueDisconnectGraceMs) {
          this.entries.delete(entry.userId);
        }
      }
    }
    this.processMode('casual', now);
    this.processMode('ranked', now);
  }

  private processMode(mode: 'casual' | 'ranked', now: number): void {
    const pool = this.sortedByWait(mode).filter((entry) => entry.connected);
    if (pool.length === 0) return;
    const assigned = new Set<string>();

    if (mode === 'casual') {
      // MMR 무시: 대기 오래된 순으로 4명씩
      for (;;) {
        const four = pool.filter((e) => !assigned.has(e.userId)).slice(0, 4);
        if (four.length < 4) break;
        for (const e of four) assigned.add(e.userId);
        this.matchHumans(four, 'casual');
      }
    } else {
      // 랭크전: 허용 폭 점진 확대 + 팀 밸런싱
      for (const base of pool) {
        if (assigned.has(base.userId)) continue;
        const waitedSeconds = Math.max(0, (now - base.enqueuedAt) / 1000);
        const tolerance = matchmakingTolerance(waitedSeconds, this.config.tolerance);
        const within = pool.filter(
          (x) => !assigned.has(x.userId) && Math.abs(x.mmr - base.mmr) <= tolerance,
        );
        if (within.length < 4) continue;
        const others = within
          .filter((x) => x.userId !== base.userId)
          .sort(
            (a, b) =>
              Math.abs(a.mmr - base.mmr) - Math.abs(b.mmr - base.mmr) ||
              a.enqueuedAt - b.enqueuedAt ||
              a.ticketId.localeCompare(b.ticketId),
          );
        const group = [base, ...others.slice(0, 3)];
        for (const e of group) assigned.add(e.userId);
        this.matchHumans(group, 'ranked');
      }
    }

    // 봇 충원 (대기 시간 초과 + allowBotFill 옵트인)
    const threshold = mode === 'casual' ? this.config.botFillCasualMs : this.config.botFillRankedMs;
    const eligible = pool
      .filter((e) => !assigned.has(e.userId) && e.allowBotFill && now - e.enqueuedAt >= threshold)
      .sort((a, b) => a.enqueuedAt - b.enqueuedAt || a.ticketId.localeCompare(b.ticketId));

    if (mode === 'casual') {
      while (eligible.length > 0) {
        const group = eligible.splice(0, Math.min(3, eligible.length));
        for (const e of group) assigned.add(e.userId);
        this.matchWithBots(group, 'casual');
      }
    } else {
      // 랭크전: 사람 2~3명 + 봇 (팀당 봇 1명). 사람이 1명뿐이면 계속 대기.
      while (eligible.length >= 2) {
        const first = eligible.shift()!;
        const rest = eligible
          .slice()
          .sort((a, b) => Math.abs(a.mmr - first.mmr) - Math.abs(b.mmr - first.mmr) || a.enqueuedAt - b.enqueuedAt);
        const take = Math.min(2, rest.length);
        const chosen = rest.slice(0, take);
        for (const e of chosen) {
          const idx = eligible.findIndex((x) => x.userId === e.userId);
          if (idx >= 0) eligible.splice(idx, 1);
        }
        const group = [first, ...chosen];
        for (const e of group) assigned.add(e.userId);
        this.matchWithBots(group, 'ranked');
      }
    }
  }

  private toEntrant(entry: QueueEntry): MatchmadeEntrant {
    return { userId: entry.userId, nickname: entry.nickname, connectionId: entry.connectionId };
  }

  private matchHumans(entries: QueueEntry[], mode: 'casual' | 'ranked'): void {
    const [a, b, c, d] = entries as [QueueEntry, QueueEntry, QueueEntry, QueueEntry];
    // 3가지 2:2 분할 중 팀 평균 MMR 차가 최소인 배치 (동률이면 먼저 나온 배치)
    const partitions: [QueueEntry, QueueEntry, QueueEntry, QueueEntry][] = [
      [a, b, c, d], // 팀A {a,c} vs 팀B {b,d}
      [a, c, b, d], // 팀A {a,b} vs 팀B {c,d}
      [a, d, b, c], // 팀A {a,d} vs 팀B {b,c}
    ];
    let best = partitions[0]!;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (const p of partitions) {
      const avgA = (p[0].mmr + p[2].mmr) / 2;
      const avgB = (p[1].mmr + p[3].mmr) / 2;
      const diff = Math.abs(avgA - avgB);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = p;
      }
    }
    this.emitMatch(mode, best.map((entry) => this.toEntrant(entry)));
  }

  private matchWithBots(entries: QueueEntry[], mode: 'casual' | 'ranked'): void {
    if (entries.length === 0 || entries.length > 3) return;
    const seats: (MatchmadeEntrant | null)[] = [null, null, null, null];
    entries.forEach((entry, index) => {
      seats[index] = this.toEntrant(entry);
    });
    this.emitMatch(mode, seats);
  }

  private emitMatch(mode: 'casual' | 'ranked', seats: (MatchmadeEntrant | null)[]): void {
    // 중복 배정 방지: 매칭된 참가자를 큐에서 먼저 제거한다
    for (const seat of seats) {
      if (seat) this.entries.delete(seat.userId);
    }
    try {
      this.onMatched({ mode, seats });
    } catch (err) {
      this.onError?.('on_matched_failed', err);
    }
  }
}
