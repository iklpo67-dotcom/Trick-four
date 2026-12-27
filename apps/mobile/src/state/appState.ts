/**
 * 앱 전역 상태 모델 + 서버 메시지 리듀서 (React 의존 없음 — 단위 테스트 대상)
 *
 * 온라인(WebSocket)과 오프라인 연습 모두 같은 화면 상태 모양을 사용한다.
 * - 서버에서 오는 `state` 메시지의 `view`(PlayerView)만 게임 화면의 진실로 렌더링한다.
 * - 라운드/매치 결과와 MMR 변동은 서버의 `matchFinalized`를 반영한다.
 */

import type { GamePhase, PlayerView, RoundResult, Seat, Team } from '@trickfour/game-engine';

import {
  PROTOCOL_VERSION,
  type GameMode,
  type LeaderboardRow,
  type PublicUser,
  type ServerMessage,
} from '../net/protocol';
import type {
  ClanDetail,
  ClanRole,
  ClanSummary,
  HallOfFameEntry,
  LeagueDetail,
  LeagueQueueSnapshot,
  PostseasonView,
} from '../net/clanProtocol';

export type Route = 'home' | 'matchmaking' | 'room' | 'table' | 'ranking' | 'clan' | 'league' | 'settings';
export type PlayMode = 'network' | 'offline';
export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting';
export type NoticeKind = 'info' | 'success' | 'error';
export type LeaderboardStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface ProfileStats {
  mmr: number;
  gamesPlayed: number;
  wins: number;
  peakMmr: number;
}

export const INITIAL_PROFILE: ProfileStats = { mmr: 1200, gamesPlayed: 0, wins: 0, peakMmr: 1200 };

export interface RoomSeat {
  seat: Seat;
  nickname: string;
  isBot: boolean;
  connected: boolean;
  ready: boolean;
  botControlled: boolean;
  abandoned: boolean;
  isHost: boolean;
}

export interface RoomState {
  roomId: string;
  inviteCode: string | null;
  mode: GameMode;
  hostSeat: Seat | null;
  started: boolean;
  ended: boolean;
  seats: (RoomSeat | null)[];
  /** 내 좌석 (roomCreated/joined/state에서 확정. 재접속 직후에는 null일 수 있음) */
  mySeat: Seat | null;
}

export interface QueueState {
  ticketId: string;
  mode: 'casual' | 'ranked';
  position: number;
  startedAt: number;
  allowBotFill: boolean;
}

export interface MatchSeatInfo {
  seat: Seat;
  nickname: string;
  isBot: boolean;
}

export interface MatchState {
  matchId: string;
  mode: GameMode;
  seats: MatchSeatInfo[];
  stateVersion: number;
  view: PlayerView | null;
}

export interface TimerState {
  seat: Seat;
  seats: Seat[];
  deadlineEpochMs: number;
  phase: GamePhase;
  /** 서버가 보낸 시점의 남은 시간 (진행 바 기준값) */
  remainingMs: number;
  /** 클라이언트가 메시지를 받은 시각 */
  receivedAt: number;
}

export interface ConnectionEntry {
  seat: Seat;
  connected: boolean;
  botControlled: boolean;
  isBot: boolean;
}

export interface MmrDelta {
  seat: Seat;
  before: number | null;
  after: number | null;
  delta: number | null;
  abandoned: boolean;
}

export interface FinalizeState {
  matchId: string;
  mode: GameMode;
  ranked: boolean;
  result: RoundResult | null;
  scores: [number, number];
  winnerTeam: Team | null;
  mmr: MmrDelta[];
  /** 오프라인 AI 연습 매치인지 */
  practice?: boolean;
  alreadyFinalized?: boolean;
}

export interface LeaderboardState {
  status: LeaderboardStatus;
  rows: LeaderboardRow[];
  error: string | null;
  updatedAt: number | null;
}

