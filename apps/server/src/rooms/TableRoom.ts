/**
 * TableRoom — 1매치 = 1룸. 서버 권위 상태 보관·액션 라우팅·좌석별 뷰 전송·타이머·재접속·봇 대리를 담당한다.
 *
 * - GameState는 이 객체 메모리에만 두고, 클라이언트에는 getPlayerView(state, seat) 결과만 보낸다.
 * - 클라이언트 메시지는 엔진 순수 함수(playCards 등)로만 상태를 바꾸며,
 *   성공할 때마다 stateVersion이 +1 되고 좌석별 뷰를 다시 보낸다.
 * - 연결 끊김 → 유예(disconnectGraceMs) → AI 봇 대리 → 복귀 시 즉시 제어권 반환.
 * - 턴 타임아웃이 누적(botTakeoverAfterTimeouts)되면 AI 봇 대리로 전환.
 * - 매치 종료(MATCH_END) 시 멱등 Elo 정산(finalizeMatchRecord)을 수행한다.
 */

import { createHash } from 'node:crypto';
import {
  type BotAction,
  type GamePhase,
  GameRuleError,
  type GameState,
  type PlayerView,
  SEATS,
  type Seat,
  beginNextRound,
  chooseBotAction,
  chooseDragonGift,
  chooseTimeoutAction,
  createMatch,
  decideGrandCall,
  decideSmallCall,
  getPlayerView,
  pass,
  playCards,
  submitExchange,
} from '@trickfour/game-engine';
import type { SessionUser } from '../auth/types.js';
import type { ServerConfig } from '../config.js';
import type { ClientAction, GameMode, ServerMessage, SeatInfo } from '../protocol.js';
import { type FinalizeOutcome, type MatchRecord, type MatchStore } from '../persistence/types.js';
import { finalizeMatchRecord, type SettlementPolicy } from '../persistence/finalize.js';

export interface RoomPlayer {
  seat: Seat;
  userId: string | null;
  nickname: string;
  isBot: boolean;
  isHost: boolean;
  ready: boolean;
  connectionId: string | null;
  connected: boolean;
  botControlled: boolean;
  abandoned: boolean;
  /** 매치 내 턴 타임아웃 누적 횟수 */
  timeouts: number;
  disconnectedAt: number | null;
  botTakeoverAt: number | null;
  joinedAt: number;
}

export type RoomPhase = 'lobby' | 'active' | 'ended';

export interface ActionLogEntry {
  seq: number;
  at: number;
  seat: Seat;
  source: 'human' | 'bot' | 'timeout' | 'system';
  actionType: string;
  payload: unknown;
  stateVersion: number;
}

export interface TableRoomDeps {
  id: string;
  mode: GameMode;
  inviteCode: string | null;
  config: ServerConfig;
  store: MatchStore;
  /** 덱 셔플/다음 라운드용 난수원 (0..1) */
  rng: () => number;
  clock?: () => number;
  send: (connectionId: string, message: ServerMessage) => void;
  newId: () => string;
  /** 연결이 좌석에 묶였을 때 게이트웨이에 알림 */
  onConnectionBound?: (connectionId: string, roomId: string, seat: Seat) => void;
  /** 로비가 비었거나 종료된 방의 연결이 모두 끊겼을 때 정리 요청 */
  onRoomClosed?: (room: TableRoom) => void;
  /** 매치 정산 완료 콜백 (로깅/통계용) */
  onMatchFinalized?: (room: TableRoom, record: MatchRecord, outcome: FinalizeOutcome) => void;
  onError?: (code: string, error: unknown) => void;
  /** Elo/탈주 정책 오버라이드 (테스트용) */
  policy?: Partial<SettlementPolicy>;
}

export type ActionResult =
  | { ok: true; stateVersion: number }
  | { ok: false; code: string; message: string };

export interface ReconnectResult {
  ok: boolean;
  seat?: Seat;
  code?: string;
  message?: string;
}

const MAX_PROCESSED_ACTION_IDS = 512;

export class TableRoom {
  readonly id: string;
  readonly mode: GameMode;
  readonly inviteCode: string | null;
  readonly createdAt: number;

  phase: RoomPhase = 'lobby';
  hostSeat: Seat | null = null;
  seats: (RoomPlayer | null)[] = [null, null, null, null];

  /** 서버 권위 상태 — 절대 통째로 클라이언트에 보내지 않는다 */
  state: GameState | null = null;
  stateVersion = 0;
  matchId: string | null = null;
  matchStartedAt: string | null = null;
  seedHash: string | null = null;
  actionLog: ActionLogEntry[] = [];
  endedAt: number | null = null;

  private readonly config: ServerConfig;
  private readonly store: MatchStore;
  private readonly rng: () => number;
  private readonly clock: () => number;
  private readonly sendFn: (connectionId: string, message: ServerMessage) => void;
  private readonly newId: () => string;
  private readonly deps: TableRoomDeps;

  private processedActionIds = new Set<string>();
  private processedOrder: string[] = [];

  private botTimer: ReturnType<typeof setTimeout> | null = null;
  private decisionTimer: ReturnType<typeof setTimeout> | null = null;
  private roundTimer: ReturnType<typeof setTimeout> | null = null;
  private cleanupTimer: ReturnType<typeof setTimeout> | null = null;
  private graceTimers = new Map<Seat, ReturnType<typeof setTimeout>>();

