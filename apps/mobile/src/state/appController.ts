/**
 * 앱 컨트롤러 — 스토어와 네트워크(WebSocket/HTTP) · 오프라인 연습 엔진을 연결한다.
 *
 * 화면(React 컴포넌트)은 이 컨트롤러의 메서드만 호출하고 store를 구독한다.
 * 순수 로직(리듀서·합법 수·오프라인 매치)은 별도 모듈로 분리되어 단위 테스트된다.
 */

import type { PlayerView, Seat } from '@trickfour/game-engine';
import { Platform, Vibration } from 'react-native';

import {
  WEB_LEADERBOARD_NOTICE,
  WEB_PRACTICE_NOTICE,
  configuredServerUrl,
  currentWebHostname,
  hasServerUrl,
  initialServerUrl,
  normalizeServerUrl,
  toWsUrl,
} from '../net/config';
import type { ClientAction, PublicUser } from '../net/protocol';
import {
  addHallOfFame as addHallOfFameApi,
  addLeagueTeamMember,
  applyPostseasonModifiers as applyPostseasonModifiersApi,
  checkInPostseasonSet as checkInPostseasonSetApi,
  completeClanLeague,
  createClan as createClanApi,
  createClanLeague,
  decideClanJoinRequest,
  draftLeaguePick,
  drawPostseasonBenefit as drawPostseasonBenefitApi,
  fetchClanDetail,
  fetchClanList,
  fetchLeague,
  fetchLeagueQueue,
  fetchPostseason,
  joinClan as joinClanApi,
  joinLeague as joinLeagueApi,
  joinLeagueQueue as joinLeagueQueueApi,
  leaveClan as leaveClanApi,
  leaveLeague as leaveLeagueApi,
  leaveLeagueQueue as leaveLeagueQueueApi,
  recordLeagueMatch,
  recordPostseasonSetResult as recordPostseasonSetResultApi,
  resolveLeagueMatch as resolveLeagueMatchApi,
  setLeagueCaptain,
  setPostseasonSchedule as setPostseasonScheduleApi,
  startLeagueDraft,
  startPostseason as startPostseasonApi,
  submitPostseasonLineup as submitPostseasonLineupApi,
  updateClanMember as updateClanMemberApi,
  updateClanNotice as updateClanNoticeApi,
  updateLeagueSettings as updateLeagueSettingsApi,
} from '../net/clanApi';
import type {
  AddHallOfFameRequest,
  ApplyPostseasonModifiersRequest,
  CheckInPostseasonSetRequest,
  ClanDetail,
  ClanRole,
  CreateClanRequest,
  CreateLeagueRequest,
  DrawPostseasonBenefitRequest,
  JoinLeagueQueueRequest,
  LeagueDetail,
  RecordPostseasonSetRequest,
  ResolveLeagueMatchRequest,
  SetPostseasonScheduleRequest,
  StartPostseasonRequest,
  SubmitPostseasonLineupRequest,
} from '../net/clanProtocol';
import {
  AccountDeleteError,
  fetchHealth,
  fetchLeaderboard,
  requestAccountDeletion,
  requestGuestSession,
} from '../net/session';
import { TrickFourSocket, type SocketStatus } from '../net/socket';
import { createDefaultStorage } from '../net/storage';
import { STORAGE_KEYS, loadJson, saveJson, type StorageAdapter } from '../net/storageCore';
import { callNoticeText, newlyDeclaredCalls } from '../utils/calls';
import { isValidInviteCode, newRequestId, normalizeInviteCode } from '../utils/codes';
import { seatRelationLabel } from '../utils/format';
import {
  applyLocalNotice,
  applyServerMessage,
  createInitialClanState,
  createInitialState,
  dismissNotice as dismissNoticeInState,
  offlineFinalizeFromView,
  type AppState,
  type ClanUiState,
  type FinalizeState,
  type MatchSeatInfo,
  type MatchState,
  type NoticeKind,
  type ProfileStats,
  type Route,
  type SettingsState,
  type TimerState,
} from './appState';
import { createStore, type Store } from './createStore';
import { LocalClanDemo } from './localClanDemo';
import { OfflineMatch, offlineDeadlineForPhase } from './offlineMatch';

interface StoredSession {
  token: string;
  user: PublicUser;
}

const BOT_NAMES: Record<number, string> = { 1: 'AI 달', 2: 'AI 별', 3: 'AI 구름' };
/**
 * 오프라인 AI가 한 수를 두기 전 기다리는 시간.
 * 사람이 방금 낸 패와 상대가 위에 낸 패를 눈으로 따라갈 수 있도록 넉넉히 둔다(약 1초).
 */
const OFFLINE_BOT_DELAY_MS = 1000;
/** 트릭이 비워진 직후 마지막 승자/마지막 패 요약을 보여 주는 시간 — 다음 리드 전에 잠깐 쉰다 */
const OFFLINE_TRICK_SUMMARY_HOLD_MS = 1200;

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  return fallback;
}

export class AppController {
  readonly store: Store<AppState>;

  private storage: StorageAdapter | null = null;
  private initPromise: Promise<void> | null = null;
  private connecting: Promise<void> | null = null;
  private socket: TrickFourSocket | null = null;
  private wasReconnecting = false;

  private offline: OfflineMatch | null = null;
  private offlineBotTimer: ReturnType<typeof setTimeout> | null = null;
  private offlineTickTimer: ReturnType<typeof setInterval> | null = null;
  private offlineDeadline: number | null = null;
  private offlineDecisionPhase: string | null = null;

  private requeue: { mode: 'casual' | 'ranked'; allowBotFill: boolean } | null = null;
  /** 5단계: 서버 없이 동작하는 클랜·드래프트 체험 모드 */
  private clanDemo: LocalClanDemo | null = null;

  constructor() {
    // 웹 배포 도메인에서 EXPO_PUBLIC_SERVER_URL이 없으면 서버 주소를 비워 둔다(오프라인 연습 우선 안내).
    const hostname = Platform.OS === 'web' ? currentWebHostname() : null;
    this.store = createStore(createInitialState(initialServerUrl(Platform.OS, configuredServerUrl(), hostname)));
  }

  // -------------------------------------------------------------------------
  // 초기화 · 저장소
  // -------------------------------------------------------------------------

  /** 앱 시작 시 1회: 저장된 설정·프로필·세션 불러오기 */
  init(): Promise<void> {
    if (!this.initPromise) this.initPromise = this.doInit();
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    try {
      this.storage = await createDefaultStorage();
      const [settings, profile, session] = await Promise.all([
        loadJson<Partial<SettingsState>>(this.storage, STORAGE_KEYS.settings),
        loadJson<ProfileStats>(this.storage, STORAGE_KEYS.profile),
        loadJson<StoredSession>(this.storage, STORAGE_KEYS.session),
      ]);
      this.store.setState((state) => ({
        hydrated: true,
        storageKind: this.storage?.kind ?? 'memory',
        settings: {
          ...state.settings,
          ...(settings ?? {}),
          serverUrl: this.safeServerUrl(settings?.serverUrl, state.settings.serverUrl),
        },
        profile: profile
          ? {
              mmr: typeof profile.mmr === 'number' ? profile.mmr : state.profile.mmr,
              gamesPlayed: typeof profile.gamesPlayed === 'number' ? profile.gamesPlayed : state.profile.gamesPlayed,
              wins: typeof profile.wins === 'number' ? profile.wins : state.profile.wins,
              peakMmr: typeof profile.peakMmr === 'number' ? profile.peakMmr : state.profile.peakMmr,
            }
          : state.profile,
        token: session?.token ?? null,
        user: session?.user ?? null,
      }));
    } catch {
      this.store.setState({ hydrated: true });
    }
  }

  private safeServerUrl(candidate: string | undefined, fallback: string): string {
    if (!candidate) return fallback;
    try {
      return normalizeServerUrl(candidate);
    } catch {
      return fallback;
    }
  }

  private async persistSettings(): Promise<void> {
    if (this.storage) await saveJson(this.storage, STORAGE_KEYS.settings, this.store.getState().settings);
  }