/** 5단계: 클랜 · 내전 리그 화면 상태 */
export type ClanStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface ClanUiState {
  /** 'demo' = 서버 없이 로컬 체험 모드, null = 서버 모드(또는 아직 시작 전) */
  mode: 'demo' | null;
  status: ClanStatus;
  error: string | null;
  /** 공개 클랜 목록 */
  list: ClanSummary[];
  myClanId: string | null;
  myRole: ClanRole | null;
  /** 내 클랜(또는 열람 중인 클랜) 상세 */
  detail: ClanDetail | null;
  /** 열려 있는 내전 리그 상세 */
  league: LeagueDetail | null;
  /** 6단계: 열려 있는 리그의 자동 2:2 페어 매칭 큐 현황 */
  leagueQueue: LeagueQueueSnapshot | null;
  /** 7단계: 열려 있는 리그의 포스트시즌 (시리즈·엔트리·자격·베네핏/패널티) */
  postseason: PostseasonView | null;
  /** 6단계: 클랜 명예의 전당 기록 */
  hallOfFame: HallOfFameEntry[];
  /** 진행 중인 액션 키 (버튼 로딩 표시) */
  busy: string | null;
}

export function createInitialClanState(): ClanUiState {
  return {
    mode: null,
    status: 'idle',
    error: null,
    list: [],
    myClanId: null,
    myRole: null,
    detail: null,
    league: null,
    leagueQueue: null,
    postseason: null,
    hallOfFame: [],
    busy: null,
  };
}

export interface SettingsState {
  haptics: boolean;
  effects: boolean;
  serverUrl: string;
  nickname: string;
}

export interface RejectionState {
  actionId: string;
  code: string;
  message: string;
  at: number;
}

export interface NoticeState {
  id: number;
  text: string;
  kind: NoticeKind;
}

export interface AppState {
  route: Route;
  playMode: PlayMode;
  connection: ConnectionStatus;
  settings: SettingsState;
  token: string | null;
  user: PublicUser | null;
  profile: ProfileStats;
  room: RoomState | null;
  queue: QueueState | null;
  match: MatchState | null;
  timer: TimerState | null;
  bombWindow: { openedBy: Seat; deadlineEpochMs: number } | null;
  connections: ConnectionEntry[] | null;
  finalize: FinalizeState | null;
  rejection: RejectionState | null;
  notice: NoticeState | null;
  leaderboard: LeaderboardState;
  clan: ClanUiState;
  hydrated: boolean;
  storageKind: string;
}

export function createInitialState(serverUrl: string): AppState {
  return {
    route: 'home',
    playMode: 'network',
    connection: 'idle',
    settings: { haptics: true, effects: true, serverUrl, nickname: '' },
    token: null,
    user: null,
    profile: { ...INITIAL_PROFILE },
    room: null,
    queue: null,
    match: null,
    timer: null,
    bombWindow: null,
    connections: null,
    finalize: null,
    rejection: null,
    notice: null,
    leaderboard: { status: 'idle', rows: [], error: null, updatedAt: null },
    clan: createInitialClanState(),
    hydrated: false,
    storageKind: 'memory',
  };
}

export function makeNotice(state: AppState, text: string, kind: NoticeKind = 'info'): NoticeState {
  return { id: (state.notice?.id ?? 0) + 1, text, kind };
}

export function applyLocalNotice(state: AppState, text: string, kind: NoticeKind = 'info'): AppState {
  return { ...state, notice: makeNotice(state, text, kind) };
}

export function dismissNotice(state: AppState, id: number): AppState {
  if (state.notice?.id !== id) return state;
  return { ...state, notice: null };
}

export function setRoute(state: AppState, route: Route): AppState {
  return state.route === route ? state : { ...state, route };
}

/** 오프라인 연습 매치 종료 시 서버의 matchFinalized에 해당하는 로컬 결과 */
export function offlineFinalizeFromView(view: PlayerView, matchId: string): FinalizeState | null {
  if (view.phase !== 'MATCH_END') return null;
  return {
    matchId,
    mode: 'custom',
    ranked: false,
    practice: true,
    result: view.roundResult,
    scores: [view.scores[0], view.scores[1]],
    winnerTeam: view.matchWinner,
    mmr: ([0, 1, 2, 3] as Seat[]).map((seat) => ({
      seat,
      before: null,
      after: null,
      delta: null,
      abandoned: false,
    })),
  };
}

/**
 * 랭크전 정산 결과로 로컬 프로필(MMR·전적)을 갱신한다.
 * - 이미 정산된 매치(alreadyFinalized)는 중복 반영하지 않는다.
 * - 봇 포함·탈주 등 보정 계수는 서버가 계산한 after/delta를 그대로 사용한다.
 */
