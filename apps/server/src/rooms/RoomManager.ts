/**
 * RoomManager — 친선 방(초대 코드) 생성/참가, 매칭 성사 룸 생성, 룸 수명주기 관리
 */

import { randomInt, randomUUID } from 'node:crypto';
import { SEATS, type Seat } from '@trickfour/game-engine';
import type { ServerMessage } from '../protocol.js';
import type { ServerConfig } from '../config.js';
import type { SessionUser } from '../auth/types.js';
import type { FinalizeOutcome, MatchRecord, MatchStore } from '../persistence/types.js';
import type { SettlementPolicy } from '../persistence/finalize.js';
import type { MatchmadeGroup } from '../matchmaking/types.js';
import { TableRoom, type TableRoomDeps } from './TableRoom.js';

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INVITE_LENGTH = 6;

export interface RoomManagerOptions {
  config: ServerConfig;
  store: MatchStore;
  rng: () => number;
  clock?: () => number;
  send: (connectionId: string, message: ServerMessage) => void;
  newId?: () => string;
  policy?: Partial<SettlementPolicy>;
  onConnectionBound?: (connectionId: string, roomId: string, seat: Seat) => void;
  onRoomClosed?: (roomId: string) => void;
  onMatchFinalized?: (room: TableRoom, record: MatchRecord, outcome: FinalizeOutcome) => void;
  onError?: (code: string, error: unknown) => void;
}

export type CreateRoomResult =
  | { ok: true; room: TableRoom; seat: Seat }
  | { ok: false; code: string; message: string };

export interface LeagueRoomEntrant {
  userId: string;
  nickname: string;
  connectionId: string;
}

export interface LeagueRoomInput {
  /** 리그 자동 매칭 2:2 — 팀 A 좌석 0·2, 팀 B 좌석 1·3 */
  teamA: [LeagueRoomEntrant, LeagueRoomEntrant];
  teamB: [LeagueRoomEntrant, LeagueRoomEntrant];
}

export class RoomManager {
  private readonly rooms = new Map<string, TableRoom>();
  private readonly inviteCodes = new Map<string, string>();
  private readonly options: RoomManagerOptions;
  private readonly newId: () => string;

  constructor(options: RoomManagerOptions) {
    this.options = options;
    this.newId = options.newId ?? randomUUID;
  }

  createCustomRoom(creator: Pick<SessionUser, 'userId' | 'nickname'>, connectionId: string): CreateRoomResult {
    const inviteCode = this.generateInviteCode();
    const room = this.createRoom('custom', inviteCode);
    const added = room.addHuman(creator, connectionId, { seat: 0 });
    if (!added.ok) {
      room.destroy();
      return added;
    }
    this.rooms.set(room.id, room);
    this.inviteCodes.set(inviteCode, room.id);
    return { ok: true, room, seat: added.seat };
  }

