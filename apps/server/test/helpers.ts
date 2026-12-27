import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import {
  type Card,
  type GameState,
  getLegalPlays,
  type PlayerView,
  type Seat,
} from '@trickfour/game-engine';
import { type ServerConfig, resolveConfig } from '../src/config';
import type { ClientAction, ServerMessage } from '../src/protocol';

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 테스트용 빠른 타이머 설정 */
export function testConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return resolveConfig({
    host: '127.0.0.1',
    port: 0,
    callTimeMs: 60,
    turnTimeLeadMs: 80,
    turnTimeFollowMs: 80,
    dragonGiftTimeMs: 80,
    roundEndDelayMs: 15,
    botMoveDelayMs: 1,
    disconnectGraceMs: 50,
    queueDisconnectGraceMs: 80,
    botFillCasualMs: 20,
    botFillRankedMs: 30,
    matchTickMs: 10,
    bombWindowMs: 10,
    heartbeatIntervalMs: 60_000,
    heartbeatTimeoutMs: 120_000,
    rateLimitPerSecond: 2000,
    targetScore: 1000,
    ...overrides,
  });
}

/** TableRoom 단위 테스트용 가짜 전송기 */
export class FakeSender {
  readonly messages = new Map<string, ServerMessage[]>();

  send = (connectionId: string, message: ServerMessage): void => {
    const list = this.messages.get(connectionId) ?? [];
    list.push(message);
    this.messages.set(connectionId, list);
  };

  all(connectionId: string): ServerMessage[] {
    return this.messages.get(connectionId) ?? [];
  }

  last<T extends ServerMessage['type']>(
    connectionId: string,
    type: T,
  ): Extract<ServerMessage, { type: T }> | undefined {
    const list = this.all(connectionId);
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const msg = list[i]!;
      if (msg.type === type) return msg as Extract<ServerMessage, { type: T }>;
    }
    return undefined;
  }

  lastState(connectionId: string): Extract<ServerMessage, { type: 'state' }> | undefined {
    return this.last(connectionId, 'state');
  }

  count(connectionId: string, type: ServerMessage['type']): number {
    return this.all(connectionId).filter((m) => m.type === type).length;
  }
}

/**
 * PlayerView만 보고 사람 플레이어의 다음 액션을 고르는 테스트용 자동 응답기.
 * (실제 클라이언트처럼 서버의 PlayerView만 사용한다)
 */
export function decideFromView(
  view: PlayerView,
  options: { passWhenFollow?: boolean; callSmall?: boolean; callGrand?: boolean } = {},
): ClientAction | null {
  switch (view.phase) {
    case 'GRAND_CALL':
      if (!view.legal.canCallGrand) return null;
      return { type: 'decideGrandCall', call: options.callGrand === true };
    case 'EXCHANGE': {
      if (!view.legal.mustSubmitExchange) return null;
      const ids = view.hand.slice(0, 3).map((card) => card.id);
      return { type: 'submitExchange', pick: { toNext: ids[0]!, toPartner: ids[1]!, toPrevious: ids[2]! } };
    }
    case 'SMALL_CALL':
      if (!view.legal.canCallSmall) return null;
      return { type: 'decideSmallCall', call: options.callSmall === true };
    case 'DRAGON_GIFT': {
      if (!view.legal.mustChooseDragonGift) return null;
      const target = ((view.you + 1) % 4) as Seat;
      return { type: 'chooseDragonGift', targetSeat: target };
    }
    case 'PLAY': {
      if (!view.legal.isYourTurn) return null;
      const partial = {
        phase: 'PLAY',
        turnSeat: view.turnSeat,
        wish: view.wish,
        currentPlay: view.currentPlay,
        hands: [[], [], [], []],
      } as unknown as GameState;
      (partial.hands as Card[][])[view.you] = view.hand;
      const legal = getLegalPlays(partial, view.you).filter((p) => !p.outOfTurnBomb);
      if (legal.length === 0) {
        return view.legal.canPass ? { type: 'pass' } : null;
      }
      if (view.legal.canPass && options.passWhenFollow !== false) {
        const top = view.currentPlay;
        // 파트너가 이기고 있거나, 추종 시 무난히 패스
        if (!top || top.seat % 2 === view.you % 2) return { type: 'pass' };
      }
      const play = legal[0]!;
      return {
        type: 'playCards',
        cardIds: play.cardIds,
        ...(play.canDeclareWish ? { wish: 14 } : {}),
      };
    }
    default:
      return null;
  }
}

/** 실제 WebSocket 테스트 클라이언트 */
export class TestClient {
  readonly messages: ServerMessage[] = [];
  readonly claimed = new Set<ServerMessage>();
  closed = false;
  private ws: WebSocket | null = null;

  constructor(
    private readonly url: string,
    readonly token: string | null,
  ) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.token ? `${this.url}?token=${encodeURIComponent(this.token)}` : this.url);
      this.ws = ws;
      ws.on('open', () => resolve());
      ws.on('error', (err) => reject(err));
      ws.on('message', (data) => {
        try {
          this.messages.push(JSON.parse(data.toString('utf8')) as ServerMessage);
        } catch {
          /* ignore */
        }
      });
      ws.on('close', () => {
        this.closed = true;
      });
    });
  }

  send(message: unknown): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) throw new Error('WebSocket is not open');
    this.ws.send(JSON.stringify(message));
  }

  sendAction(action: ClientAction, expectedStateVersion?: number, actionId: string = randomUUID()): string {
    this.send({ type: 'action', actionId, expectedStateVersion, action });
    return actionId;
  }

  async waitFor<T extends ServerMessage['type']>(
    type: T,
    predicate?: (message: Extract<ServerMessage, { type: T }>) => boolean,
    timeoutMs = 15_000,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const start = Date.now();
    for (;;) {
      const found = this.messages.find(
        (m) => m.type === type && !this.claimed.has(m) && (!predicate || predicate(m as Extract<ServerMessage, { type: T }>)),
      );
      if (found) {
        this.claimed.add(found);
        return found as Extract<ServerMessage, { type: T }>;
      }
      if (Date.now() - start > timeoutMs) {
        throw new Error(`timeout waiting for ${type} (last messages: ${this.messages.slice(-5).map((m) => m.type).join(', ')})`);
      }
      await sleep(4);
    }
  }

  close(): void {
    this.ws?.close();
    this.closed = true;
  }
}

/** PlayerView의 최신 state 메시지를 보고 자동으로 액션을 보내는 폴링 루프 */
export function autoPlay(
  client: TestClient,
  options: { passWhenFollow?: boolean; callSmall?: boolean } = {},
): () => void {
  let lastVersion = 0;
  const timer = setInterval(() => {
    if (client.closed) return;
    for (let i = client.messages.length - 1; i >= 0; i -= 1) {
      const msg = client.messages[i]!;
      if (msg.type !== 'state') continue;
      if (msg.stateVersion <= lastVersion) break;
      lastVersion = msg.stateVersion;
      if (msg.view.phase === 'ROUND_END' || msg.view.phase === 'MATCH_END') break;
      const action = decideFromView(msg.view, options);
      if (action) {
        try {
          client.send({
            type: 'action',
            actionId: randomUUID(),
            expectedStateVersion: msg.stateVersion,
            action,
          });
        } catch {
          /* 소켓이 닫힌 경우 */
        }
      }
      break;
    }
  }, 2);
  return () => clearInterval(timer);
}

export function jsonContainsAny(haystack: string, needles: readonly string[]): boolean {
  return needles.some((needle) => haystack.includes(`"${needle}"`));
}
