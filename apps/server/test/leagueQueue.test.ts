/**
 * 6단계 — 자동 2:2 페어 매칭 큐 · 규정/판정 · 명예의 전당 REST API 통합 테스트
 */

import { afterEach, describe, expect, it } from 'vitest';
import type { LeagueDetail } from '@trickfour/game-engine';
import type { LeagueQueueJoinResult, LeagueQueueSnapshot } from '../src/clans/leagueQueue';
import type { ClanDetail } from '../src/clans/types';
import type { MatchRecord } from '../src/persistence/types';
import { createTrickFourServer, type TrickFourServer } from '../src/server';
import { testConfig } from './helpers';

let server: TrickFourServer | null = null;
let httpUrl = '';
const NOW_BASE = Date.parse('2026-12-27T09:00:00.000Z');
let clockMs = NOW_BASE;

async function startServer(): Promise<TrickFourServer> {
  clockMs = NOW_BASE;
  const host = createTrickFourServer({
    config: testConfig({ port: 0, host: '127.0.0.1' }),
    clock: () => clockMs,
    logger: () => undefined,
  });
  const addr = await host.listen(0, '127.0.0.1');
  httpUrl = `http://127.0.0.1:${addr.port}`;
  server = host;
  return host;
}

afterEach(async () => {
  if (server) await server.close();
  server = null;
});

interface ApiResult<T> {
  status: number;
  body: T;
}