  joinRoomByCode(
    user: Pick<SessionUser, 'userId' | 'nickname'>,
    connectionId: string,
    rawCode: string,
  ): CreateRoomResult {
    const code = rawCode.trim().toUpperCase();
    const roomId = this.inviteCodes.get(code);
    if (!roomId) return { ok: false, code: 'ROOM_NOT_FOUND', message: '초대 코드에 해당하는 방이 없습니다.' };
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: '방이 존재하지 않습니다.' };
    if (room.phase !== 'lobby') return { ok: false, code: 'ROOM_STARTED', message: '이미 시작된 방입니다.' };
    const added = room.addHuman(user, connectionId);
    if (!added.ok) return added;
    return { ok: true, room, seat: added.seat };
  }

  /**
   * 6단계 리그 자동 2:2 페어 매칭 룸 — 같은 조 2명이 한 편이 되어 다른 조 2명과 바로 시작한다.
   * 매치 준비 절차 없이 startMatch 하며, 정산은 LeagueMatchmakingQueue.handleRoomFinalized 가 받는다.
   */
  createLeagueMatchmadeRoom(input: LeagueRoomInput): TableRoom {
    const room = this.createRoom('custom', null);
    this.rooms.set(room.id, room);
    const seats: { entrant: LeagueRoomEntrant; seat: Seat }[] = [
      { entrant: input.teamA[0], seat: 0 },
      { entrant: input.teamB[0], seat: 1 },
      { entrant: input.teamA[1], seat: 2 },
      { entrant: input.teamB[1], seat: 3 },
    ];
    for (const { entrant, seat } of seats) {
      const added = room.addHuman(
        { userId: entrant.userId, nickname: entrant.nickname },
        entrant.connectionId,
        { seat, ready: true },
      );
      if (!added.ok) this.options.onError?.('league_room_add_human_failed', added);
    }
    for (const { entrant, seat } of seats) {
      this.options.send(entrant.connectionId, {
        type: 'matched',
        roomId: room.id,
        mode: 'custom',
        seat,
      });
    }
    const started = room.startMatch();
    if (!started.ok) this.options.onError?.('league_room_start_failed', started);
    return room;
  }

  createMatchmadeRoom(group: MatchmadeGroup): TableRoom {
    const room = this.createRoom(group.mode, null);
    this.rooms.set(room.id, room);
    for (const seat of SEATS) {
      const entrant = group.seats[seat];
      if (entrant) {
        const added = room.addHuman(
          { userId: entrant.userId, nickname: entrant.nickname },
          entrant.connectionId,
          { seat, ready: true },
        );
        if (!added.ok) {
          this.options.onError?.('matchmade_add_human_failed', added);
        }
      } else {
        room.addBot(seat);
      }
    }
    for (const seat of SEATS) {
      const entrant = group.seats[seat];
      if (entrant) {
        this.options.send(entrant.connectionId, {
          type: 'matched',
          roomId: room.id,
          mode: group.mode,
          seat,
        });
      }
    }
    // 매칭 룸은 준비 절차 없이 바로 시작한다 (사람은 이미 연결된 상태)
    const started = room.startMatch();
    if (!started.ok) this.options.onError?.('matchmade_start_failed', started);
    return room;
  }

  private createRoom(mode: 'custom' | 'casual' | 'ranked', inviteCode: string | null): TableRoom {
    const id = this.newId();
    const deps: TableRoomDeps = {
      id,
      mode,
      inviteCode,
      config: this.options.config,
      store: this.options.store,
      rng: this.options.rng,
      clock: this.options.clock,
      send: this.options.send,
      newId: this.newId,
      onConnectionBound: this.options.onConnectionBound,
      onRoomClosed: (room) => this.closeRoom(room),
      onMatchFinalized: this.options.onMatchFinalized,
      onError: this.options.onError,
      policy: this.options.policy,
    };
    return new TableRoom(deps);
  }

  private generateInviteCode(): string {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      let code = '';
      for (let i = 0; i < INVITE_LENGTH; i += 1) {
        code += INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)];
      }
      if (!this.inviteCodes.has(code)) return code;
    }
    throw new Error('초대 코드 생성에 실패했습니다.');
  }

  getRoom(roomId: string): TableRoom | null {
    return this.rooms.get(roomId) ?? null;
  }

  getRoomByInviteCode(rawCode: string): TableRoom | null {
    const roomId = this.inviteCodes.get(rawCode.trim().toUpperCase());
    return roomId ? this.rooms.get(roomId) ?? null : null;
  }

  /** 사용자가 좌석을 가진 방 (진행 중 방 우선) */
  findRoomForUser(userId: string): TableRoom | null {
    let lobbyRoom: TableRoom | null = null;
    for (const room of this.rooms.values()) {
      if (room.isDestroyed) continue;
      const seat = room.findSeatByUser(userId);
      if (seat === undefined) continue;
      const player = room.seats[seat];
      if (!player || player.abandoned) continue;
      if (room.phase === 'active') return room;
      if (room.phase === 'lobby') lobbyRoom = lobbyRoom ?? room;
      // ended: 재접속으로 결과 화면을 다시 볼 수 있게 lobby/active 우선, 없으면 ended 반환
      if (!lobbyRoom) lobbyRoom = room;
    }
    return lobbyRoom;
  }

  closeRoom(room: TableRoom): void {
    room.destroy();
    this.rooms.delete(room.id);
    if (room.inviteCode) this.inviteCodes.delete(room.inviteCode);
    this.options.onRoomClosed?.(room.id);
  }

  stats(): { total: number; lobby: number; active: number; ended: number } {
    let lobby = 0;
    let active = 0;
    let ended = 0;
    for (const room of this.rooms.values()) {
      if (room.phase === 'lobby') lobby += 1;
      else if (room.phase === 'active') active += 1;
      else ended += 1;
    }
    return { total: this.rooms.size, lobby, active, ended };
  }

  /** 모든 방 정리 (서버 종료) */
  closeAll(): void {
    for (const room of [...this.rooms.values()]) {
      room.destroy();
    }
    this.rooms.clear();
    this.inviteCodes.clear();
  }
}