  private deadline: { seats: Seat[]; deadlineEpochMs: number; phase: GamePhase } | null = null;
  private destroyed = false;

  constructor(deps: TableRoomDeps) {
    this.deps = deps;
    this.id = deps.id;
    this.mode = deps.mode;
    this.inviteCode = deps.inviteCode;
    this.config = deps.config;
    this.store = deps.store;
    this.rng = deps.rng;
    this.clock = deps.clock ?? (() => Date.now());
    this.sendFn = deps.send;
    this.newId = deps.newId;
    this.createdAt = this.clock();
  }

  // -------------------------------------------------------------------------
  // 로비 (친선 방 / 매칭 룸 공통)
  // -------------------------------------------------------------------------

  addHuman(
    user: Pick<SessionUser, 'userId' | 'nickname'>,
    connectionId: string,
    options: { seat?: Seat; ready?: boolean } = {},
  ): { ok: true; seat: Seat } | { ok: false; code: string; message: string } {
    if (this.phase !== 'lobby') {
      return { ok: false, code: 'ROOM_STARTED', message: '이미 시작된 방에는 참가할 수 없습니다.' };
    }
    const existingSeat = SEATS.find((s) => this.seats[s]?.userId === user.userId);
    if (existingSeat !== undefined) {
      // 같은 사용자의 재접속/중복 입장 → 기존 좌석에 새 연결을 붙인다
      const player = this.seats[existingSeat]!;
      player.connectionId = connectionId;
      player.connected = true;
      this.deps.onConnectionBound?.(connectionId, this.id, existingSeat);
      this.sendFn(connectionId, this.roomInfoMessage());
      this.broadcastRoomInfo();
      return { ok: true, seat: existingSeat };
    }
    let seat: Seat | undefined;
    if (options.seat !== undefined) {
      if (this.seats[options.seat]) return { ok: false, code: 'SEAT_TAKEN', message: '이미 사용 중인 좌석입니다.' };
      seat = options.seat;
    } else {
      seat = SEATS.find((s) => this.seats[s] === null);
    }
    if (seat === undefined) return { ok: false, code: 'ROOM_FULL', message: '방이 가득 찼습니다.' };

    const isHost = this.hostSeat === null;
    const player: RoomPlayer = {
      seat,
      userId: user.userId,
      nickname: user.nickname,
      isBot: false,
      isHost,
      ready: options.ready === true,
      connectionId,
      connected: true,
      botControlled: false,
      abandoned: false,
      timeouts: 0,
      disconnectedAt: null,
      botTakeoverAt: null,
      joinedAt: this.clock(),
    };
    this.seats[seat] = player;
    if (isHost) this.hostSeat = seat;
    this.deps.onConnectionBound?.(connectionId, this.id, seat);
    this.sendFn(connectionId, this.roomInfoMessage());
    this.broadcastRoomInfo();
    return { ok: true, seat };
  }

  addBot(seat?: Seat): { ok: true; seat: Seat } | { ok: false; code: string; message: string } {
    if (this.phase !== 'lobby') return { ok: false, code: 'ROOM_STARTED', message: '로비에서만 봇을 추가할 수 있습니다.' };
    let target: Seat | undefined;
    if (seat !== undefined) {
      if (this.seats[seat]) return { ok: false, code: 'SEAT_TAKEN', message: '이미 사용 중인 좌석입니다.' };
      target = seat;
    } else {
      target = SEATS.find((s) => this.seats[s] === null);
    }
    if (target === undefined) return { ok: false, code: 'ROOM_FULL', message: '빈 좌석이 없습니다.' };
    this.seats[target] = {
      seat: target,
      userId: null,
      nickname: `봇${target + 1}`,
      isBot: true,
      isHost: false,
      ready: true,
      connectionId: null,
      connected: true,
      botControlled: false,
      abandoned: false,
      timeouts: 0,
      disconnectedAt: null,
      botTakeoverAt: null,
      joinedAt: this.clock(),
    };
    this.broadcastRoomInfo();
    return { ok: true, seat: target };
  }

  fillBots(): number {
    let added = 0;
    for (const seat of SEATS) {
      if (this.phase !== 'lobby') break;
      if (this.seats[seat] === null) {
        const res = this.addBot(seat);
        if (res.ok) added += 1;
      }
    }
    return added;
  }

  removeBot(seat: Seat): { ok: boolean; code?: string; message?: string } {
    if (this.phase !== 'lobby') return { ok: false, code: 'ROOM_STARTED', message: '로비에서만 봇을 제거할 수 있습니다.' };
    const player = this.seats[seat];
    if (!player || !player.isBot) return { ok: false, code: 'NOT_A_BOT', message: '해당 좌석은 봇이 아닙니다.' };
    this.seats[seat] = null;
    this.broadcastRoomInfo();
    return { ok: true };
  }

  setReady(seat: Seat, ready: boolean): { ok: boolean; code?: string; message?: string } {
    if (this.phase !== 'lobby') return { ok: false, code: 'ROOM_STARTED', message: '이미 시작된 방입니다.' };
    const player = this.seats[seat];
    if (!player || player.isBot) return { ok: false, code: 'NOT_IN_ROOM', message: '플레이어가 아닙니다.' };
    player.ready = ready;
    this.broadcastRoomInfo();
    return { ok: true };
  }