async function api<T = unknown>(
  method: string,
  path: string,
  token?: string | null,
  body?: unknown,
): Promise<ApiResult<T>> {
  const res = await fetch(`${httpUrl}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed as T };
}

interface Guest {
  token: string;
  userId: string;
  nickname: string;
}

async function guest(nickname: string): Promise<Guest> {
  const res = await api<{ token: string; user: { userId: string; nickname: string } }>('POST', '/auth/guest', null, {
    nickname,
  });
  expect(res.status).toBe(201);
  return { token: res.body.token, userId: res.body.user.userId, nickname: res.body.user.nickname };
}

async function makeClanWithLeague(options: {
  memberCount: number;
  rules?: Record<string, unknown>;
  draftLastRoundStartTeamIndex?: number | null;
  endsAt?: string | null;
  teamCount?: number;
}): Promise<{ leader: Guest; guests: Guest[]; clan: ClanDetail; league: LeagueDetail }> {
  const leader = await guest('길현');
  const members: Guest[] = [];
  for (let i = 1; i < options.memberCount; i += 1) members.push(await guest(`멤버${i}`));
  const created = await api<{ clan: ClanDetail }>('POST', '/clans', leader.token, {
    name: `6단계 클랜 ${Math.random().toString(36).slice(2, 6)}`,
    tag: `Q${Math.random().toString(36).slice(2, 4).toUpperCase()}`,
    joinPolicy: 'open',
  });
  expect(created.status).toBe(201);
  const clan = created.body.clan;
  for (const member of members) {
    const joined = await api<{ joined: boolean; clan: ClanDetail }>('POST', '/clans/join', member.token, {
      inviteCode: clan.inviteCode,
    });
    expect(joined.status).toBe(200);
  }
  const leagueRes = await api<{ league: LeagueDetail }>('POST', `/clans/${clan.id}/leagues`, leader.token, {
    title: '6단계 자동 매칭 리그',
    startDate: '2026-12-20',
    endDate: '2027-01-31',
    teamCount: options.teamCount ?? 2,
    draftMode: 'snake',
    ...(options.rules ? { rules: options.rules } : {}),
    ...(options.draftLastRoundStartTeamIndex !== undefined
      ? { draftLastRoundStartTeamIndex: options.draftLastRoundStartTeamIndex }
      : {}),
    ...(options.endsAt !== undefined ? { endsAt: options.endsAt } : {}),
  });
  expect(leagueRes.status).toBe(201);
  const league = leagueRes.body.league;
  const all = [leader, ...members];
  for (const member of all) {
    const res = await api<{ league: LeagueDetail }>('POST', `/leagues/${league.id}/join`, member.token);
    expect(res.status).toBe(200);
  }
  const captains = all.slice(0, league.teamCount);
  for (const captain of captains) {
    const res = await api<{ league: LeagueDetail }>('POST', `/leagues/${league.id}/captains`, leader.token, {
      userId: captain.userId,
      isCaptain: true,
    });
    expect(res.status).toBe(200);
  }
  const started = await api<{ league: LeagueDetail }>('POST', `/leagues/${league.id}/draft/start`, leader.token);
  expect(started.status).toBe(200);
  let current = started.body.league;
  let guard = 0;
  while (current.status === 'DRAFTING') {
    const captainId = current.draft.currentCaptainId;
    const target = current.draft.pool[0];
    if (!captainId || !target) throw new Error('draft state invalid');
    const captain = captains.find((c) => c.userId === captainId);
    if (!captain) throw new Error(`captain not found: ${captainId}`);
    const res = await api<{ league: LeagueDetail }>('POST', `/leagues/${league.id}/draft/pick`, captain.token, {
      userId: target.userId,
    });
    expect(res.status).toBe(200);
    current = res.body.league;
    guard += 1;
    if (guard > 100) throw new Error('draft runaway');
  }
  expect(current.status).toBe('ACTIVE');
  return { leader, guests: all, clan, league: current };
}

function tokenOf(guests: Guest[], userId: string): string {
  const found = guests.find((g) => g.userId === userId);
  if (!found) throw new Error(`guest not found: ${userId}`);
  return found.token;
}

function fakeRecord(info: LeagueQueueJoinResult['matched'][number], options: {
  winnerTeam: 0 | 1 | null;
  scoreTeam0: number;
  scoreTeam1: number;
  abandonedSeats?: number[];
}): MatchRecord {
  const ids = [...info.teamAPlayerIds, ...info.teamBPlayerIds];
  const names = [...info.teamAPlayerNicknames, ...info.teamBPlayerNicknames];
  // seats: 0 = A1, 1 = B1, 2 = A2, 3 = B2
  const seats = [ids[0]!, ids[2]!, ids[1]!, ids[3]!];
  const seatNames = [names[0]!, names[2]!, names[1]!, names[3]!];
  const abandoned = new Set(options.abandonedSeats ?? []);
  const endedAt = new Date(clockMs).toISOString();
  return {
    id: `sim-${info.matchId}`,
    mode: 'custom',
    rulesetVersion: 'test',
    status: 'completed',
    winnerTeam: options.winnerTeam,
    scoreTeam0: options.scoreTeam0,
    scoreTeam1: options.scoreTeam1,
    roundsPlayed: 1,
    isBotMatch: false,
    seedHash: null,
    startedAt: info.startedAt,
    endedAt,
    finalizedAt: null,
    players: [0, 1, 2, 3].map((seat) => ({
      seat: seat as 0 | 1 | 2 | 3,
      profileId: seats[seat]!,
      nickname: seatNames[seat]!,
      isBot: false,
      abandoned: abandoned.has(seat),
      mmrBefore: null,
      mmrAfter: null,
      mmrDelta: null,
    })),
  };
}

describe('6단계 자동 2:2 페어 매칭 큐 — solo/pair · 같은 조 금지 · FIFO · 도감 태그', () => {
  it('2인 페어 대기: 같은 조 페어끼리는 매칭되지 않고, 오래 기다린 페어가 먼저 다른 조와 매칭된다', async () => {
    const host = await startServer();
    const setup = await makeClanWithLeague({ memberCount: 8 });
    const [teamA, teamB] = setup.league.teams;
    expect(teamA!.members).toHaveLength(4);
    expect(teamB!.members).toHaveLength(4);
    const a0 = teamA!.members[0]!;
    const a1 = teamA!.members[1]!;
    const a2 = teamA!.members[2]!;
    const a3 = teamA!.members[3]!;
    const b0 = teamB!.members[0]!;
    const b1 = teamB!.members[1]!;
    const leagueId = setup.league.id;
    const guests = setup.guests;

    const empty = await api<{ queue: LeagueQueueSnapshot }>('GET', `/leagues/${leagueId}/queue`, tokenOf(guests, a0.userId));
    expect(empty.status).toBe(200);
    expect(empty.body.queue).toMatchObject({ priorityQueueMinutes: 15, pairs: [], solos: [], myEntry: null });

    // 같은 조 1번째 페어 — 상대가 없어 대기
    const joinA1 = await api<{ queue: LeagueQueueSnapshot } & LeagueQueueJoinResult>(
      'POST',
      `/leagues/${leagueId}/queue/join`,
      tokenOf(guests, a0.userId),
      { mode: 'pair', partnerId: a1.userId, isDexMatch: true },
    );
    expect(joinA1.status).toBe(200);
    expect(joinA1.body.matched).toEqual([]);
    expect(joinA1.body.queue.pairs).toHaveLength(1);
    expect(joinA1.body.queue.pairs[0]).toMatchObject({
      teamName: teamA!.name,
      isDexMatch: true,
      blocked: false,
      priority: false,
    });
    expect(joinA1.body.queue.myEntry).toMatchObject({ mode: 'pair', isDexMatch: true, blocked: false });

    // 같은 조 2번째 페어 — 1분 뒤 등록되어 A1 페어가 더 오래 기다린 상태
    clockMs += 60_000;
    const joinA2 = await api<LeagueQueueJoinResult>('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, a2.userId), {
      mode: 'pair',
      partnerId: a3.userId,
    });
    expect(joinA2.status).toBe(200);
    expect(joinA2.body.matched).toEqual([]);
    expect(joinA2.body.queue.pairs).toHaveLength(2);

    // 시간을 17분 흘려 선대기 우선 표시 확인 (A1 18분 · A2 17분)
    clockMs += 17 * 60_000;
    const waiting = await api<{ queue: LeagueQueueSnapshot }>('GET', `/leagues/${leagueId}/queue`);
    expect(waiting.body.queue.pairs.every((pair) => pair.priority)).toBe(true);
    expect(waiting.body.queue.pairs[0]!.waitedLabel).toBe('18분 0초');

    // 다른 조 페어가 들어오면 가장 오래 기다린 A1 페어와 FIFO 매칭
    const joinB = await api<LeagueQueueJoinResult & { league: LeagueDetail }>(
      'POST',
      `/leagues/${leagueId}/queue/join`,
      tokenOf(guests, b0.userId),
      { mode: 'pair', partnerId: b1.userId },
    );
    expect(joinB.status).toBe(200);
    expect(joinB.body.matched).toHaveLength(1);
    const matched = joinB.body.matched[0]!;
    expect(matched.teamAId).toBe(teamA!.id);
    expect(matched.teamBId).toBe(teamB!.id);
    expect([...matched.teamAPlayerIds].sort()).toEqual([a0.userId, a1.userId].sort());
    expect([...matched.teamBPlayerIds].sort()).toEqual([b0.userId, b1.userId].sort());
    expect(matched.isDexMatch).toBe(true);
    expect(matched.roomId).toBeTruthy();
    expect(matched.warnings).toEqual([]);

    // 대기열에는 A2 페어만 남는다
    expect(joinB.body.queue.pairs).toHaveLength(1);
    expect(joinB.body.queue.pairs[0]!.teamId).toBe(teamA!.id);
    expect(joinB.body.league.matches.some((m) => m.source === 'auto' && m.isDexMatch)).toBe(true);
    expect(host.leagueQueue.stats()).toMatchObject({ pairs: 1, solos: 0, queuedUsers: 2 });
    expect(host.leagueQueue.bindingForRoom(matched.roomId!)).toMatchObject({ matchId: matched.matchId });
    const room = host.rooms.getRoom(matched.roomId!);
    expect(room?.phase).toBe('active');
    expect(room?.mode).toBe('custom');

    // 방 정산 → 리그 경기 자동 기록 + 개인/조별 포인트 자동 갱신
    const info = joinB.body.matched[0]!;
    const handled = host.leagueQueue.handleRoomFinalized(
      info.roomId!,
      fakeRecord(info, { winnerTeam: 0, scoreTeam0: 120, scoreTeam1: 80 }),
    );
    expect(handled).toBe(true);
    const after = await api<{ league: LeagueDetail }>('GET', `/leagues/${leagueId}`, setup.leader.token);
    const recorded = after.body.league.matches.find((m) => m.id === info.matchId)!;
    expect(recorded).toMatchObject({
      status: 'completed',
      statusType: 'normal',
      scoreA: 120,
      scoreB: 80,
      winnerTeamId: teamA!.id,
      source: 'auto',
    });
    const a0Points = after.body.league.playerPoints.find((row) => row.userId === a0.userId)!;
    expect(a0Points).toMatchObject({ gamesPlayed: 1, wins: 1, basePoints: 3, totalPoints: 3 });
    expect(a0Points.dexProgressLabel).toBe('1/3');
    const b0Points = after.body.league.playerPoints.find((row) => row.userId === b0.userId)!;
    expect(b0Points).toMatchObject({ gamesPlayed: 1, losses: 1, basePoints: -1, totalPoints: -1 });
  });

  it('혼자 대기(solo): 같은 조 2명이 자동으로 페어 결성 → 다른 조 페어와 매칭된다', async () => {
    await startServer();
    const setup = await makeClanWithLeague({ memberCount: 4 });
    const [teamA, teamB] = setup.league.teams;
    const a0 = teamA!.members[0]!;
    const a1 = teamA!.members[1]!;
    const b0 = teamB!.members[0]!;
    const b1 = teamB!.members[1]!;
    const leagueId = setup.league.id;
    const guests = setup.guests;

    const s1 = await api<LeagueQueueJoinResult>('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, a0.userId), {
      mode: 'solo',
    });
    expect(s1.status).toBe(200);
    expect(s1.body.matched).toEqual([]);
    expect(s1.body.queue.solos).toHaveLength(1);
    expect(s1.body.queue.solos[0]).toMatchObject({ userId: a0.userId, teamName: teamA!.name });

    // 같은 조 두 번째 혼자 대기 → 자동 페어 결성 (아직 상대 없음)
    const s2 = await api<LeagueQueueJoinResult>('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, a1.userId), {
      mode: 'solo',
    });
    expect(s2.status).toBe(200);
    expect(s2.body.matched).toEqual([]);
    expect(s2.body.queue.solos).toHaveLength(0);
    expect(s2.body.queue.pairs).toHaveLength(1);
    expect([...s2.body.queue.pairs[0]!.userIds].sort()).toEqual([a0.userId, a1.userId].sort());

    // 다른 조도 혼자 2명 대기 → 자동 페어 결성 후 매칭
    const s3 = await api<LeagueQueueJoinResult>('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, b0.userId), {
      mode: 'solo',
    });
    expect(s3.body.matched).toEqual([]);
    const s4 = await api<LeagueQueueJoinResult>('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, b1.userId), {
      mode: 'solo',
      isDexMatch: true,
    });
    expect(s4.status).toBe(200);
    expect(s4.body.matched).toHaveLength(1);
    expect(s4.body.matched[0]).toMatchObject({
      teamAId: teamA!.id,
      teamBId: teamB!.id,
      isDexMatch: true,
    });
    expect([...s4.body.matched[0]!.teamAPlayerIds].sort()).toEqual([a0.userId, a1.userId].sort());
    expect([...s4.body.matched[0]!.teamBPlayerIds].sort()).toEqual([b0.userId, b1.userId].sort());
    expect(s4.body.queue.pairs).toHaveLength(0);
    expect(s4.body.queue.solos).toHaveLength(0);
  });

  it('대기 취소(leave)는 내 항목을 제거하고, 깨진 페어의 남은 한 명은 혼자 대기로 돌린다', async () => {
    await startServer();
    const setup = await makeClanWithLeague({ memberCount: 4 });
    const [teamA] = setup.league.teams;
    const a0 = teamA!.members[0]!;
    const a1 = teamA!.members[1]!;
    const leagueId = setup.league.id;
    const guests = setup.guests;
    await api('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, a0.userId), {
      mode: 'pair',
      partnerId: a1.userId,
    });
    const left = await api<{ queue: LeagueQueueSnapshot; league: LeagueDetail }>(
      'POST',
      `/leagues/${leagueId}/queue/leave`,
      tokenOf(guests, a0.userId),
    );
    expect(left.status).toBe(200);
    expect(left.body.queue.pairs).toHaveLength(0);
    expect(left.body.queue.solos).toHaveLength(1);
    expect(left.body.queue.solos[0]).toMatchObject({ userId: a1.userId, teamId: teamA!.id });
    expect(left.body.queue.myEntry).toBeNull();
  });
});

describe('6단계 규정 — 깐부 하루 제한(차단/페널티) · 최대 판수 차단', () => {
  it('깐부 하루 1회 제한 block: 1회 경기 후 같은 조합은 409 PARTNER_LIMIT_EXCEEDED, penalty 로 바꾸면 경고와 함께 허용', async () => {
    await startServer();
    const setup = await makeClanWithLeague({
      memberCount: 4,
      rules: { maxGamesPerPartnerPerDay: 1, partnerLimitMode: 'block' },
      draftLastRoundStartTeamIndex: 1,
      endsAt: '2030-01-01T00:00:00.000Z',
    });
    expect(setup.league.rules).toMatchObject({
      maxGamesPerPartnerPerDay: 1,
      partnerLimitMode: 'block',
      winPoints: 3,
      lossPoints: -1,
      dexBonusFull: 10,
      disasterScoreThreshold: 500,
    });
    expect(setup.league.draftLastRoundStartTeamIndex).toBe(1);
    expect(setup.league.endsAt).toBe('2030-01-01T00:00:00.000Z');

    const [teamA, teamB] = setup.league.teams;
    const a0 = teamA!.members[0]!;
    const a1 = teamA!.members[1]!;
    const b0 = teamB!.members[0]!;
    const b1 = teamB!.members[1]!;
    const leagueId = setup.league.id;
    const guests = setup.guests;
    await api('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, a0.userId), {
      mode: 'pair',
      partnerId: a1.userId,
    });
    const matched = await api<LeagueQueueJoinResult>('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, b0.userId), {
      mode: 'pair',
      partnerId: b1.userId,
    });
    expect(matched.body.matched).toHaveLength(1);
    const matchId = matched.body.matched[0]!.matchId;

    // 1회 경기 완료 (오늘 A0-A1 깐부 1회)
    const resolved = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${leagueId}/matches/${matchId}/resolve`,
      setup.leader.token,
      { type: 'normal', scoreA: 100, scoreB: 80 },
    );
    expect(resolved.status).toBe(200);
    // 2인 조라 1판 만에 도감 완성(+10) → 승 +3 + 도감 +10 = 13
    expect(resolved.body.league.playerPoints.find((r) => r.userId === a0.userId)?.totalPoints).toBe(13);

    // 같은 깐부 조합으로 다시 대기 → block: 409
    const blocked = await api<{ error: string; message: string }>(
      'POST',
      `/leagues/${leagueId}/queue/join`,
      tokenOf(guests, a0.userId),
      { mode: 'pair', partnerId: a1.userId },
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toBe('PARTNER_LIMIT_EXCEEDED');
    expect(blocked.body.message).toContain('깐부 하루 1회 제한');

    // 규정을 penalty 로 바꾸면 경고 플래그와 함께 대기·매칭 허용
    const patched = await api<{ league: LeagueDetail }>('PATCH', `/leagues/${leagueId}/settings`, setup.leader.token, {
      rules: { partnerLimitMode: 'penalty', partnerPenaltyWinPoints: -8, partnerPenaltyLossPoints: -5 },
    });
    expect(patched.status).toBe(200);
    expect(patched.body.league.rules.partnerLimitMode).toBe('penalty');
    const penalized = await api<{ warnings: string[] } & LeagueQueueJoinResult>(
      'POST',
      `/leagues/${leagueId}/queue/join`,
      tokenOf(guests, a0.userId),
      { mode: 'pair', partnerId: a1.userId },
    );
    expect(penalized.status).toBe(200);
    expect(penalized.body.matched).toEqual([]);
    expect(penalized.body.warnings.join(' ')).toContain('페널티');
    expect(penalized.body.queue.pairs[0]!.warnings.join(' ')).toContain('승 -8 / 패 -5');
  });

  it('개인 최대 1판 block: 1판 후 다음 대기는 409 MAX_GAMES_REACHED 로 차단된다', async () => {
    await startServer();
    const setup = await makeClanWithLeague({
      memberCount: 4,
      rules: { maxGamesPerPlayer: 1, maxGamesMode: 'block' },
    });
    const [teamA, teamB] = setup.league.teams;
    const a0 = teamA!.members[0]!;
    const a1 = teamA!.members[1]!;
    const b0 = teamB!.members[0]!;
    const b1 = teamB!.members[1]!;
    const leagueId = setup.league.id;
    const guests = setup.guests;
    await api('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, a0.userId), {
      mode: 'pair',
      partnerId: a1.userId,
    });
    const matched = await api<LeagueQueueJoinResult>('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, b0.userId), {
      mode: 'pair',
      partnerId: b1.userId,
    });
    const matchId = matched.body.matched[0]!.matchId;
    await api('POST', `/leagues/${leagueId}/matches/${matchId}/resolve`, setup.leader.token, {
      type: 'normal',
      scoreA: 100,
      scoreB: 70,
    });
    const blocked = await api<{ error: string }>('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, a0.userId), {
      mode: 'pair',
      partnerId: a1.userId,
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toBe('MAX_GAMES_REACHED');
  });
});

