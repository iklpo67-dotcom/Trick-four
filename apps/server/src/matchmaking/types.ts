/** 매칭 성사 결과 (좌석 0..3 기준) */

export interface MatchmadeEntrant {
  userId: string;
  nickname: string;
  connectionId: string;
}

export interface MatchmadeGroup {
  mode: 'casual' | 'ranked';
  /** 좌석 0..3. null이면 AI 봇 */
  seats: (MatchmadeEntrant | null)[];
}

export interface QueueEntry {
  ticketId: string;
  userId: string;
  nickname: string;
  connectionId: string;
  mode: 'casual' | 'ranked';
  mmr: number;
  gamesPlayed: number;
  allowBotFill: boolean;
  enqueuedAt: number;
  connected: boolean;
  disconnectedAt: number | null;
}