  startMatch(options: { startedBy?: Seat } = {}): ActionResult {
    if (this.phase === 'ended') return { ok: false, code: 'MATCH_ENDED', message: '이미 종료된 방입니다.' };
    if (this.phase === 'active') return { ok: false, code: 'MATCH_ALREADY_STARTED', message: '이미 시작된 방입니다.' };
    if (options.startedBy !== undefined && this.mode === 'custom' && this.hostSeat !== options.startedBy) {
      return { ok: false, code: 'NOT_HOST', message: '방장만 게임을 시작할 수 있습니다.' };
    }
    for (const seat of SEATS) {
      if (!this.seats[seat]) return { ok: false, code: 'ROOM_NOT_FULL', message: '4개 좌석이 모두 채워져야 합니다.' };
    }
    if (this.mode === 'custom') {
      const notReady = SEATS.some((s) => {
        const p = this.seats[s]!;
        return !p.isBot && !p.ready;
      });
      if (notReady) return { ok: false, code: 'NOT_ALL_READY', message: '모든 플레이어가 준비 완료해야 합니다.' };
    }

    const now = this.clock();
    const matchId = this.newId();
    this.matchId = matchId;
    this.matchStartedAt = new Date(now).toISOString();
    this.phase = 'active';
    this.seedHash = createHash('sha256')
      .update(`${matchId}:${this.matchStartedAt}:${this.rng()}`)
      .digest('hex');
    this.state = createMatch({ rng: this.rng, targetScore: this.config.targetScore });
    this.stateVersion = 1;
    this.actionLog = [];

    // 매치 기록(in_progress) 저장
    const initialRecord: MatchRecord = {
      id: matchId,
      mode: this.mode,
      rulesetVersion: this.state.rulesetVersion,
      status: 'in_progress',
      winnerTeam: null,
      scoreTeam0: 0,
      scoreTeam1: 0,
      roundsPlayed: 0,
      isBotMatch: this.seats.some((p) => p?.isBot === true),
      seedHash: this.seedHash,
      startedAt: this.matchStartedAt,
      endedAt: null,
      finalizedAt: null,
      players: SEATS.map((seat) => {
        const p = this.seats[seat]!;
        return {
          seat,
          profileId: p.isBot ? null : p.userId,
          nickname: p.nickname,
          isBot: p.isBot,
          abandoned: false,
          mmrBefore: null,
          mmrAfter: null,
          mmrDelta: null,
        };
      }),
    };
    this.store.saveMatch(initialRecord);

    this.broadcast({
      type: 'matchStarted',
      roomId: this.id,
      matchId,
      mode: this.mode,
      stateVersion: this.stateVersion,
      seats: SEATS.map((seat) => {
        const p = this.seats[seat]!;
        return { seat, nickname: p.nickname, isBot: p.isBot };
      }),
    });
    this.broadcastRoomInfo();
    this.broadcastConnection();
    this.broadcastViews();
    this.schedule();
    return { ok: true, stateVersion: this.stateVersion };
  }

  // -------------------------------------------------------------------------
  // 액션 처리 (권위 판정)
  // -------------------------------------------------------------------------

  findSeatByConnection(connectionId: string): Seat | undefined {
    return SEATS.find((s) => this.seats[s]?.connectionId === connectionId) ?? undefined;
  }

  findSeatByUser(userId: string): Seat | undefined {
    return SEATS.find((s) => {
      const p = this.seats[s];
      return p !== undefined && p !== null && !p.isBot && p.userId === userId;
    });
  }

  handleAction(
    connectionId: string,
    actionId: unknown,
    expectedStateVersion: unknown,
    action: unknown,
  ): ActionResult {
    const seat = this.findSeatByConnection(connectionId);
    if (seat === undefined) return { ok: false, code: 'NOT_IN_ROOM', message: '이 방의 플레이어가 아닙니다.' };
    const player = this.seats[seat]!;
    if (this.phase === 'lobby' || !this.state) {
      return { ok: false, code: 'MATCH_NOT_STARTED', message: '아직 게임이 시작되지 않았습니다.' };
    }
    if (this.phase === 'ended') return { ok: false, code: 'MATCH_ENDED', message: '이미 종료된 매치입니다.' };
    if (player.abandoned) return { ok: false, code: 'ABANDONED', message: '탈주 처리된 좌석입니다.' };
    if (player.botControlled) return { ok: false, code: 'BOT_CONTROLLED', message: '현재 AI 봇이 대리 중입니다. 재접속 후 조종권이 돌아옵니다.' };
    if (typeof actionId !== 'string' || actionId.length === 0 || actionId.length > 128) {
      return { ok: false, code: 'INVALID_ACTION_ID', message: 'actionId가 필요합니다.' };
    }
    if (this.processedActionIds.has(actionId)) {
      return { ok: false, code: 'DUPLICATE_ACTION', message: '이미 처리된 액션입니다.' };
    }
    if (expectedStateVersion !== undefined && expectedStateVersion !== null) {
      if (typeof expectedStateVersion !== 'number' || expectedStateVersion !== this.stateVersion) {
        return { ok: false, code: 'STALE_STATE', message: `상태 버전이 다릅니다 (현재 ${this.stateVersion}).` };
      }
    }
    if (!action || typeof action !== 'object' || typeof (action as { type?: unknown }).type !== 'string') {
      return { ok: false, code: 'INVALID_ACTION', message: '액션 형식이 올바르지 않습니다.' };
    }

    const typedAction = action as ClientAction;
    let nextState: GameState;
    try {
      nextState = this.routeAction(this.state, seat, typedAction);
    } catch (err) {
      const ruleError = err as Partial<GameRuleError>;
      if (ruleError && typeof ruleError.code === 'string' && typeof ruleError.message === 'string') {
        return { ok: false, code: ruleError.code, message: ruleError.message };
      }
      this.deps.onError?.('action_failed', err);
      return { ok: false, code: 'INTERNAL_ERROR', message: '액션 처리 중 오류가 발생했습니다.' };
    }

    this.rememberActionId(actionId);
    this.commitBatch([{ seat, action: typedAction, source: 'human', actionId }], nextState, seat);
    return { ok: true, stateVersion: this.stateVersion };
  }