describe('6단계 판정 API · 명예의 전당', () => {
  it('재난/버그 판정: 500 미만은 무효(void), 일반 결과로 수정하면 순위표·개인 승점이 다시 반영된다', async () => {
    await startServer();
    const setup = await makeClanWithLeague({ memberCount: 4 });
    const [teamA, teamB] = setup.league.teams;
    const a0 = teamA!.members[0]!;
    const a1 = teamA!.members[1]!;
    const b0 = teamB!.members[0]!;
    const b1 = teamB!.members[1]!;
    const leagueId = setup.league.id;
    const guests = setup.guests;
    await api('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, a0.userId), {
      mode: 'pair',
      partnerId: a1.userId,
    });
    const matched = await api<LeagueQueueJoinResult>('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, b0.userId), {
      mode: 'pair',
      partnerId: b1.userId,
    });
    const matchId = matched.body.matched[0]!.matchId;

    const voided = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${leagueId}/matches/${matchId}/resolve`,
      setup.leader.token,
      { type: 'disaster', disasterScoreDiff: 120, scoreA: 300, scoreB: 180 },
    );
    expect(voided.status).toBe(200);
    const voidMatch = voided.body.league.matches.find((m) => m.id === matchId)!;
    expect(voidMatch).toMatchObject({ statusType: 'void_disaster', winnerTeamId: null, disasterScoreDiff: 120 });
    expect(voided.body.league.standings.every((row) => row.played === 0)).toBe(true);
    expect(voided.body.league.playerPoints.every((row) => row.gamesPlayed === 0)).toBe(true);

    // 결과 수정: 정상 종료 → 순위표·개인 승점 반영
    const normal = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${leagueId}/matches/${matchId}/resolve`,
      setup.leader.token,
      { type: 'normal', scoreA: 100, scoreB: 80 },
    );
    expect(normal.status).toBe(200);
    const normalMatch = normal.body.league.matches.find((m) => m.id === matchId)!;
    expect(normalMatch).toMatchObject({ statusType: 'normal', winnerTeamId: teamA!.id });
    const a0Row = normal.body.league.playerPoints.find((row) => row.userId === a0.userId)!;
    expect(a0Row.totalPoints).toBe(13); // 승 +3 + 2인 조 도감 완성 +10
  });

  it('탈주 몰수 판정 API 와 명예의 전당 등록/조회/권한 검증', async () => {
    await startServer();
    const setup = await makeClanWithLeague({ memberCount: 4 });
    const [teamA, teamB] = setup.league.teams;
    const a0 = teamA!.members[0]!;
    const a1 = teamA!.members[1]!;
    const b0 = teamB!.members[0]!;
    const b1 = teamB!.members[1]!;
    const leagueId = setup.league.id;
    const guests = setup.guests;
    await api('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, a0.userId), {
      mode: 'pair',
      partnerId: a1.userId,
    });
    const matched = await api<LeagueQueueJoinResult>('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, b0.userId), {
      mode: 'pair',
      partnerId: b1.userId,
    });
    const matchId = matched.body.matched[0]!.matchId;
    const forfeit = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${leagueId}/matches/${matchId}/resolve`,
      setup.leader.token,
      { type: 'forfeit', abandonedTeamId: teamA!.id },
    );
    expect(forfeit.status).toBe(200);
    expect(forfeit.body.league.matches.find((m) => m.id === matchId)).toMatchObject({
      statusType: 'forfeit',
      abandonedTeamId: teamA!.id,
      winnerTeamId: teamB!.id,
    });
    expect(forfeit.body.league.standings.find((row) => row.teamId === teamB!.id)?.wins).toBe(1);

    // 명예의 전당: 일반 멤버는 등록 불가, 잘못된 입력 400
    const memberToken = tokenOf(guests, b0.userId);
    const forbidden = await api<{ error: string }>('POST', `/clans/${setup.clan.id}/hall-of-fame`, memberToken, {
      season: '35회',
      championTeamName: '차단기 조',
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('NOT_CLAN_MANAGER');

    const invalid = await api<{ error: string }>('POST', `/clans/${setup.clan.id}/hall-of-fame`, setup.leader.token, {
      season: '',
      championTeamName: '',
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toBe('INVALID_INPUT');

    const created = await api<{ entry: { season: string; championTeamName: string; championCaptainNickname: string; mvpNickname: string; pointsKingNickname: string; pointsKingPoints: number; members: { nickname: string }[]; recordedAt: string }; entries: unknown[] }>(
      'POST',
      `/clans/${setup.clan.id}/hall-of-fame`,
      setup.leader.token,
      {
        season: '  35회  ',
        championTeamName: ' 차단기 조 ',
        championCaptainNickname: '불꽃전기',
        mvpNickname: '배선장인',
        pointsKingNickname: '길현',
        pointsKingPoints: 42,
        members: ['불꽃전기', { nickname: '배선장인' }, { nickname: '  ' }],
      },
    );
    expect(created.status).toBe(201);
    expect(created.body.entry).toMatchObject({
      season: '35회',
      championTeamName: '차단기 조',
      championCaptainNickname: '불꽃전기',
      mvpNickname: '배선장인',
      pointsKingNickname: '길현',
      pointsKingPoints: 42,
    });
    expect(created.body.entry.members.map((m) => m.nickname)).toEqual(['불꽃전기', '배선장인']);
    expect(created.body.entries).toHaveLength(1);

    const list = await api<{ clanId: string; entries: { season: string; championTeamName: string }[] }>(
      'GET',
      `/clans/${setup.clan.id}/hall-of-fame`,
    );
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ clanId: setup.clan.id });
    expect(list.body.entries[0]).toMatchObject({ season: '35회', championTeamName: '차단기 조' });

    const clanDetail = await api<{ clan: ClanDetail }>('GET', `/clans/${setup.clan.id}`, setup.leader.token);
    expect(clanDetail.body.clan.hallOfFame).toHaveLength(1);
  });

  it('리그 종료 시각(endsAt) 이전 시작 경기는 종료 후 결과 반영, 종료 후 새 대기는 거부된다', async () => {
    await startServer();
    const setup = await makeClanWithLeague({
      memberCount: 4,
      endsAt: new Date(NOW_BASE + 10 * 60_000).toISOString(),
    });
    const [teamA, teamB] = setup.league.teams;
    const a0 = teamA!.members[0]!;
    const a1 = teamA!.members[1]!;
    const b0 = teamB!.members[0]!;
    const b1 = teamB!.members[1]!;
    const leagueId = setup.league.id;
    const guests = setup.guests;
    await api('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, a0.userId), {
      mode: 'pair',
      partnerId: a1.userId,
    });
    const matched = await api<LeagueQueueJoinResult>('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, b0.userId), {
      mode: 'pair',
      partnerId: b1.userId,
    });
    const matchId = matched.body.matched[0]!.matchId;

    // 종료 시각 이후 → read 시 자동 종료되지만, 이미 시작된 경기의 결과는 인정
    clockMs += 11 * 60_000;
    const late = await api<{ league: LeagueDetail }>(
      'POST',
      `/leagues/${leagueId}/matches/${matchId}/resolve`,
      setup.leader.token,
      { type: 'normal', scoreA: 100, scoreB: 60 },
    );
    expect(late.status).toBe(200);
    const after = await api<{ league: LeagueDetail }>('GET', `/leagues/${leagueId}`, setup.leader.token);
    expect(after.body.league.status).toBe('COMPLETED');
    expect(after.body.league.matches.find((m) => m.id === matchId)?.status).toBe('completed');
    expect(after.body.league.championTeamId).toBe(teamA!.id);

    // 종료 후 새 대기는 409 LEAGUE_ENDED 또는 INVALID_STATUS
    const tooLate = await api<{ error: string }>('POST', `/leagues/${leagueId}/queue/join`, tokenOf(guests, a0.userId), {
      mode: 'pair',
      partnerId: a1.userId,
    });
    expect(tooLate.status).toBe(409);
    expect(['INVALID_STATUS', 'LEAGUE_ENDED']).toContain(tooLate.body.error);
  });
});