export function applyFinalizeToProfile(
  profile: ProfileStats,
  message: Extract<ServerMessage, { type: 'matchFinalized' }>,
  youSeat: Seat | undefined,
): ProfileStats {
  if (!message.ranked || message.alreadyFinalized || youSeat === undefined) return profile;
  const mine = message.mmr.find((entry) => entry.seat === youSeat);
  if (!mine || mine.after === null || mine.delta === null) return profile;
  const won = message.winnerTeam !== null && message.winnerTeam === ((youSeat % 2) as Team);
  return {
    mmr: mine.after,
    gamesPlayed: profile.gamesPlayed + 1,
    wins: profile.wins + (won ? 1 : 0),
    peakMmr: Math.max(profile.peakMmr, mine.after),
  };
}

/** 서버 메시지 1건을 현재 상태에 반영한 새 상태를 반환한다 (순수 함수) */
export function applyServerMessage(state: AppState, message: ServerMessage, now: number = Date.now()): AppState {
  switch (message.type) {
    case 'welcome': {
      const mismatch = message.protocolVersion !== PROTOCOL_VERSION;
      return {
        ...state,
        connection: 'connected',
        user: message.user,
        ...(mismatch
          ? {
              notice: makeNotice(
                state,
                `서버 프로토콜(${message.protocolVersion})과 앱(${PROTOCOL_VERSION}) 버전이 다릅니다.`,
                'error',
              ),
            }
          : {}),
      };
    }

    case 'roomCreated': {
      const sameRoom = state.room?.roomId === message.roomId;
      return {
        ...state,
        route: 'room',
        queue: null,
        match: null,
        finalize: null,
        timer: null,
        bombWindow: null,
        room: {
          roomId: message.roomId,
          inviteCode: message.inviteCode,
          mode: sameRoom ? state.room!.mode : 'custom',
          hostSeat: sameRoom ? state.room!.hostSeat : message.seat,
          started: false,
          ended: false,
          seats: sameRoom ? state.room!.seats : [null, null, null, null],
          mySeat: message.seat,
        },
      };
    }

    case 'joined': {
      const sameRoom = state.room?.roomId === message.roomId;
      return {
        ...state,
        route: 'room',
        queue: null,
        match: null,
        finalize: null,
        timer: null,
        bombWindow: null,
        room: {
          roomId: message.roomId,
          inviteCode: message.inviteCode ?? (sameRoom ? state.room!.inviteCode : null),
          mode: sameRoom ? state.room!.mode : 'custom',
          hostSeat: sameRoom ? state.room!.hostSeat : null,
          started: false,
          ended: false,
          seats: sameRoom ? state.room!.seats : [null, null, null, null],
          mySeat: message.seat,
        },
      };
    }

    case 'roomInfo': {
      const sameRoom = state.room?.roomId === message.roomId;
      const seats: (RoomSeat | null)[] = message.seats.map((seat) => (seat ? { ...seat } : null));
      const room: RoomState = {
        roomId: message.roomId,
        inviteCode: message.inviteCode,
        mode: message.mode,
        hostSeat: message.hostSeat,
        started: message.started,
        ended: message.ended,
        seats,
        mySeat: sameRoom ? state.room!.mySeat : (state.room?.mySeat ?? null),
      };
      let route: Route = state.route;
      if (state.route !== 'table') {
        if (message.started && !message.ended) route = 'table';
        else if (message.ended) route = 'home';
        else route = 'room';
      }
      return { ...state, room, route };
    }

    case 'matchStarted': {
      return {
        ...state,
        playMode: 'network',
        route: 'table',
        queue: null,
        finalize: null,
        rejection: null,
        timer: null,
        bombWindow: null,
        match: {
          matchId: message.matchId,
          mode: message.mode,
          seats: message.seats.map((seat) => ({ ...seat })),
          stateVersion: message.stateVersion,
          view: null,
        },
      };
    }

    case 'state': {
      const view = message.view;
      const room = state.room && state.room.mySeat !== view.you ? { ...state.room, mySeat: view.you } : state.room;
      const existing = state.match;
      const match: MatchState = existing
        ? { ...existing, stateVersion: message.stateVersion, view }
        : {
            matchId: 'match',
            mode: room?.mode ?? 'custom',
            seats: (room?.seats ?? [])
              .filter((seat): seat is RoomSeat => seat !== null)
              .map((seat) => ({ seat: seat.seat, nickname: seat.nickname, isBot: seat.isBot })),
            stateVersion: message.stateVersion,
            view,
          };
      const finalize = view.phase === 'MATCH_END' ? state.finalize : null;
      const timer = state.timer && state.timer.phase !== view.phase ? null : state.timer;
      const bombWindow = view.phase === 'PLAY' && view.currentPlay !== null ? state.bombWindow : null;
      return { ...state, playMode: 'network', route: 'table', room, match, finalize, timer, bombWindow };
    }

    case 'actionRejected': {
      return {
        ...state,
        rejection: { actionId: message.actionId, code: message.code, message: message.message, at: now },
        notice: makeNotice(state, message.message || `액션이 거부되었습니다 (${message.code})`, 'error'),
      };
    }

    case 'turnTimer': {
      return {
        ...state,
        timer: {
          seat: message.seat,
          seats: message.seats.slice(),
          deadlineEpochMs: message.deadlineEpochMs,
          phase: message.phase,
          remainingMs: message.remainingMs,
          receivedAt: now,
        },
      };
    }

    case 'connection': {
      return {
        ...state,
        connections: message.seats.map((seat) => ({ ...seat })),
      };
    }

    case 'bombWindow': {
      return {
        ...state,
        bombWindow: { openedBy: message.openedBy, deadlineEpochMs: message.deadlineEpochMs },
      };
    }

    case 'matchFinalized': {
      const youSeat = state.match?.view?.you;
      const profile = applyFinalizeToProfile(state.profile, message, youSeat);
      return {
        ...state,
        profile,
        timer: null,
        finalize: {
          matchId: message.matchId,
          mode: message.mode,
          ranked: message.ranked,
          result: message.result,
          scores: [message.scores[0], message.scores[1]],
          winnerTeam: message.winnerTeam,
          mmr: message.mmr.map((entry) => ({ ...entry })),
          alreadyFinalized: message.alreadyFinalized === true,
        },
      };
    }

    case 'queued': {
      const existing = state.queue && state.queue.mode === message.mode ? state.queue : null;
      return {
        ...state,
        route: 'matchmaking',
        queue: {
          ticketId: message.ticketId,
          mode: message.mode,
          position: message.position,
          startedAt: existing?.startedAt ?? now,
          allowBotFill: existing?.allowBotFill ?? message.mode === 'casual',
        },
      };
    }

    case 'queueLeft': {
      return {
        ...state,
        queue: null,
        route: state.route === 'matchmaking' ? 'home' : state.route,
      };
    }

    case 'matched': {
      return {
        ...state,
        queue: null,
        notice: makeNotice(state, '매칭 성사! 잠시 후 게임이 시작됩니다.', 'success'),
      };
    }

    case 'roomLeft': {
      return {
        ...state,
        route: 'home',
        room: null,
        queue: null,
        match: null,
        timer: null,
        bombWindow: null,
        connections: null,
        finalize: null,
        rejection: null,
      };
    }

    case 'error': {
      return {
        ...state,
        notice: makeNotice(state, message.message || message.code, 'error'),
      };
    }

    case 'pong':
      return state;

    default:
      return state;
  }
}

/** 랭크/전적 화면의 "내 좌석" 찾기 (재접속 직후 mySeat이 비어 있으면 닉네임으로 추정) */
export function resolveMySeat(room: RoomState | null, user: PublicUser | null): Seat | null {
  if (!room) return null;
  if (room.mySeat !== null) return room.mySeat;
  if (!user) return null;
  const match = room.seats.find((seat) => seat !== null && !seat.isBot && seat.nickname === user.nickname);
  return match ? match.seat : null;
}

/** 방이 시작 가능한 상태인지 (4좌석 채워짐 + 사람 전원 준비) — 서버가 최종 판정 */
export function canHostStart(room: RoomState | null): boolean {
  if (!room || room.started || room.ended) return false;
  if (room.seats.length < 4) return false;
  return room.seats.every((seat) => seat !== null && (seat.isBot || seat.ready));
}