  private routeAction(state: GameState, seat: Seat, action: ClientAction): GameState {
    switch (action.type) {
      case 'decideGrandCall':
        if (typeof action.call !== 'boolean') throw makeRuleError('INVALID_ACTION', 'call은 boolean이어야 합니다.');
        return decideGrandCall(state, seat, action.call);
      case 'submitExchange':
        if (!action.pick || typeof action.pick !== 'object') {
          throw makeRuleError('INVALID_EXCHANGE', '교환할 카드 3장을 지정해야 합니다.');
        }
        return submitExchange(state, seat, action.pick);
      case 'decideSmallCall':
        if (typeof action.call !== 'boolean') throw makeRuleError('INVALID_ACTION', 'call은 boolean이어야 합니다.');
        return decideSmallCall(state, seat, action.call);
      case 'playCards':
        if (!Array.isArray(action.cardIds)) throw makeRuleError('EMPTY_PLAY', '낼 카드를 선택하세요.');
        if (action.wish !== undefined && action.wish !== null && typeof action.wish !== 'number') {
          throw makeRuleError('INVALID_WISH', '소원은 2..14 숫자여야 합니다.');
        }
        return playCards(
          state,
          seat,
          action.cardIds,
          action.wish !== undefined && action.wish !== null ? { wish: action.wish } : {},
        );
      case 'pass':
        return pass(state, seat);
      case 'chooseDragonGift':
        return chooseDragonGift(state, seat, action.targetSeat);
      case 'beginNextRound': {
        if (state.phase !== 'ROUND_END') {
          throw makeRuleError('NO_ROUND_TO_START', '라운드가 끝난(ROUND_END) 상태에서만 다음 라운드를 시작할 수 있습니다.');
        }
        if (this.mode === 'custom' && this.hostSeat !== null && this.hostSeat !== seat) {
          throw makeRuleError('NOT_YOUR_DECISION', '방장만 다음 라운드를 시작할 수 있습니다.');
        }
        return beginNextRound(state, { rng: this.rng });
      }
      default:
        throw makeRuleError('INVALID_ACTION', `알 수 없는 액션입니다: ${String((action as { type?: unknown }).type)}`);
    }
  }

  private rememberActionId(actionId: string): void {
    this.processedActionIds.add(actionId);
    this.processedOrder.push(actionId);
    while (this.processedOrder.length > MAX_PROCESSED_ACTION_IDS) {
      const oldest = this.processedOrder.shift();
      if (oldest !== undefined) this.processedActionIds.delete(oldest);
    }
  }

  private commitBatch(
    entries: { seat: Seat; action: ClientAction; source: ActionLogEntry['source']; actionId?: string }[],
    precomputedFirstState?: GameState,
    _firstSeat?: Seat,
  ): void {
    const initial = this.state;
    if (!initial) return;
    let state: GameState = initial;
    let applied = 0;
    let lastPlaySeat: Seat | null = null;

    for (const entry of entries) {
      try {
        const next: GameState = applied === 0 && precomputedFirstState !== undefined
          ? precomputedFirstState
          : this.routeAction(state, entry.seat, entry.action);
        state = next;
        applied += 1;
        this.stateVersion += 1;
        this.actionLog.push({
          seq: this.actionLog.length + 1,
          at: this.clock(),
          seat: entry.seat,
          source: entry.source,
          actionType: entry.action.type,
          payload: entry.action,
          stateVersion: this.stateVersion,
        });
        if (
          entry.action.type === 'playCards' &&
          next.phase === 'PLAY' &&
          next.currentPlay !== null &&
          next.currentPlay.seat === entry.seat
        ) {
          lastPlaySeat = entry.seat;
        }
      } catch (err) {
        const ruleError = err as Partial<GameRuleError>;
        if (entry.source !== 'human') {
          this.deps.onError?.('auto_action_failed', err);
        } else if (ruleError?.code === undefined) {
          this.deps.onError?.('action_failed', err);
        }
      }
    }
    if (applied === 0) return;
    this.state = state;
    this.afterStateChange(lastPlaySeat);
  }

