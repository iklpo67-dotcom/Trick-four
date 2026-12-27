/**
 * 클라이언트 ↔ 서버 WebSocket 메시지 프로토콜 (JSON text frame)
 *
 * docs/ARCHITECTURE.md 10장의 메시지 타입을 2단계 구현에 맞춰 구체화했다.
 * - 클라이언트는 "의도(action)"만 보내고, 서버가 엔진 순수 함수로 권위 판정한다.
 * - 서버 → 클라이언트 게임 상태는 항상 getPlayerView(state, seat) 결과(PlayerView)만 전송한다.
 */

import type {
  Combo,
  ExchangePick,
  GamePhase,
  PlayerStatus,
  PlayerView,
  RoundResult,
  Seat,
  Team,
} from '@trickfour/game-engine';

export const PROTOCOL_VERSION = '1.0.0';

export type GameMode = 'custom' | 'casual' | 'ranked';

/** 클라이언트 → 서버 게임 액션 (엔진 액션 이름과 1:1) */
export type ClientAction =
  | { type: 'decideGrandCall'; call: boolean }
  | { type: 'submitExchange'; pick: ExchangePick }
  | { type: 'decideSmallCall'; call: boolean }
  | { type: 'playCards'; cardIds: string[]; wish?: number }
  | { type: 'pass' }
  | { type: 'chooseDragonGift'; targetSeat: Seat }
  | { type: 'beginNextRound' };

export type ClientMessage =
  | { type: 'ping' }
  | { type: 'createRoom'; requestId?: string }
  | { type: 'joinRoom'; requestId?: string; inviteCode: string }
  | { type: 'leaveRoom'; requestId?: string }
  | { type: 'setReady'; requestId?: string; ready: boolean }
  | { type: 'addBot'; requestId?: string; seat?: Seat }
  | { type: 'fillBots'; requestId?: string }
  | { type: 'removeBot'; requestId?: string; seat: Seat }
  | { type: 'startMatch'; requestId?: string }
  | { type: 'enqueue'; requestId?: string; mode: 'casual' | 'ranked'; allowBotFill?: boolean }
  | { type: 'cancelQueue'; requestId?: string }
  | { type: 'action'; actionId: string; expectedStateVersion?: number; action: ClientAction }
  | { type: 'requestState' };

export interface PublicUser {
  userId: string;
  nickname: string;
  isGuest: boolean;
}

export interface SeatInfo {
  seat: Seat;
  nickname: string;
  isBot: boolean;
  /** 소켓이 살아 있는지 (봇은 항상 true) */
  connected: boolean;
  ready: boolean;
  /** 연결 끊김/타임아웃으로 봇이 대리 중인지 */
  botControlled: boolean;
  abandoned: boolean;
  isHost: boolean;
}

export type ServerMessage =
  | {
      type: 'welcome';
      protocolVersion: string;
      rulesetVersion: string;
      user: PublicUser;
    }
  | { type: 'roomCreated'; requestId?: string; roomId: string; inviteCode: string; seat: Seat }
  | { type: 'joined'; requestId?: string; roomId: string; inviteCode: string | null; seat: Seat }
  | { type: 'roomLeft'; requestId?: string }
  | {
      type: 'roomInfo';
      roomId: string;
      inviteCode: string | null;
      mode: GameMode;
      hostSeat: Seat | null;
      started: boolean;
      ended: boolean;
      seats: (SeatInfo | null)[];
    }
  | {
      type: 'matchStarted';
      roomId: string;
      matchId: string;
      mode: GameMode;
      stateVersion: number;
      seats: { seat: Seat; nickname: string; isBot: boolean }[];
    }
  | { type: 'state'; stateVersion: number; view: PlayerView }
  | { type: 'actionRejected'; actionId: string; code: string; message: string }
  | {
      type: 'turnTimer';
      seat: Seat;
      seats: Seat[];
      deadlineEpochMs: number;
      phase: GamePhase;
      remainingMs: number;
    }
  | {
      type: 'connection';
      seats: { seat: Seat; connected: boolean; botControlled: boolean; isBot: boolean }[];
    }
  | { type: 'bombWindow'; openedBy: Seat; deadlineEpochMs: number }
  | {
      type: 'matchFinalized';
      matchId: string;
      mode: GameMode;
      ranked: boolean;
      result: RoundResult | null;
      scores: [number, number];
      winnerTeam: Team | null;
      mmr: { seat: Seat; before: number | null; after: number | null; delta: number | null; abandoned: boolean }[];
      alreadyFinalized?: boolean;
    }
  | { type: 'queued'; requestId?: string; ticketId: string; mode: 'casual' | 'ranked'; position: number }
  | { type: 'queueLeft'; requestId?: string }
  | { type: 'matched'; roomId: string; mode: GameMode; seat: Seat }
  | { type: 'pong'; now: number }
  | { type: 'error'; requestId?: string; code: string; message: string };

export interface RoomSeatSummary {
  seat: Seat;
  nickname: string;
  isBot: boolean;
}

/** 상태 동기화 디버깅용 (테스트에서 비공개 정보 미노출 검사에 사용) */
export const PRIVATE_VIEW_KEYS = [
  'hands',
  'deckRemaining',
  'deck',
  'exchangePicks',
  'captured',
  'receivedBySeat',
] as const;

export type { Combo, ExchangePick, GamePhase, PlayerStatus, PlayerView, RoundResult, Seat, Team };