  private async persistSession(token: string | null, user: PublicUser | null): Promise<void> {
    if (!this.storage) return;
    if (token && user) await saveJson(this.storage, STORAGE_KEYS.session, { token, user } satisfies StoredSession);
    else await this.storage.removeItem(STORAGE_KEYS.session);
  }

  // -------------------------------------------------------------------------
  // 공지(토스트)
  // -------------------------------------------------------------------------

  showNotice(text: string, kind: NoticeKind = 'info'): void {
    this.store.setState((state) => applyLocalNotice(state, text, kind));
  }

  dismissNotice(id: number): void {
    this.store.setState((state) => dismissNoticeInState(state, id));
  }

  navigate(route: Route): void {
    const state = this.store.getState();
    if (state.route === route) return;
    this.store.setState({ route });
  }

  // -------------------------------------------------------------------------
  // 세션 · 네트워크 연결
  // -------------------------------------------------------------------------

  /** 저장된 게스트 세션이 없으면 POST /auth/guest 로 발급 */
  async ensureSession(forceNew = false): Promise<{ token: string; user: PublicUser }> {
    const state = this.store.getState();
    if (!forceNew && state.token && state.user) return { token: state.token, user: state.user };
    if (!hasServerUrl(state.settings.serverUrl)) throw new Error(WEB_PRACTICE_NOTICE);

    const session = await requestGuestSession(state.settings.serverUrl, state.settings.nickname);
    this.store.setState({ token: session.token, user: session.user });
    await this.persistSession(session.token, session.user);
    if (session.protocolVersion && session.protocolVersion !== '1.0.0') {
      this.showNotice(`서버 프로토콜(${session.protocolVersion})과 앱(1.0.0)이 다릅니다.`, 'error');
    }
    return { token: session.token, user: session.user };
  }