  private afterStateChange(lastPlaySeat: Seat | null): void {
    if (!this.state || this.phase !== 'active') return;
    this.broadcastViews();
    if (lastPlaySeat !== null && this.state.phase === 'PLAY' && this.state.currentPlay !== null) {
      const now = this.clock();
      this.broadcast({
        type: 'bombWindow',
        openedBy: lastPlaySeat,
        deadlineEpochMs: now + this.config.bombWindowMs,
      });
    }
    if (this.state.phase === 'MATCH_END') {
      this.finalizeMatch();
      return;
    }
    this.schedule();
  }

  // -------------------------------------------------------------------------
  // 타이머 / 봇 대리 / 타임아웃
  // -------------------------------------------------------------------------

  get currentDeadline(): { seats: Seat[]; deadlineEpochMs: number; phase: GamePhase } | null {
    return this.deadline ? { ...this.deadline, seats: this.deadline.seats.slice() } : null;
  }

  private isAutomated(seat: Seat): boolean {
    const p = this.seats[seat];
    return !!p && (p.isBot || p.botControlled);
  }

  private isHumanControllable(seat: Seat): boolean {
    const p = this.seats[seat];
    return !!p && !p.isBot && !p.botControlled && !p.abandoned && p.connected;
  }

  private pendingHumanSeats(): Seat[] {
    const s = this.state;
    if (!s) return [];
    switch (s.phase) {
      case 'GRAND_CALL':
        return SEATS.filter((seat) => this.isHumanControllable(seat) && !s.grandDecided[seat]);
      case 'EXCHANGE':
        return SEATS.filter((seat) => this.isHumanControllable(seat) && s.exchangePicks[seat] === null);
      case 'SMALL_CALL':
        return SEATS.filter((seat) => this.isHumanControllable(seat) && !s.smallDecided[seat]);
      case 'PLAY': {
        const seat = s.turnSeat;
        return this.isHumanControllable(seat) && s.hands[seat].length > 0 ? [seat] : [];
      }
      case 'DRAGON_GIFT': {
        const seat = s.pendingDragonGift?.seat;
        return seat !== undefined && this.isHumanControllable(seat) ? [seat] : [];
      }
      default:
        return [];
    }
  }

  private findBotPendingSeat(): Seat | null {
    const s = this.state;
    if (!s) return null;
    switch (s.phase) {
      case 'GRAND_CALL':
      case 'EXCHANGE':
      case 'SMALL_CALL':
      case 'DRAGON_GIFT': {
        for (const seat of SEATS) {
          if (!this.isAutomated(seat)) continue;
          if (chooseBotAction(s, seat) !== null) return seat;
        }
        return null;
      }
      case 'PLAY': {
        const turn = s.turnSeat;
        if (s.hands[turn].length > 0 && this.isAutomated(turn)) return turn;
        for (const seat of SEATS) {
          if (seat === turn || !this.isAutomated(seat)) continue;
          if (s.hands[seat].length === 0) continue;
          if (chooseBotAction(s, seat) !== null) return seat;
        }
        return null;
      }
      default:
        return null;
    }
  }

  private timerDurationForCurrentPhase(): number {
    const s = this.state!;
    switch (s.phase) {
      case 'GRAND_CALL':
      case 'EXCHANGE':
      case 'SMALL_CALL':
        return this.config.callTimeMs;
      case 'PLAY':
        return s.currentPlay === null ? this.config.turnTimeLeadMs : this.config.turnTimeFollowMs;
      case 'DRAGON_GIFT':
        return this.config.dragonGiftTimeMs;
      default:
        return 0;
    }
  }

  private clearBotTimer(): void {
    if (this.botTimer) {
      clearTimeout(this.botTimer);
      this.botTimer = null;
    }
  }

  private clearDecisionTimer(): void {
    if (this.decisionTimer) {
      clearTimeout(this.decisionTimer);
      this.decisionTimer = null;
    }
  }

  private clearRoundTimer(): void {
    if (this.roundTimer) {
      clearTimeout(this.roundTimer);
      this.roundTimer = null;
    }
  }

  private clearGraceTimer(seat: Seat): void {
    const timer = this.graceTimers.get(seat);
    if (timer) {
      clearTimeout(timer);
      this.graceTimers.delete(seat);
    }
  }

  private clearAllTimers(): void {
    this.clearBotTimer();
    this.clearDecisionTimer();
    this.clearRoundTimer();
    for (const seat of [...this.graceTimers.keys()]) this.clearGraceTimer(seat);
    this.deadline = null;
  }

