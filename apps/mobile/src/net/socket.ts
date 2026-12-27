/**
 * 트릭포 WebSocket 클라이언트
 *
 * - `ws://host:port/ws?token=<세션 토큰>` 로 접속
 * - 최초 연결 실패는 호출자에게 오류로 알리고 재시도 루프를 돌지 않는다.
 * - 한 번 연결된 뒤 끊기면 지수 백오프(1s → 2s → 4s → 8s → 10s)로 자동 재접속한다.
 *   같은 토큰이면 서버가 같은 좌석/방/큐를 자동 복원한다.
 * - 게임 액션은 `actionId`(UUID) + `expectedStateVersion`을 함께 보낸다.
 */

import { newActionId } from '../utils/codes';
import type { ClientAction, ClientMessage, ServerMessage } from './protocol';

export type SocketStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';

export interface SocketHandlers {
  onMessage(message: ServerMessage): void;
  onStatus(status: SocketStatus): void;
}

interface OpenWaiter {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const PING_INTERVAL_MS = 15_000;
const MAX_BACKOFF_MS = 10_000;

export class TrickFourSocket {
  private ws: WebSocket | null = null;
  private readonly waiters: OpenWaiter[] = [];
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private closedByUser = false;
  private everOpened = false;
  private status: SocketStatus = 'closed';

  constructor(
    private readonly url: string,
    private readonly handlers: SocketHandlers,
  ) {}

  getStatus(): SocketStatus {
    return this.status;
  }

  /** 최초 연결 시작 (실패 시 waitForOpen이 거부된다) */
  connect(): void {
    this.closedByUser = false;
    this.everOpened = false;
    this.reconnectAttempt = 0;
    this.open();
  }

  /** 연결이 열릴 때까지 대기 (최초 연결 실패 · 타임아웃 시 거부) */
  waitForOpen(timeoutMs = 7000): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.status === 'closed' && this.reconnectTimer === null) {
      return Promise.reject(new Error('서버에 연결할 수 없습니다.'));
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: OpenWaiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(new Error('서버 연결 시간이 초과되었습니다.'));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  /** 연결 상태 (UI 표시용) */
  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  send(message: ClientMessage): boolean {
    if (!this.isConnected()) return false;
    try {
      this.ws!.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  /** 게임 액션 전송: actionId = UUID, expectedStateVersion = 마지막으로 받은 state의 버전 */
  sendAction(action: ClientAction, expectedStateVersion?: number): string {
    const actionId = newActionId();
    this.send({
      type: 'action',
      actionId,
      ...(expectedStateVersion !== undefined ? { expectedStateVersion } : {}),
      action,
    });
    return actionId;
  }

  /** 사용자가 명시적으로 연결을 닫는다 (자동 재접속 중단) */
  close(): void {
    this.closedByUser = true;
    this.stopPing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.rejectWaiters(new Error('연결이 종료되었습니다.'));
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
    this.setStatus('closed');
  }

  // -------------------------------------------------------------------------

  private setStatus(next: SocketStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.handlers.onStatus(next);
  }

  private open(): void {
    this.setStatus(this.everOpened ? 'reconnecting' : 'connecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.handleFirstConnectionFailure();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.everOpened = true;
      this.reconnectAttempt = 0;
      this.setStatus('connected');
      this.resolveWaiters();
      this.startPing();
    };

    ws.onmessage = (event: { data: unknown }) => {
      try {
        const raw = typeof event.data === 'string' ? event.data : String(event.data);
        const parsed = JSON.parse(raw) as ServerMessage;
        if (parsed && typeof parsed === 'object' && typeof (parsed as { type?: unknown }).type === 'string') {
          this.handlers.onMessage(parsed);
        }
      } catch {
        /* 잘못된 프레임은 무시 */
      }
    };

    ws.onerror = () => {
      /* onclose가 이어서 호출된다 */
    };

    ws.onclose = () => {
      this.stopPing();
      if (this.ws === ws) this.ws = null;
      if (this.closedByUser) {
        this.setStatus('closed');
        return;
      }
      if (!this.everOpened) {
        this.handleFirstConnectionFailure();
        return;
      }
      this.scheduleReconnect();
    };
  }

  /** 최초 연결 실패: 대기자에게 알리고 자동 재시도를 하지 않는다 */
  private handleFirstConnectionFailure(): void {
    this.ws = null;
    this.rejectWaiters(new Error('서버에 연결할 수 없습니다. 서버 주소와 네트워크를 확인하세요.'));
    this.setStatus('closed');
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || this.reconnectTimer !== null) return;
    this.reconnectAttempt += 1;
    const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(this.reconnectAttempt - 1, 3));
    this.setStatus('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByUser) this.open();
    }, delay);
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      this.send({ type: 'ping' });
    }, PING_INTERVAL_MS);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private resolveWaiters(): void {
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      clearTimeout(waiter.timer);
      waiter.resolve();
    }
  }

  private rejectWaiters(error: Error): void {
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }
}