  /** WebSocket 연결 보장 (최초 1회 연결, 이미 연결됐으면 즉시 반환) */
  async connectNetwork(): Promise<void> {
    if (this.socket && this.socket.isConnected()) return;
    if (this.socket) {
      // 이미 소켓이 있으면(재접속 중) 새로 만들지 않고 열릴 때까지 기다린다.
      try {
        await this.socket.waitForOpen(12_000);
        this.store.setState({ connection: 'connected' });
        return;
      } catch (error) {
        this.disposeSocket();
        throw new Error(messageOf(error, '서버에 연결할 수 없습니다.'));
      }
    }
    if (this.connecting) return this.connecting;
    this.connecting = this.doConnect();
    try {
      await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  private async doConnect(): Promise<void> {
    this.store.setState({ connection: 'connecting' });
    try {
      const session = await this.ensureSession();
      const url = toWsUrl(this.store.getState().settings.serverUrl, session.token);
      const socket = new TrickFourSocket(url, {
        onMessage: (message) => this.handleServerMessage(message),
        onStatus: (status) => this.handleSocketStatus(status),
      });
      this.socket = socket;
      socket.connect();
      await socket.waitForOpen();
    } catch (error) {
      this.disposeSocket();
      this.store.setState({ connection: 'idle' });
      throw new Error(messageOf(error, '서버에 연결할 수 없습니다.'));
    }
  }

  private disposeSocket(): void {
    const socket = this.socket;
    this.socket = null;
    if (socket) socket.close();
  }

  private handleSocketStatus(status: SocketStatus): void {
    const connection: AppState['connection'] =
      status === 'connected'
        ? 'connected'
        : status === 'connecting'
          ? 'connecting'
          : status === 'reconnecting'
            ? 'reconnecting'
            : 'idle';
    this.store.setState({ connection });

    if (status === 'reconnecting') {
      this.wasReconnecting = true;
      this.showNotice('연결이 끊어졌습니다. 자동으로 재접속합니다…', 'info');
    } else if (status === 'connected' && this.wasReconnecting) {
      this.wasReconnecting = false;
      this.showNotice('연결이 복구되었습니다.', 'success');
      const state = this.store.getState();
      if (this.socket && (state.room || state.match)) this.socket.send({ type: 'requestState' });
    } else if (status === 'closed') {
      this.wasReconnecting = false;
    }
  }

  private handleServerMessage(message: Parameters<typeof applyServerMessage>[1]): void {
    if (message.type === 'actionRejected' && message.code === 'STALE_STATE' && this.socket) {
      // 낡은 상태 버전으로 거부됨 → 최신 스냅샷을 요청 (사용자가 다시 시도)
      this.socket.send({ type: 'requestState' });
    }

    const before = this.store.getState();
    const next = applyServerMessage(before, message);
    if (next !== before) this.store.setState(next);

    if (message.type === 'state') {
      this.announceCallDeclarations(before.match?.view ?? null, next.match?.view ?? null);
    }

    if (next.profile !== before.profile && this.storage) {
      void saveJson(this.storage, STORAGE_KEYS.profile, next.profile);
    }

    if (message.type === 'queueLeft' && this.requeue) {
      const pending = this.requeue;
      this.requeue = null;
      if (this.socket?.isConnected()) {
        this.store.setState({
          route: 'matchmaking',
          queue: { ticketId: '', mode: pending.mode, position: 0, startedAt: Date.now(), allowBotFill: pending.allowBotFill },
        });
        this.socket.send({ type: 'enqueue', requestId: newRequestId(), mode: pending.mode, allowBotFill: pending.allowBotFill });
      }
    }
  }

  private async ensureConnected(): Promise<boolean> {
    if (!hasServerUrl(this.store.getState().settings.serverUrl)) {
      // 서버 미설정 웹 배포판 — localhost:2567 연결 실패 대신 오프라인 연습을 안내한다.
      this.showNotice(WEB_PRACTICE_NOTICE, 'info');
      return false;
    }
    try {
      await this.connectNetwork();
      return true;
    } catch (error) {
      this.showNotice(messageOf(error, '서버에 연결할 수 없습니다. 오프라인 연습을 이용해 주세요.'), 'error');
      return false;
    }
  }

  // -------------------------------------------------------------------------
  // 로비: 매칭 · 친선 방
  // -------------------------------------------------------------------------

  async enqueue(mode: 'casual' | 'ranked', allowBotFill: boolean): Promise<void> {
    if (!(await this.ensureConnected())) return;
    this.store.setState({
      queue: { ticketId: '', mode, position: 0, startedAt: Date.now(), allowBotFill },
    });
    this.socket?.send({ type: 'enqueue', requestId: newRequestId(), mode, allowBotFill });
  }

  /** 대기 중 AI 봇 충원 옵션 변경 → 취소 후 같은 모드로 재등록 */
  changeQueueBotFill(allowBotFill: boolean): void {
    const queue = this.store.getState().queue;
    if (!queue || queue.allowBotFill === allowBotFill) return;
    if (!this.socket?.isConnected()) return;
    this.store.setState({ queue: { ...queue, allowBotFill } });
    this.requeue = { mode: queue.mode, allowBotFill };
    this.socket.send({ type: 'cancelQueue', requestId: newRequestId() });
  }

  cancelQueue(): void {
    this.requeue = null;
    if (this.socket?.send({ type: 'cancelQueue', requestId: newRequestId() })) {
      this.store.setState((state) => ({
        queue: null,
        route: state.route === 'matchmaking' ? 'home' : state.route,
      }));
    } else {
      this.store.setState({ queue: null, route: 'home' });
    }
  }

  async createRoom(): Promise<void> {
    if (!(await this.ensureConnected())) return;
    this.socket?.send({ type: 'createRoom', requestId: newRequestId() });
  }

  async joinRoom(rawCode: string): Promise<boolean> {
    const code = normalizeInviteCode(rawCode);
    if (!isValidInviteCode(code)) {
      this.showNotice('초대 코드는 영문 대문자/숫자 6자리입니다.', 'error');
      return false;
    }
    if (!(await this.ensureConnected())) return false;
    this.socket?.send({ type: 'joinRoom', requestId: newRequestId(), inviteCode: code });
    return true;
  }

  setReady(ready: boolean): void {
    this.socket?.send({ type: 'setReady', requestId: newRequestId(), ready });
  }

  addBot(seat?: Seat): void {
    this.socket?.send({ type: 'addBot', requestId: newRequestId(), ...(seat !== undefined ? { seat } : {}) });
  }

  fillBots(): void {
    this.socket?.send({ type: 'fillBots', requestId: newRequestId() });
  }

  removeBot(seat: Seat): void {
    this.socket?.send({ type: 'removeBot', requestId: newRequestId(), seat });
  }

  startMatch(): void {
    this.socket?.send({ type: 'startMatch', requestId: newRequestId() });
  }

  /** 방(또는 오프라인 연습) 나가기 → 로비 복귀 */
  leaveRoom(): void {
    const state = this.store.getState();
    if (state.playMode === 'offline') {
      this.quitOffline();
      return;
    }
    if (this.socket?.isConnected()) this.socket.send({ type: 'leaveRoom', requestId: newRequestId() });
    this.store.setState({
      route: 'home',
      room: null,
      queue: null,
      match: null,
      timer: null,
      bombWindow: null,
      connections: null,
      finalize: null,
      rejection: null,
    });
  }

  // -------------------------------------------------------------------------
  // 게임 액션 (온라인/오프라인 공통 진입점)
  // -------------------------------------------------------------------------

  sendAction(action: ClientAction): boolean {
    const state = this.store.getState();
    if (state.playMode === 'offline') return this.sendOfflineAction(action);
    if (!this.socket?.isConnected()) {
      this.showNotice('서버 연결이 끊어져 있습니다. 재접속을 기다리는 중…', 'error');
      return false;
    }
    if (!state.match) {
      this.showNotice('진행 중인 게임이 없습니다.', 'error');
      return false;
    }
    this.socket.sendAction(action, state.match.stateVersion);
    return true;
  }

  // -------------------------------------------------------------------------
  // 오프라인 연습 모드 (1사람 + AI 3명)
  // -------------------------------------------------------------------------

  private offlineSeats(): MatchSeatInfo[] {
    const nickname = this.store.getState().user?.nickname ?? '나';
    return [
      { seat: 0, nickname, isBot: false },
      { seat: 1, nickname: BOT_NAMES[1]!, isBot: true },
      { seat: 2, nickname: BOT_NAMES[2]!, isBot: true },
      { seat: 3, nickname: BOT_NAMES[3]!, isBot: true },
    ];
  }

  startOfflinePractice(options: { seed?: number; targetScore?: number } = {}): void {
    this.disposeSocket();
    this.requeue = null;
    this.clearOfflineTimers();

    const offline = new OfflineMatch({ seed: options.seed, targetScore: options.targetScore ?? 1000, you: 0 });
    this.offline = offline;
    this.offlineDeadline = null;
    this.offlineDecisionPhase = null;

    this.store.setState({
      playMode: 'offline',
      route: 'table',
      connection: 'idle',
      room: null,
      queue: null,
      finalize: null,
      rejection: null,
      timer: null,
      bombWindow: null,
      connections: null,
      match: {
        matchId: offline.id,
        mode: 'custom',
        seats: this.offlineSeats(),
        stateVersion: offline.stateVersion,
        view: offline.view,
      },
    });

    this.offlineTickTimer = setInterval(() => this.tickOfflineTimeout(), 250);
    this.syncOfflineState();
    this.scheduleOfflineBots();
    this.showNotice('오프라인 연습 시작 — 나 1명 + AI 봇 3명', 'info');
  }

  quitOffline(): void {
    this.clearOfflineTimers();
    this.offline = null;
    this.store.setState({
      playMode: 'network',
      route: 'home',
      match: null,
      timer: null,
      bombWindow: null,
      finalize: null,
      rejection: null,
      connections: null,
    });
  }

  private clearOfflineTimers(): void {
    if (this.offlineBotTimer) {
      clearTimeout(this.offlineBotTimer);
      this.offlineBotTimer = null;
    }
    if (this.offlineTickTimer) {
      clearInterval(this.offlineTickTimer);
      this.offlineTickTimer = null;
    }
    this.offlineDeadline = null;
    this.offlineDecisionPhase = null;
  }

  private sendOfflineAction(action: ClientAction): boolean {
    const offline = this.offline;
    if (!offline) return false;
    const result = offline.applyHumanAction(action);
    if (!result.ok) {
      this.showNotice(result.message || `액션이 거부되었습니다 (${result.code})`, 'error');
      return false;
    }
    this.offlineDeadline = null;
    this.offlineDecisionPhase = null;
    const before = offline.view;
    this.syncOfflineState();
    this.scheduleOfflineBots(this.trickClearedDelay(before, offline.view));
    return true;
  }

  /** 트릭이 방금 비워졌으면 마지막 트릭 요약을 볼 수 있도록 다음 AI 행동을 잠깐 늦춘다 */
  private trickClearedDelay(before: PlayerView, after: PlayerView): number {
    const wasPlaying = before.phase === 'PLAY' && before.trickPlays.length > 0;
    const nowPlaying = after.phase === 'PLAY' && after.trickPlays.length === 0;
    return wasPlaying && nowPlaying ? OFFLINE_TRICK_SUMMARY_HOLD_MS : 0;
  }

  private syncOfflineState(): void {
    const offline = this.offline;
    if (!offline) return;
    const previousView = this.store.getState().match?.view ?? null;
    const view = offline.view;
    const needsHuman = offline.needsHumanAction();
    let timer: TimerState | null = null;

    if (needsHuman) {
      if (this.offlineDeadline === null || this.offlineDecisionPhase !== view.phase) {
        this.offlineDeadline = Date.now() + offlineDeadlineForPhase(view.phase);
        this.offlineDecisionPhase = view.phase;
      }
      timer = {
        seat: offline.you,
        seats: [offline.you],
        deadlineEpochMs: this.offlineDeadline,
        phase: view.phase,
        remainingMs: offlineDeadlineForPhase(view.phase),
        receivedAt: Date.now(),
      };
    } else {
      this.offlineDeadline = null;
      this.offlineDecisionPhase = null;
    }

    const match: MatchState = {
      matchId: offline.id,
      mode: 'custom',
      seats: this.offlineSeats(),
      stateVersion: offline.stateVersion,
      view,
    };
    const finalize: FinalizeState | null = view.phase === 'MATCH_END' ? offlineFinalizeFromView(view, offline.id) : null;
    this.store.setState({ match, timer, finalize, bombWindow: null });
    this.announceCallDeclarations(previousView, view);
  }

  /**
   * 새로 라지티츄/스몰티츄를 선언한 플레이어가 있으면 즉시 토스트로 알린다.
   * (이전 뷰와 같은 라운드일 때만 — 재접속·합류 직후의 기존 선언은 알리지 않는다)
   */
  private announceCallDeclarations(previous: PlayerView | null, next: PlayerView | null): void {
    const declared = newlyDeclaredCalls(previous, next);
    if (!next || declared.length === 0) return;
    const seats = this.store.getState().match?.seats ?? [];
    const nameOf = (seat: Seat): string => seats.find((info) => info.seat === seat)?.nickname ?? `플레이어 ${seat + 1}`;
    const relationOf = (seat: Seat): string => seatRelationLabel(next.you, seat);
    // 한 번의 갱신에 여러 명이 선언했으면 한 줄로 합쳐 알린다.
    const text = declared.map((entry) => callNoticeText(entry, next.you, nameOf, relationOf)).join(' / ');
    this.showNotice(text, 'success');
  }

  private scheduleOfflineBots(extraDelayMs = 0): void {
    if (this.offlineBotTimer) {
      clearTimeout(this.offlineBotTimer);
      this.offlineBotTimer = null;
    }
    const offline = this.offline;
    if (!offline) return;
    if (offline.nextBotAction() === null) {
      this.syncOfflineState();
      return;
    }
    this.offlineBotTimer = setTimeout(() => {
      this.offlineBotTimer = null;
      const current = this.offline;
      if (!current) return;
      const before = current.view;
      if (current.stepBot()) {
        const after = current.view;
        this.syncOfflineState();
        this.scheduleOfflineBots(this.trickClearedDelay(before, after));
        return;
      }
      this.scheduleOfflineBots();
    }, OFFLINE_BOT_DELAY_MS + extraDelayMs);
  }

  private tickOfflineTimeout(): void {
    const offline = this.offline;
    if (!offline || !offline.needsHumanAction() || this.offlineDeadline === null) return;
    if (Date.now() < this.offlineDeadline) return;
    const before = offline.view;
    const result = offline.applyTimeout();
    if (!result || !result.ok) return;
    this.showNotice('시간 초과 — 자동으로 진행했습니다.', 'info');
    this.offlineDeadline = null;
    this.offlineDecisionPhase = null;
    this.syncOfflineState();
    this.scheduleOfflineBots(this.trickClearedDelay(before, offline.view));
  }

  // -------------------------------------------------------------------------
  // 5단계: 클랜 · 내전 리그 (서버 REST API ↔ 오프라인 체험 모드)
  // -------------------------------------------------------------------------

  private clanState(patch: Partial<ClanUiState>): void {
    this.store.setState((state) => ({ clan: { ...state.clan, ...patch } }));
  }

  private leagueSummaryFromDetail(league: LeagueDetail) {
    return {
      id: league.id,
      clanId: league.clanId,
      title: league.title,
      status: league.status,
      startDate: league.startDate,
      endDate: league.endDate,
      teamCount: league.teamCount,
      draftMode: league.draftMode,
      allowMidLeagueJoin: league.allowMidLeagueJoin,
      participantCount: league.participants.length,
      teamCountFilled: league.teams.length,
      completedMatches: league.completedMatches,
      totalMatches: league.totalMatches,
      championTeamId: league.championTeamId,
      championTeamName: league.championTeamName,
      createdAt: league.createdAt,
    };
  }

  /** 리그 상세를 상태에 반영하고, 클랜 상세의 리그 목록 요약도 맞춘다 */
  private applyLeagueDetail(league: LeagueDetail): void {
    const current = this.store.getState().clan;
    let detail = current.detail;
    if (detail && detail.id === league.clanId) {
      const summary = this.leagueSummaryFromDetail(league);
      const exists = detail.leagues.some((entry) => entry.id === league.id);
      const leagues = exists
        ? detail.leagues.map((entry) => (entry.id === league.id ? summary : entry))
        : [summary, ...detail.leagues];
      detail = { ...detail, leagues };
    }
    this.clanState({ league, detail });
  }

  /** 체험 모드 상태를 로컬 데모 인스턴스에서 다시 만든다 */
  private syncDemoClan(extra: Partial<ClanUiState> = {}): void {
    const demo = this.clanDemo;
    if (!demo) return;
    const detail = demo.clanDetail();
    const league = demo.activeLeagueDetail() ?? this.store.getState().clan.league;
    const leagueQueue = league ? demo.leagueQueueSnapshot(league.id) : null;
    const postseason = league ? demo.postseasonView(league.id) : null;
    const summary = {
      id: detail.id,
      name: detail.name,
      tag: detail.tag,
      description: detail.description,
      joinPolicy: detail.joinPolicy,
      memberCount: detail.memberCount,
      leagueCount: detail.leagues.length,
      leaderNickname: detail.leaderNickname,
      createdAt: detail.createdAt,
    };
    this.clanState({
      mode: 'demo',
      status: 'ready',
      error: null,
      list: [summary],
      myClanId: detail.id,
      myRole: demo.myRole(),
      detail,
      league,
      leagueQueue,
      postseason,
      hallOfFame: detail.hallOfFame,
      ...extra,
    });
  }

  private async runClanAction<T>(key: string, action: () => Promise<T>): Promise<T | null> {
    this.clanState({ busy: key });
    try {
      return await action();
    } catch (error) {
      this.showNotice(messageOf(error, '요청을 처리하지 못했습니다.'), 'error');
      return null;
    } finally {
      this.clanState({ busy: null });
    }
  }

  private async clanServerContext(): Promise<{ serverUrl: string; token: string } | null> {
    const state = this.store.getState();
    if (!hasServerUrl(state.settings.serverUrl)) {
      this.showNotice(
        '온라인 클랜 기능은 설정 → 서버 주소를 연결한 뒤 이용할 수 있어요. 지금은 “클랜·드래프트 체험 모드”로 바로 체험할 수 있습니다.',
        'info',
      );
      return null;
    }
    try {
      const session = await this.ensureSession();
      return { serverUrl: state.settings.serverUrl, token: session.token };
    } catch (error) {
      this.showNotice(messageOf(error, '서버에 연결할 수 없습니다.'), 'error');
      return null;
    }
  }

  private async refreshClanList(serverUrl: string, token: string): Promise<void> {
    const list = await fetchClanList(serverUrl, token, { limit: 50 });
    this.clanState({ list: list.clans, myClanId: list.myClanId, myRole: list.myRole });
  }

  /** 클랜 탭 진입: 서버 목록/내 클랜 불러오기 (또는 체험 모드 동기화) */
  async loadClanHub(): Promise<void> {
    const state = this.store.getState();
    if (state.clan.mode === 'demo' && this.clanDemo) {
      this.syncDemoClan();
      return;
    }
    if (!hasServerUrl(state.settings.serverUrl)) {
      this.clanState({ status: 'ready', error: null, mode: null });
      return;
    }
    this.clanState({ status: 'loading', error: null });
    try {
      const { token } = await this.ensureSession();
      const serverUrl = state.settings.serverUrl;
      const list = await fetchClanList(serverUrl, token, { limit: 50 });
      let detail: ClanDetail | null = null;
      if (list.myClanId) detail = await fetchClanDetail(serverUrl, token, list.myClanId);
      this.clanState({
        status: 'ready',
        error: null,
        list: list.clans,
        myClanId: list.myClanId,
        myRole: list.myRole,
        detail,
        hallOfFame: detail?.hallOfFame ?? [],
      });
    } catch (error) {
      this.clanState({ status: 'error', error: messageOf(error, '클랜 정보를 불러오지 못했습니다.') });
    }
  }

  /** 서버 없이 바로 체험: 샘플 멤버 8명 + 기본 3팀 리그 */
  startClanDemo(): void {
    this.clanDemo = new LocalClanDemo();
    this.clanDemo.startDefaultLeague();
    this.store.setState({ route: 'clan' });
    this.syncDemoClan({ league: null });
    this.showNotice('클랜·드래프트 체험 모드 시작 — 샘플 멤버 8명', 'success');
  }

  resetClanDemo(): void {
    this.clanDemo = new LocalClanDemo();
    this.clanDemo.startDefaultLeague();
    this.store.setState({ route: 'clan' });
    this.syncDemoClan({ league: null });
    this.showNotice('체험 모드를 처음 상태로 되돌렸습니다.', 'info');
  }

  exitClanDemo(): void {
    this.clanDemo = null;
    this.clanState({ ...createInitialClanState() });
    const state = this.store.getState();
    if (state.route === 'league' || state.route === 'clan') this.store.setState({ route: 'clan' });
    void this.loadClanHub();
  }

  async createClan(input: CreateClanRequest): Promise<boolean> {
    if (this.store.getState().clan.mode === 'demo') {
      this.showNotice('체험 모드에서는 샘플 클랜을 그대로 사용합니다.', 'info');
      return false;
    }
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction('createClan', async () => {
      const detail = await createClanApi(ctx.serverUrl, ctx.token, input);
      this.clanState({ detail, myClanId: detail.id, myRole: detail.myRole, status: 'ready', error: null });
      await this.refreshClanList(ctx.serverUrl, ctx.token);
      this.showNotice(`클랜 '${detail.name}'을(를) 만들었습니다.`, 'success');
      return true;
    });
    return result === true;
  }

  async joinClanWithCode(rawCode: string): Promise<boolean> {
    const code = normalizeInviteCode(rawCode);
    if (!isValidInviteCode(code)) {
      this.showNotice('클랜 초대 코드는 영문 대문자/숫자 6자리입니다.', 'error');
      return false;
    }
    if (this.store.getState().clan.mode === 'demo') {
      this.showNotice('체험 모드에서는 이미 샘플 클랜에 가입되어 있습니다.', 'info');
      return false;
    }
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction('joinClan', async () => {
      const response = await joinClanApi(ctx.serverUrl, ctx.token, { inviteCode: code });
      this.clanState({ detail: response.clan, myClanId: response.clan.id, myRole: response.clan.myRole });
      await this.refreshClanList(ctx.serverUrl, ctx.token);
      this.showNotice(`'${response.clan.name}' 클랜에 가입했습니다.`, 'success');
      return true;
    });
    return result === true;
  }

  /** 목록에서 클랜 가입 신청 (공개면 바로 가입, 승인제면 신청) */
  async applyToClan(clanId: string): Promise<boolean> {
    if (this.store.getState().clan.mode === 'demo') {
      this.showNotice('체험 모드에서는 이미 샘플 클랜에 가입되어 있습니다.', 'info');
      return false;
    }
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction('joinClan', async () => {
      const response = await joinClanApi(ctx.serverUrl, ctx.token, { clanId });
      if (response.joined) {
        this.clanState({ detail: response.clan, myClanId: response.clan.id, myRole: response.clan.myRole });
        this.showNotice(`'${response.clan.name}' 클랜에 가입했습니다.`, 'success');
      } else {
        this.showNotice('가입 신청을 보냈습니다. 클랜장/부클랜장의 승인을 기다려 주세요.', 'info');
      }
      await this.refreshClanList(ctx.serverUrl, ctx.token);
      return true;
    });
    return result === true;
  }

  async leaveClan(): Promise<void> {
    if (this.store.getState().clan.mode === 'demo') {
      this.showNotice('체험 모드에서는 탈퇴 대신 “체험 종료”를 눌러 주세요.', 'info');
      return;
    }
    const clanId = this.store.getState().clan.detail?.id;
    if (!clanId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('leaveClan', async () => {
      const result = await leaveClanApi(ctx.serverUrl, ctx.token, clanId);
      this.clanState({ detail: null, myClanId: null, myRole: null, league: null });
      await this.refreshClanList(ctx.serverUrl, ctx.token);
      this.showNotice(result.dissolved ? '클랜을 해산했습니다.' : '클랜에서 탈퇴했습니다.', 'success');
    });
  }

  async updateClanNotice(notice: string): Promise<void> {
    if (this.store.getState().clan.mode === 'demo' && this.clanDemo) {
      this.clanDemo.updateNotice(notice);
      this.syncDemoClan();
      this.showNotice('클랜 공지를 수정했습니다.', 'success');
      return;
    }
    const clanId = this.store.getState().clan.detail?.id;
    if (!clanId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('notice', async () => {
      const detail = await updateClanNoticeApi(ctx.serverUrl, ctx.token, clanId, notice);
      this.clanState({ detail });
      this.showNotice('클랜 공지를 수정했습니다.', 'success');
    });
  }

  async decideJoinRequest(requestId: string, action: 'approve' | 'reject'): Promise<void> {
    if (this.store.getState().clan.mode === 'demo' && this.clanDemo) {
      try {
        if (action === 'approve') this.clanDemo.approveRequest(requestId);
        else this.clanDemo.rejectRequest(requestId);
        this.syncDemoClan();
        this.showNotice(action === 'approve' ? '가입 신청을 승인했습니다.' : '가입 신청을 거절했습니다.', 'success');
      } catch (error) {
        this.showNotice(messageOf(error, '가입 신청을 처리하지 못했습니다.'), 'error');
      }
      return;
    }
    const clanId = this.store.getState().clan.detail?.id;
    if (!clanId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction(`request:${requestId}`, async () => {
      const detail = await decideClanJoinRequest(ctx.serverUrl, ctx.token, clanId, requestId, action);
      this.clanState({ detail });
      this.showNotice(action === 'approve' ? '가입 신청을 승인했습니다.' : '가입 신청을 거절했습니다.', 'success');
    });
  }

  async updateClanMember(userId: string, patch: { role?: ClanRole; kick?: boolean }): Promise<void> {
    if (this.store.getState().clan.mode === 'demo') {
      this.showNotice('체험 모드에서는 클랜원 관리 기능을 지원하지 않습니다.', 'info');
      return;
    }
    const clanId = this.store.getState().clan.detail?.id;
    if (!clanId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction(`member:${userId}`, async () => {
      const detail = await updateClanMemberApi(ctx.serverUrl, ctx.token, clanId, userId, patch);
      this.clanState({ detail, myRole: detail.myRole });
      const message = patch.kick ? '클랜원을 추방했습니다.' : patch.role === 'leader' ? '클랜장을 위임했습니다.' : '역할을 변경했습니다.';
      this.showNotice(message, 'success');
    });
  }

  async createLeague(input: CreateLeagueRequest): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const league = this.clanDemo.createLeague(input);
        this.applyLeagueDetail(league);
        this.syncDemoClan({ league });
        this.store.setState({ route: 'league' });
        this.showNotice('내전 리그를 만들었습니다.', 'success');
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '리그를 만들지 못했습니다.'), 'error');
        return false;
      }
    }
    const clanId = clanState.detail?.id ?? clanState.myClanId;
    if (!clanId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction('createLeague', async () => {
      const league = await createClanLeague(ctx.serverUrl, ctx.token, clanId, input);
      this.applyLeagueDetail(league);
      this.store.setState({ route: 'league' });
      this.showNotice('내전 리그를 만들었습니다.', 'success');
      return true;
    });
    return result === true;
  }

  async openLeague(leagueId: string): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const league = this.clanDemo.openLeague(leagueId);
        this.syncDemoClan({ league });
        this.store.setState({ route: 'league' });
      } catch (error) {
        this.showNotice(messageOf(error, '리그를 열지 못했습니다.'), 'error');
      }
      return;
    }
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('openLeague', async () => {
      const league = await fetchLeague(ctx.serverUrl, ctx.token, leagueId);
      let detail = this.store.getState().clan.detail;
      if (!detail || detail.id !== league.clanId) {
        detail = await fetchClanDetail(ctx.serverUrl, ctx.token, league.clanId);
      }
      this.clanState({ detail, myRole: detail.myRole, league });
      this.applyLeagueDetail(league);
      try {
        const queue = await fetchLeagueQueue(ctx.serverUrl, ctx.token, leagueId);
        this.clanState({ leagueQueue: queue });
      } catch {
        this.clanState({ leagueQueue: null });
      }
      try {
        const postseason = await fetchPostseason(ctx.serverUrl, ctx.token, leagueId);
        this.clanState({ postseason });
      } catch {
        this.clanState({ postseason: null });
      }
      this.store.setState({ route: 'league' });
    });
  }

  /** 리그 상세 새로고침 */
  async refreshLeague(): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      this.syncDemoClan();
      return;
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('refreshLeague', async () => {
      const league = await fetchLeague(ctx.serverUrl, ctx.token, leagueId);
      this.applyLeagueDetail(league);
      const queue = await fetchLeagueQueue(ctx.serverUrl, ctx.token, leagueId);
      this.clanState({ leagueQueue: queue });
      try {
        const postseason = await fetchPostseason(ctx.serverUrl, ctx.token, leagueId);
        this.clanState({ postseason });
      } catch {
        this.clanState({ postseason: null });
      }
    });
  }

  /** 7단계: 포스트시즌 정보만 새로고침 (서버 GET /leagues/:leagueId/postseason) */
  async refreshPostseason(): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      this.syncDemoClan();
      return;
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('postseason:refresh', async () => {
      const postseason = await fetchPostseason(ctx.serverUrl, ctx.token, leagueId);
      this.clanState({ postseason });
    });
  }

  private demoLeagueAction(key: string, action: (demo: LocalClanDemo) => LeagueDetail): void {
    const demo = this.clanDemo;
    if (!demo) return;
    this.clanState({ busy: key });
    try {
      const league = action(demo);
      this.syncDemoClan({ league });
    } catch (error) {
      this.showNotice(messageOf(error, '요청을 처리하지 못했습니다.'), 'error');
    } finally {
      this.clanState({ busy: null });
    }
  }

  async joinLeague(): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo') {
      this.showNotice('체험 모드에서는 샘플 멤버 전원이 이미 참가 신청되어 있습니다.', 'info');
      return;
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('joinLeague', async () => {
      const league = await joinLeagueApi(ctx.serverUrl, ctx.token, leagueId);
      this.applyLeagueDetail(league);
      this.showNotice('리그에 참가 신청했습니다.', 'success');
    });
  }

  async leaveLeague(): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo') {
      this.showNotice('체험 모드에서는 참가 취소를 지원하지 않습니다.', 'info');
      return;
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('leaveLeague', async () => {
      const league = await leaveLeagueApi(ctx.serverUrl, ctx.token, leagueId);
      this.applyLeagueDetail(league);
      this.showNotice('리그 참가를 취소했습니다.', 'info');
    });
  }

  async setLeagueCaptain(userId: string, isCaptain: boolean): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo') {
      this.demoLeagueAction('captain', (demo) => demo.toggleCaptain(userId));
      return;
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction(`captain:${userId}`, async () => {
      const league = await setLeagueCaptain(ctx.serverUrl, ctx.token, leagueId, { userId, isCaptain });
      this.applyLeagueDetail(league);
    });
  }

  async startLeagueDraft(): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo') {
      this.demoLeagueAction('startDraft', (demo) => demo.startDraft());
      return;
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('startDraft', async () => {
      const league = await startLeagueDraft(ctx.serverUrl, ctx.token, leagueId);
      this.applyLeagueDetail(league);
      this.showNotice('드래프트를 시작했습니다!', 'success');
    });
  }

  async draftLeaguePick(userId: string): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo') {
      this.demoLeagueAction('pick', (demo) => demo.draftPick(userId));
      return;
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('pick', async () => {
      const league = await draftLeaguePick(ctx.serverUrl, ctx.token, leagueId, userId);
      this.applyLeagueDetail(league);
    });
  }

  async recordLeagueMatchResult(matchId: string, scoreA: number, scoreB: number): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo') {
      const demo = this.clanDemo;
      if (!demo) return false;
      try {
        const league = demo.recordMatchResult(matchId, scoreA, scoreB);
        this.syncDemoClan({ league });
        this.showNotice('경기 결과를 기록했습니다.', 'success');
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '경기 결과를 기록하지 못했습니다.'), 'error');
        return false;
      }
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction(`result:${matchId}`, async () => {
      const league = await recordLeagueMatch(ctx.serverUrl, ctx.token, leagueId, matchId, scoreA, scoreB);
      this.applyLeagueDetail(league);
      this.showNotice('경기 결과를 기록했습니다.', 'success');
      return true;
    });
    return result === true;
  }

  async completeLeague(): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo') {
      this.demoLeagueAction('complete', (demo) => demo.completeLeague());
      this.showNotice('리그를 종료했습니다.', 'success');
      return;
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('complete', async () => {
      const league = await completeClanLeague(ctx.serverUrl, ctx.token, leagueId);
      this.applyLeagueDetail(league);
      this.showNotice('리그를 종료했습니다.', 'success');
    });
  }

  async setAllowMidLeagueJoin(allow: boolean): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo') {
      this.demoLeagueAction('settings', (demo) => demo.setAllowMidLeagueJoin(allow));
      this.showNotice(
        allow ? '진행 중 새 클랜원 추가를 허용했습니다.' : '진행 중 새 클랜원 추가를 비허용으로 바꿨습니다.',
        'success',
      );
      return;
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('settings', async () => {
      const league = await updateLeagueSettingsApi(ctx.serverUrl, ctx.token, leagueId, { allowMidLeagueJoin: allow });
      this.applyLeagueDetail(league);
      this.showNotice(
        allow ? '진행 중 새 클랜원 추가를 허용했습니다.' : '진행 중 새 클랜원 추가를 비허용으로 바꿨습니다.',
        'success',
      );
    });
  }

  async addLeagueTeamMember(teamId: string, userId: string): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo') {
      const demo = this.clanDemo;
      if (!demo) return false;
      try {
        const league = demo.addMemberToTeam(teamId, userId);
        this.syncDemoClan({ league });
        this.showNotice('팀에 클랜원을 추가했습니다.', 'success');
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '팀에 클랜원을 추가하지 못했습니다.'), 'error');
        return false;
      }
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction(`addMember:${teamId}`, async () => {
      const league = await addLeagueTeamMember(ctx.serverUrl, ctx.token, leagueId, teamId, userId);
      this.applyLeagueDetail(league);
      this.showNotice('팀에 클랜원을 추가했습니다.', 'success');
      return true;
    });
    return result === true;
  }

  // -------------------------------------------------------------------------
  // -------------------------------------------------------------------------
  // 6단계: 자동 2:2 매칭 · 판정 · 규정 수정 · 명예의 전당
  // -------------------------------------------------------------------------

  async joinLeagueQueue(input: JoinLeagueQueueRequest): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const result = this.clanDemo.joinLeagueQueue(input);
        this.syncDemoClan({ league: result.league, leagueQueue: result.queue });
        if (result.matched.length > 0) {
          const m = result.matched[0]!;
          this.showNotice(`자동 매칭 성사! ${m.teamAName} vs ${m.teamBName}${m.isDexMatch ? ' · 도감 경기' : ''}`, 'success');
        } else if (result.warnings.length > 0) {
          this.showNotice(result.warnings[0]!, 'info');
        } else {
          this.showNotice('자동 매칭 대기열에 등록했습니다. 상대 조의 페어를 기다리는 중입니다.', 'success');
        }
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '자동 매칭 대기열에 등록하지 못했습니다.'), 'error');
        return false;
      }
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction('queue:join', async () => {
      const response = await joinLeagueQueueApi(ctx.serverUrl, ctx.token, leagueId, input);
      this.applyLeagueDetail(response.league);
      this.clanState({ leagueQueue: response.queue });
      if (response.matched.length > 0) {
        const m = response.matched[0]!;
        this.showNotice(`자동 매칭 성사! ${m.teamAName} vs ${m.teamBName}${m.isDexMatch ? ' · 도감 경기' : ''}`, 'success');
        if (response.warnings.length > 0) this.showNotice(response.warnings[0]!, 'info');
      } else if (response.warnings.length > 0) {
        this.showNotice(response.warnings[0]!, 'info');
      } else {
        this.showNotice('자동 매칭 대기열에 등록했습니다.', 'success');
      }
      return true;
    });
    return result === true;
  }

  async leaveLeagueQueue(): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const result = this.clanDemo.leaveLeagueQueue();
        this.syncDemoClan({ league: result.league, leagueQueue: result.queue });
        this.showNotice('자동 매칭 대기열에서 나왔습니다.', 'info');
      } catch (error) {
        this.showNotice(messageOf(error, '자동 매칭 대기열에서 나오지 못했습니다.'), 'error');
      }
      return;
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('queue:leave', async () => {
      const response = await leaveLeagueQueueApi(ctx.serverUrl, ctx.token, leagueId);
      this.applyLeagueDetail(response.league);
      this.clanState({ leagueQueue: response.queue });
      this.showNotice('자동 매칭 대기열에서 나왔습니다.', 'info');
    });
  }

  async refreshLeagueQueue(): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      this.syncDemoClan();
      return;
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('queue:refresh', async () => {
      const queue = await fetchLeagueQueue(ctx.serverUrl, ctx.token, leagueId);
      this.clanState({ leagueQueue: queue });
    });
  }

  async resolveLeagueMatch(matchId: string, input: ResolveLeagueMatchRequest): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo') {
      const demo = this.clanDemo;
      if (!demo) return false;
      try {
        const league = demo.resolveLeagueMatch(matchId, input);
        this.syncDemoClan({ league });
        this.showNotice('경기 판정을 반영했습니다.', 'success');
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '경기 판정을 반영하지 못했습니다.'), 'error');
        return false;
      }
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction(`resolve:${matchId}`, async () => {
      const league = await resolveLeagueMatchApi(ctx.serverUrl, ctx.token, leagueId, matchId, input);
      this.applyLeagueDetail(league);
      this.showNotice('경기 판정을 반영했습니다.', 'success');
      return true;
    });
    return result === true;
  }

  async updateLeagueSettings(patch: {
    allowMidLeagueJoin?: boolean;
    rules?: CreateLeagueRequest['rules'];
    draftLastRoundStartTeamIndex?: number | null;
    endsAt?: string | null;
  }): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const league = this.clanDemo.updateLeagueSettings(patch);
        this.syncDemoClan({ league });
        this.showNotice('리그 규정을 수정했습니다.', 'success');
      } catch (error) {
        this.showNotice(messageOf(error, '리그 규정을 수정하지 못했습니다.'), 'error');
      }
      return;
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return;
    const ctx = await this.clanServerContext();
    if (!ctx) return;
    await this.runClanAction('settings:rules', async () => {
      const league = await updateLeagueSettingsApi(ctx.serverUrl, ctx.token, leagueId, patch);
      this.applyLeagueDetail(league);
      this.showNotice('리그 규정을 수정했습니다.', 'success');
    });
  }

  // -------------------------------------------------------------------------
  // 7단계: 포스트시즌 (조장 엔트리 선별 · 세트/에결 시리즈 · 지각/베네핏/패널티)
  // -------------------------------------------------------------------------

  async startPostseason(input: StartPostseasonRequest = {}): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const postseason = this.clanDemo.startPostseason(input);
        this.syncDemoClan({ postseason });
        this.showNotice('포스트시즌을 시작했습니다. 조장 엔트리를 선별하세요.', 'success');
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '포스트시즌을 시작하지 못했습니다.'), 'error');
        return false;
      }
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction('postseason:start', async () => {
      const postseason = await startPostseasonApi(ctx.serverUrl, ctx.token, leagueId, input);
      this.clanState({ postseason });
      this.showNotice('포스트시즌을 시작했습니다. 조장 엔트리를 선별하세요.', 'success');
      return true;
    });
    return result === true;
  }

  async submitPostseasonLineup(seriesId: string, input: SubmitPostseasonLineupRequest): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const postseason = this.clanDemo.submitPostseasonLineup(seriesId, input);
        this.syncDemoClan({ postseason });
        this.showNotice('포스트시즌 엔트리를 제출했습니다.', 'success');
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '엔트리를 제출하지 못했습니다.'), 'error');
        return false;
      }
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction(`postseason:lineup:${seriesId}`, async () => {
      const postseason = await submitPostseasonLineupApi(ctx.serverUrl, ctx.token, leagueId, seriesId, input);
      this.clanState({ postseason });
      this.showNotice('포스트시즌 엔트리를 제출했습니다.', 'success');
      return true;
    });
    return result === true;
  }

  async recordPostseasonSetResult(
    seriesId: string,
    setNumber: number,
    input: RecordPostseasonSetRequest,
  ): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const postseason = this.clanDemo.recordPostseasonSetResult(seriesId, setNumber, input);
        this.syncDemoClan({ postseason });
        this.showNotice('포스트시즌 세트 결과를 기록했습니다.', 'success');
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '세트 결과를 기록하지 못했습니다.'), 'error');
        return false;
      }
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction(`postseason:set:${seriesId}:${setNumber}`, async () => {
      const postseason = await recordPostseasonSetResultApi(
        ctx.serverUrl,
        ctx.token,
        leagueId,
        seriesId,
        setNumber,
        input,
      );
      this.clanState({ postseason });
      this.showNotice('포스트시즌 세트 결과를 기록했습니다.', 'success');
      return true;
    });
    return result === true;
  }

  async applyPostseasonModifiers(seriesId: string, input: ApplyPostseasonModifiersRequest): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const postseason = this.clanDemo.applyPostseasonModifiers(seriesId, input);
        this.syncDemoClan({ postseason });
        this.showNotice('포스트시즌 베네핏/패널티를 적용했습니다.', 'success');
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '베네핏/패널티를 적용하지 못했습니다.'), 'error');
        return false;
      }
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction(`postseason:modifiers:${seriesId}`, async () => {
      const postseason = await applyPostseasonModifiersApi(ctx.serverUrl, ctx.token, leagueId, seriesId, input);
      this.clanState({ postseason });
      this.showNotice('포스트시즌 베네핏/패널티를 적용했습니다.', 'success');
      return true;
    });
    return result === true;
  }

  /** 시리즈/세트 예정 시각 설정 (관리자) */
  async setPostseasonSchedule(seriesId: string, input: SetPostseasonScheduleRequest): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const postseason = this.clanDemo.setPostseasonSchedule(seriesId, input);
        this.syncDemoClan({ postseason });
        this.showNotice('포스트시즌 예정 시각을 저장했습니다.', 'success');
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '예정 시각을 저장하지 못했습니다.'), 'error');
        return false;
      }
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction(`postseason:schedule:${seriesId}`, async () => {
      const postseason = await setPostseasonScheduleApi(ctx.serverUrl, ctx.token, leagueId, seriesId, input);
      this.clanState({ postseason });
      this.showNotice('포스트시즌 예정 시각을 저장했습니다.', 'success');
      return true;
    });
    return result === true;
  }

  /** 세트 체크인 (해당 조 조장/멤버 또는 관리자) */
  async checkInPostseasonSet(seriesId: string, setNumber: number, input: CheckInPostseasonSetRequest): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const postseason = this.clanDemo.checkInPostseasonSet(seriesId, setNumber, input);
        this.syncDemoClan({ postseason });
        this.showNotice('세트 체크인을 기록했습니다.', 'success');
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '체크인하지 못했습니다.'), 'error');
        return false;
      }
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction(`postseason:checkin:${seriesId}:${setNumber}`, async () => {
      const postseason = await checkInPostseasonSetApi(ctx.serverUrl, ctx.token, leagueId, seriesId, setNumber, input);
      this.clanState({ postseason });
      this.showNotice('세트 체크인을 기록했습니다.', 'success');
      return true;
    });
    return result === true;
  }

  /** 사다리타기/핀볼 베네핏·패널티 세트 추첨 (관리자) — 결과는 postseason.modifiers.draw 에 저장 */
  async drawPostseasonBenefit(seriesId: string, input: DrawPostseasonBenefitRequest): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const postseason = this.clanDemo.drawPostseasonBenefit(seriesId, input);
        this.syncDemoClan({ postseason });
        this.showNotice('베네핏/패널티 세트 추첨을 완료했습니다.', 'success');
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '추첨하지 못했습니다.'), 'error');
        return false;
      }
    }
    const leagueId = clanState.league?.id;
    if (!leagueId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction(`postseason:draw:${seriesId}`, async () => {
      const postseason = await drawPostseasonBenefitApi(ctx.serverUrl, ctx.token, leagueId, seriesId, input);
      this.clanState({ postseason });
      this.showNotice('베네핏/패널티 세트 추첨을 완료했습니다.', 'success');
      return true;
    });
    return result === true;
  }

  async addHallOfFame(input: AddHallOfFameRequest): Promise<boolean> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      try {
        const entries = this.clanDemo.addHallOfFame(input);
        this.syncDemoClan({ hallOfFame: entries });
        this.showNotice('명예의 전당에 등록했습니다.', 'success');
        return true;
      } catch (error) {
        this.showNotice(messageOf(error, '명예의 전당에 등록하지 못했습니다.'), 'error');
        return false;
      }
    }
    const clanId = clanState.detail?.id ?? clanState.myClanId;
    if (!clanId) return false;
    const ctx = await this.clanServerContext();
    if (!ctx) return false;
    const result = await this.runClanAction('hallOfFame:add', async () => {
      const response = await addHallOfFameApi(ctx.serverUrl, ctx.token, clanId, input);
      const currentDetail = this.store.getState().clan.detail;
      this.clanState({
        hallOfFame: response.entries,
        ...(currentDetail ? { detail: { ...currentDetail, hallOfFame: response.entries } } : {}),
      });
      this.showNotice('명예의 전당에 등록했습니다.', 'success');
      return true;
    });
    return result === true;
  }

  async loadHallOfFame(): Promise<void> {
    const clanState = this.store.getState().clan;
    if (clanState.mode === 'demo' && this.clanDemo) {
      this.clanState({ hallOfFame: this.clanDemo.hallOfFameList() });
      return;
    }
    const detail = clanState.detail;
    if (!detail) return;
    this.clanState({ hallOfFame: detail.hallOfFame ?? [] });
  }

  // 랭킹 / 설정
  // -------------------------------------------------------------------------

  async loadLeaderboard(): Promise<void> {
    const state = this.store.getState();
    if (!hasServerUrl(state.settings.serverUrl)) {
      this.store.setState({
        leaderboard: { status: 'error', rows: [], error: WEB_LEADERBOARD_NOTICE, updatedAt: null },
      });
      return;
    }
    this.store.setState({ leaderboard: { ...state.leaderboard, status: 'loading', error: null } });
    try {
      const rows = await fetchLeaderboard(state.settings.serverUrl, 20);
      this.store.setState({ leaderboard: { status: 'ready', rows, error: null, updatedAt: Date.now() } });
    } catch (error) {
      this.store.setState({
        leaderboard: {
          status: 'error',
          rows: [],
          error: messageOf(error, '랭킹을 불러오지 못했습니다.'),
          updatedAt: null,
        },
      });
    }
  }

  async saveSettings(
    patch: Partial<Pick<SettingsState, 'haptics' | 'effects' | 'serverUrl' | 'nickname'>>,
  ): Promise<{ ok: boolean; message?: string }> {
    const state = this.store.getState();
    let serverUrl = state.settings.serverUrl;
    if (patch.serverUrl !== undefined) {
      try {
        serverUrl = normalizeServerUrl(patch.serverUrl);
      } catch (error) {
        return { ok: false, message: messageOf(error, '서버 주소가 올바르지 않습니다.') };
      }
    }
    const nickname = patch.nickname !== undefined ? patch.nickname.trim().slice(0, 24) : state.settings.nickname;
    const changedServer = serverUrl !== state.settings.serverUrl;
    const settings: SettingsState = { ...state.settings, ...patch, serverUrl, nickname };

    if (changedServer) {
      // 서버가 바뀌면 기존 토큰은 다른 서버에서 유효하지 않으므로 세션을 초기화한다.
      this.disposeSocket();
      this.store.setState({
        settings,
        token: null,
        user: null,
        connection: 'idle',
        room: null,
        queue: null,
        match: null,
        timer: null,
        bombWindow: null,
        connections: null,
        finalize: null,
        rejection: null,
        clan: createInitialClanState(),
        route: 'home',
      });
      this.clanDemo = null;
      await this.persistSession(null, null);
    } else {
      this.store.setState({ settings });
    }
    await this.persistSettings();
    return { ok: true };
  }

  async testServerUrl(rawUrl: string): Promise<{ ok: boolean; message: string }> {
    try {
      const base = normalizeServerUrl(rawUrl);
      const health = await fetchHealth(base);
      return {
        ok: true,
        message: `연결 성공 — ${health.service} · protocol ${health.protocolVersion} · 룰셋 ${health.rulesetVersion}`,
      };
    } catch (error) {
      return { ok: false, message: messageOf(error, '서버에 연결할 수 없습니다.') };
    }
  }

  /** 현재 닉네임으로 게스트 세션 재발급 (닉네임 변경 후) */
  async reissueSession(): Promise<{ ok: boolean; message: string }> {
    try {
      const session = await this.ensureSession(true);
      if (this.socket) {
        this.disposeSocket();
        await this.connectNetwork();
      }
      return { ok: true, message: `'${session.user.nickname}' 닉네임으로 새 게스트 세션을 발급했습니다.` };
    } catch (error) {
      return { ok: false, message: messageOf(error, '세션을 발급하지 못했습니다.') };
    }
  }

  /**
   * 기기의 게스트 데이터(토큰·전적·설정) 삭제.
   * @param options.notice 삭제 후 띄울 공지 (기본: 로컬 데이터 삭제 안내)
   * @param options.keepRoute 현재 화면 유지 여부 (설정 화면에서 호출하면 true)
   */
  async clearLocalData(options: { notice?: string; keepRoute?: boolean } = {}): Promise<void> {
    const route = this.store.getState().route;
    this.disposeSocket();
    this.clearOfflineTimers();
    this.offline = null;
    this.requeue = null;
    this.clanDemo = null;
    if (this.storage) {
      await this.storage.removeItem(STORAGE_KEYS.session);
      await this.storage.removeItem(STORAGE_KEYS.profile);
      await this.storage.removeItem(STORAGE_KEYS.settings);
    }
    const serverUrl = this.store.getState().settings.serverUrl;
    const storageKind = this.store.getState().storageKind;
    this.store.setState({
      ...createInitialState(serverUrl),
      hydrated: true,
      storageKind,
      ...(options.keepRoute && route === 'settings' ? { route: 'settings' as const } : {}),
    });
    this.showNotice(options.notice ?? '이 기기의 게스트 데이터를 삭제했습니다.', 'success');
  }

  /**
   * 계정 삭제 (설정 → 계정 삭제).
   * - 로그인 세션 토큰이 있으면 서버 DELETE /account 로 서버 계정(레이팅·전적 익명화)을 삭제한 뒤
   *   이 기기의 저장 데이터(토큰·전적·설정)를 지운다.
   * - 토큰이 없으면(오프라인/미연결) 이 기기의 게스트 데이터만 삭제한다.
   * - 구버전 서버(404/405)·이미 만료된 토큰(401)은 로컬 정리로 이어가고, 네트워크 오류는 로컬을 지우지 않고 안내한다.
   */
  async deleteAccount(): Promise<{ ok: boolean; message: string; serverDeleted: boolean }> {
    const state = this.store.getState();
    const token = state.token;
    const serverUrl = state.settings.serverUrl;
    let serverDeleted = false;
    let notice = '이 기기의 게스트 데이터를 삭제했습니다.';

    if (token) {
      try {
        await requestAccountDeletion(serverUrl, token);
        serverDeleted = true;
        notice = '서버 계정과 이 기기의 데이터를 삭제했습니다. 새로 시작하면 새 계정(MMR 1200)으로 발급됩니다.';
      } catch (error) {
        if (error instanceof AccountDeleteError && (error.unsupported || error.status === 401)) {
          notice =
            error.unsupported
              ? '서버가 계정 삭제를 지원하지 않아 이 기기의 데이터만 삭제했습니다.'
              : '이미 만료된 세션이라 이 기기의 데이터만 삭제했습니다.';
        } else {
          const message =
            error instanceof AccountDeleteError
              ? error.message
              : messageOf(error, '계정을 삭제하지 못했습니다.');
          this.showNotice(`계정을 삭제하지 못했습니다. ${message}`, 'error');
          return { ok: false, message, serverDeleted: false };
        }
      }
    } else {
      notice = '연결된 서버 계정이 없어 이 기기의 게스트 데이터만 삭제했습니다.';
    }

    await this.clearLocalData({ notice, keepRoute: true });
    return { ok: true, message: notice, serverDeleted };
  }

  /** 다음 라운드 시작 (오프라인에서는 엔진 beginNextRound, 온라인은 액션 전송) */
  beginNextRound(): void {
    this.sendAction({ type: 'beginNextRound' });
  }

  /** 가벼운 진동 피드백 (설정의 진동 옵션 존중) */
  pulseHaptic(): void {
    if (!this.store.getState().settings.haptics) return;
    if (Platform.OS === 'web') return;
    try {
      Vibration.vibrate(20);
    } catch {
      /* 지원하지 않는 기기 무시 */
    }
  }
}

/** 앱 전역 싱글턴 컨트롤러 */
export const appController = new AppController();