  private schedule(): void {
    this.clearBotTimer();
    this.clearDecisionTimer();
    this.clearRoundTimer();
    this.deadline = null;
    if (this.destroyed || this.phase !== 'active' || !this.state) return;

    if (this.state.phase === 'ROUND_END') {
      this.roundTimer = setTimeout(() => {
        this.roundTimer = null;
        this.autoBeginNextRound();
      }, this.config.roundEndDelayMs);
      return;
    }
    if (this.state.phase === 'MATCH_END') return;

    const botSeat = this.findBotPendingSeat();
    if (botSeat !== null) {
      this.botTimer = setTimeout(() => {
        this.botTimer = null;
        this.runBot(botSeat);
      }, this.config.botMoveDelayMs);
    }

    const pendingHumans = this.pendingHumanSeats();
    if (pendingHumans.length > 0) {
      const now = this.clock();
      const duration = this.timerDurationForCurrentPhase();
      const deadlineEpochMs = now + duration;
      this.deadline = { seats: pendingHumans, deadlineEpochMs, phase: this.state.phase };
      this.broadcast({
        type: 'turnTimer',
        seat: pendingHumans[0]!,
        seats: pendingHumans,
        deadlineEpochMs,
        phase: this.state.phase,
        remainingMs: duration,
      });
      this.decisionTimer = setTimeout(() => {
        this.decisionTimer = null;
        this.handleTimeout();
      }, duration);
    }
  }

  private runBot(seat: Seat): void {
    if (this.destroyed || this.phase !== 'active' || !this.state) return;
    if (!this.isAutomated(seat)) {
      this.schedule();
      return;
    }
    const action = chooseBotAction(this.state, seat, { beginNextRound: false });
    if (!action) {
      this.schedule();
      return;
    }
    try {
      const next = this.routeAction(this.state, seat, action as ClientAction);
      this.commitBatch([{ seat, action: action as ClientAction, source: 'bot' }], next, seat);
    } catch (err) {
      this.deps.onError?.('bot_action_failed', err);
      this.schedule();
    }
  }

  private handleTimeout(): void {
    if (this.destroyed || this.phase !== 'active' || !this.state || !this.deadline) return;
    const { seats: dueSeats, phase } = this.deadline;
    this.deadline = null;

    if (phase === 'GRAND_CALL' || phase === 'EXCHANGE' || phase === 'SMALL_CALL') {
      // 결정 단계 타임아웃: 미결정 좌석 전원을 기본값으로 자동 진행 (경고 1회, 봇 전환 없음)
      const entries: { seat: Seat; action: ClientAction; source: ActionLogEntry['source'] }[] = [];
      let working = this.state;
      for (const seat of dueSeats) {
        if (!this.isHumanControllable(seat)) continue;
        const action = chooseTimeoutAction(working, seat);
        if (!action) continue;
        try {
          working = this.routeAction(working, seat, action as ClientAction);
          entries.push({ seat, action: action as ClientAction, source: 'timeout' });
        } catch (err) {
          this.deps.onError?.('timeout_action_failed', err);
        }
      }
      if (entries.length === 0) {
        this.schedule();
        return;
      }
      // working 상태는 이미 entries가 모두 반영된 상태 → commitBatch에 첫 상태를 넘기지 않고 하나씩 라우팅되게 한다
      this.commitPrepared(working, entries);
      return;
    }

    if (phase === 'PLAY' || phase === 'DRAGON_GIFT') {
      const seat = dueSeats[0];
      if (seat === undefined) return;
      const player = this.seats[seat];
      if (!player || !this.isHumanControllable(seat)) {
        this.schedule();
        return;
      }
      player.timeouts += 1;
      if (player.timeouts >= this.config.botTakeoverAfterTimeouts) {
        // 타임아웃 누적 → AI 봇 대리 전환
        player.botControlled = true;
        player.botTakeoverAt = this.clock();
        this.broadcastConnection();
        this.schedule();
        return;
      }
      const action = chooseTimeoutAction(this.state, seat);
      if (!action) {
        this.schedule();
        return;
      }
      let next: GameState;
      try {
        next = this.routeAction(this.state, seat, action as ClientAction);
      } catch (err) {
        this.deps.onError?.('timeout_action_failed', err);
        this.schedule();
        return;
      }
      this.commitBatch([{ seat, action: action as ClientAction, source: 'timeout' }], next, seat);
      return;
    }

    this.schedule();
  }

  /** 여러 타임아웃 기본 액션을 이미 반영한 최종 상태를 한 번에 커밋한다 */
  private commitPrepared(
    finalState: GameState,
    entries: { seat: Seat; action: ClientAction; source: ActionLogEntry['source'] }[],
  ): void {
    for (const entry of entries) {
      this.stateVersion += 1;
      this.actionLog.push({
        seq: this.actionLog.length + 1,
        at: this.clock(),
        seat: entry.seat,
        source: entry.source,
        actionType: entry.action.type,
        payload: entry.action,
        stateVersion: this.stateVersion,
      });
    }
    this.state = finalState;
    this.afterStateChange(null);
  }

  private autoBeginNextRound(): void {
    if (this.destroyed || this.phase !== 'active' || !this.state || this.state.phase !== 'ROUND_END') return;
    try {
      const next = beginNextRound(this.state, { rng: this.rng });
      this.commitBatch([{ seat: 0, action: { type: 'beginNextRound' }, source: 'system' }], next, 0);
    } catch (err) {
      this.deps.onError?.('next_round_failed', err);
    }
  }

  // -------------------------------------------------------------------------
  // 연결 끊김 / 재접속 / 탈주
  // -------------------------------------------------------------------------

