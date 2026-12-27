/**
 * 트릭포(TrickFour) 모바일 클라이언트 ↔ 서버 프로토콜 타입
 *
 * `apps/server/src/protocol.ts` (PROTOCOL_VERSION = 1.0.0)의 클라이언트 미러다.
 * 런타임 의존성을 서버 패키지에 두지 않기 위해 타입만 복제해 둔다.
 * 서버 프로토콜을 바꿀 때는 이 파일도 함께 맞춘다.
 */

import type {
  ExchangePick,
  GamePhase,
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
  connected: boolean;
  ready: boolean;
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

/** HTTP GET /leaderboard 응답의 한 행 (nickname 은 서버가 닉네임을 알면 채운다) */
export interface LeaderboardRow {
  profileId: string;
  nickname?: string | null;
  mmr: number;
  gamesPlayed: number;
  wins: number;
  peakMmr: number;
}

/** HTTP DELETE /account 성공 응답 */
export interface AccountDeletionResponse {
  deleted: boolean;
  profileId: string;
  deletedAt: string;
  anonymizedMatches?: number;
}

/** HTTP GET /health 응답 (필요한 필드만) */
export interface HealthResponse {
  status: string;
  service: string;
  protocolVersion: string;
  rulesetVersion: string;
  now: string;
  rooms?: unknown;
  queue?: { casual: number; ranked: number };
  connections?: number;
}