  onDisconnect(connectionId: string): void {
    if (this.destroyed) return;
    const seat = this.findSeatByConnection(connectionId);
    if (seat === undefined) return;
    const player = this.seats[seat]!;

    if (this.phase === 'lobby') {
      this.removeHumanFromLobby(seat);
      return;
    }

    player.connectionId = null;
    player.connected = false;
    if (!player.abandoned) player.disconnectedAt = this.clock();
    this.broadcastConnection();

    if (this.phase === 'ended') {
      if (!this.hasConnectedHumans()) this.deps.onRoomClosed?.(this);
      return;
    }
    if (player.abandoned) {
      // 명시적 탈주 후 봇 대리 중 — 이미 botControlled
      this.schedule();
      return;
    }
    // 재접속 유예: 유예 시간 안에 돌아오지 않으면 AI 봇 대리로 전환
    this.clearGraceTimer(seat);
    this.graceTimers.set(
      seat,
      setTimeout(() => {
        this.graceTimers.delete(seat);
        if (this.destroyed || this.phase !== 'active' || !this.seats[seat]) return;
        const current = this.seats[seat]!;
        if (current.connected || current.abandoned) return;
        current.botControlled = true;
        current.botTakeoverAt = this.clock();
        this.broadcastConnection();
        this.schedule();
      }, this.config.disconnectGraceMs),
    );
    this.schedule();
  }

  reconnect(
    user: { userId: string; nickname: string },
    connectionId: string,
  ): ReconnectResult {
    if (this.destroyed) return { ok: false, code: 'ROOM_CLOSED', message: '닫힌 방입니다.' };
    const seat = this.findSeatByUser(user.userId);
    if (seat === undefined) return { ok: false, code: 'NOT_IN_ROOM', message: '이 방에 좌석이 없습니다.' };
    const player = this.seats[seat]!;
    if (player.abandoned) return { ok: false, code: 'ABANDONED', message: '탈주 처리된 좌석에는 재접속할 수 없습니다.' };
    // 같은 사용자의 이전 연결은 새 연결로 교체된다
    player.connectionId = connectionId;
    player.connected = true;
    player.disconnectedAt = null;
    player.botControlled = false;
    player.botTakeoverAt = null;
    this.clearGraceTimer(seat);
    this.deps.onConnectionBound?.(connectionId, this.id, seat);
    this.sendFn(connectionId, this.roomInfoMessage());
    this.broadcastConnection();
    if (this.phase === 'active' && this.state) {
      this.broadcastViews();
      this.schedule();
    } else if (this.phase === 'ended' && this.state) {
      this.sendFn(connectionId, { type: 'state', stateVersion: this.stateVersion, view: getPlayerView(this.state, seat) });
    }
    return { ok: true, seat };
  }

  /** 명시적 방 나가기 요청 */
  leave(connectionId: string): void {
    const seat = this.findSeatByConnection(connectionId);
    if (seat === undefined) return;
    const player = this.seats[seat]!;
    if (this.phase === 'lobby') {
      this.removeHumanFromLobby(seat);
      return;
    }
    if (this.phase === 'active') {
      // 진행 중 명시적 이탈 = 탈주 확정: 봇이 끝까지 대리하고 정산 시 탈주 페널티를 받는다
      player.abandoned = true;
      player.connected = false;
      player.connectionId = null;
      player.disconnectedAt = this.clock();
      player.botControlled = true;
      player.botTakeoverAt = this.clock();
      this.clearGraceTimer(seat);
      this.broadcastConnection();
      this.schedule();
      return;
    }
    // 종료된 매치
    player.connectionId = null;
    player.connected = false;
    this.broadcastConnection();
    if (!this.hasConnectedHumans()) this.deps.onRoomClosed?.(this);
  }

  private removeHumanFromLobby(seat: Seat): void {
    const player = this.seats[seat];
    if (!player) return;
    this.seats[seat] = null;
    if (this.hostSeat === seat) {
      const nextHost = SEATS.find((s) => this.seats[s] && !this.seats[s]!.isBot) ?? null;
      this.hostSeat = nextHost;
      if (nextHost !== null) this.seats[nextHost]!.isHost = true;
    }
    if (!this.hasAnyHumans()) {
      this.deps.onRoomClosed?.(this);
      return;
    }
    this.broadcastRoomInfo();
  }

  private hasConnectedHumans(): boolean {
    return SEATS.some((s) => {
      const p = this.seats[s];
      return !!p && !p.isBot && p.connected && p.connectionId !== null;
    });
  }

  private hasAnyHumans(): boolean {
    return SEATS.some((s) => {
      const p = this.seats[s];
      return !!p && !p.isBot;
    });
  }

  // -------------------------------------------------------------------------
  // 정산
  // -------------------------------------------------------------------------

  private finalizeMatch(): void {
    if (!this.state || !this.matchId || this.phase === 'ended') return;
    this.phase = 'ended';
    this.endedAt = this.clock();
    this.clearAllTimers();
    const nowIso = new Date(this.endedAt).toISOString();
    const state = this.state;

    // 탈주 확정: 매치 종료 시점에 연결이 끊긴 사람 좌석
    for (const seat of SEATS) {
      const p = this.seats[seat];
      if (p && !p.isBot && !p.connected && !p.abandoned) p.abandoned = true;
    }

    const record: MatchRecord = {
      id: this.matchId,
      mode: this.mode,
      rulesetVersion: state.rulesetVersion,
      status: 'completed',
      winnerTeam: state.matchWinner,
      scoreTeam0: state.scores[0],
      scoreTeam1: state.scores[1],
      roundsPlayed: state.roundNumber,
      isBotMatch: this.seats.some((p) => p?.isBot === true),
      seedHash: this.seedHash,
      startedAt: this.matchStartedAt ?? nowIso,
      endedAt: nowIso,
      finalizedAt: null,
      players: SEATS.map((seat) => {
        const p = this.seats[seat]!;
        return {
          seat,
          profileId: p.isBot ? null : p.userId,
          nickname: p.nickname,
          isBot: p.isBot,
          abandoned: p.abandoned,
          mmrBefore: null,
          mmrAfter: null,
          mmrDelta: null,
        };
      }),
    };

    try {
      const outcome = finalizeMatchRecord(this.store, {
        match: record,
        endedAt: nowIso,
        finalizedAt: nowIso,
        policy: this.deps.policy,
      });
      for (const sp of outcome.settlement.players) {
        const p = this.seats[sp.seat];
        if (p) p.abandoned = sp.abandoned;
      }
      const message: ServerMessage = {
        type: 'matchFinalized',
        matchId: this.matchId,
        mode: this.mode,
        ranked: this.mode === 'ranked',
        result: state.roundResult,
        scores: [state.scores[0], state.scores[1]],
        winnerTeam: state.matchWinner,
        mmr: outcome.settlement.players.map((sp) => ({
          seat: sp.seat,
          before: sp.mmrBefore,
          after: sp.mmrAfter,
          delta: sp.mmrDelta,
          abandoned: sp.abandoned,
        })),
        alreadyFinalized: outcome.alreadyFinalized,
      };
      this.broadcast(message);
      this.deps.onMatchFinalized?.(this, this.store.getMatch(this.matchId) ?? record, outcome);
    } catch (err) {
      this.deps.onError?.('finalize_failed', err);
      this.broadcast({ type: 'error', code: 'FINALIZE_FAILED', message: '매치 정산에 실패했습니다.' });
    }
    this.broadcastConnection();
    // 결과 화면 유지 후 방 정리 (연결이 남아 있어도 TTL 후 닫는다)
    if (this.config.endedRoomTtlMs > 0) {
      this.cleanupTimer = setTimeout(() => {
        this.cleanupTimer = null;
        if (!this.destroyed) this.deps.onRoomClosed?.(this);
      }, this.config.endedRoomTtlMs);
      if (typeof this.cleanupTimer.unref === 'function') this.cleanupTimer.unref();
    }
  }

  // -------------------------------------------------------------------------
  // 메시지 전송 / 스냅샷
  // -------------------------------------------------------------------------

  broadcast(message: ServerMessage): void {
    for (const seat of SEATS) {
      const p = this.seats[seat];
      if (p && !p.isBot && p.connectionId && p.connected) {
        this.sendFn(p.connectionId, message);
      }
    }
  }

  sendToSeat(seat: Seat, message: ServerMessage): boolean {
    const p = this.seats[seat];
    if (!p || p.isBot || !p.connectionId || !p.connected) return false;
    this.sendFn(p.connectionId, message);
    return true;
  }

  broadcastViews(): void {
    if (!this.state) return;
    for (const seat of SEATS) {
      const p = this.seats[seat];
      if (!p || p.isBot || !p.connectionId || !p.connected) continue;
      this.sendFn(p.connectionId, {
        type: 'state',
        stateVersion: this.stateVersion,
        view: getPlayerView(this.state, seat),
      });
    }
  }

  broadcastRoomInfo(): void {
    this.broadcast(this.roomInfoMessage());
  }

  broadcastConnection(): void {
    this.broadcast({
      type: 'connection',
      seats: SEATS.map((seat) => {
        const p = this.seats[seat];
        return {
          seat,
          connected: p?.connected ?? false,
          botControlled: p?.botControlled ?? false,
          isBot: p?.isBot ?? false,
        };
      }),
    });
  }

  roomInfoMessage(): ServerMessage {
    const seats: (SeatInfo | null)[] = SEATS.map((seat) => {
      const p = this.seats[seat];
      if (!p) return null;
      return {
        seat,
        nickname: p.nickname,
        isBot: p.isBot,
        connected: p.connected,
        ready: p.ready,
        botControlled: p.botControlled,
        abandoned: p.abandoned,
        isHost: p.isHost,
      };
    });
    return {
      type: 'roomInfo',
      roomId: this.id,
      inviteCode: this.inviteCode,
      mode: this.mode,
      hostSeat: this.hostSeat,
      started: this.phase !== 'lobby',
      ended: this.phase === 'ended',
      seats,
    };
  }

  snapshotFor(seat: Seat): PlayerView | null {
    if (!this.state) return null;
    return getPlayerView(this.state, seat);
  }

  /** 방·타이머 정리 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearAllTimers();
    if (this.cleanupTimer) {
      clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  /** 테스트/디버그용 봇 대리 액션 (서버 내부에서만) */
  applyBotActionForTest(seat: Seat): BotAction | null {
    if (!this.state) return null;
    return chooseBotAction(this.state, seat);
  }
}

function makeRuleError(code: string, message: string): GameRuleError {
  return new GameRuleError(code as GameRuleError['code'], message);
}
