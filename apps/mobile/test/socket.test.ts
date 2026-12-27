import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServerMessage } from '../src/net/protocol';
import { TrickFourSocket, type SocketStatus } from '../src/net/socket';

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  readonly sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.();
  }

  // ---- 테스트 도우미 ----
  serverOpen(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  serverMessage(message: ServerMessage): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  serverClose(): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.();
  }
}

const originalWebSocket = globalThis.WebSocket;

beforeEach(() => {
  FakeWebSocket.instances = [];
  (globalThis as { WebSocket: unknown }).WebSocket = FakeWebSocket;
});

afterEach(() => {
  (globalThis as { WebSocket: unknown }).WebSocket = originalWebSocket;
  vi.useRealTimers();
});

function makeSocket() {
  const messages: ServerMessage[] = [];
  const statuses: SocketStatus[] = [];
  const socket = new TrickFourSocket('ws://localhost:2567/ws?token=test', {
    onMessage: (message) => messages.push(message),
    onStatus: (status) => statuses.push(status),
  });
  return { socket, messages, statuses };
}

describe('TrickFourSocket', () => {
  it('연결하면 상태가 connecting → connected로 바뀌고 메시지·액션을 보낸다', async () => {
    const { socket, messages, statuses } = makeSocket();
    socket.connect();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.instances[0]!.url).toBe('ws://localhost:2567/ws?token=test');
    expect(statuses).toEqual(['connecting']);

    const openPromise = socket.waitForOpen(1000);
    FakeWebSocket.instances[0]!.serverOpen();
    await openPromise;
    expect(statuses).toEqual(['connecting', 'connected']);
    expect(socket.isConnected()).toBe(true);

    expect(socket.send({ type: 'ping' })).toBe(true);
    expect(JSON.parse(FakeWebSocket.instances[0]!.sent[0]!)).toEqual({ type: 'ping' });

    const actionId = socket.sendAction({ type: 'playCards', cardIds: ['SUN-5'], wish: 14 }, 7);
    expect(actionId).toMatch(/^[0-9a-f-]{36}$/);
    const payload = JSON.parse(FakeWebSocket.instances[0]!.sent[1]!);
    expect(payload).toEqual({
      type: 'action',
      actionId,
      expectedStateVersion: 7,
      action: { type: 'playCards', cardIds: ['SUN-5'], wish: 14 },
    });

    // stateVersion 없이 보내면 expectedStateVersion 필드를 생략한다
    socket.sendAction({ type: 'pass' });
    expect('expectedStateVersion' in JSON.parse(FakeWebSocket.instances[0]!.sent[2]!)).toBe(false);

    FakeWebSocket.instances[0]!.serverMessage({ type: 'pong', now: 123 });
    expect(messages).toEqual([{ type: 'pong', now: 123 }]);

    socket.close();
    expect(socket.isConnected()).toBe(false);
  });

  it('잘못된 JSON 프레임은 무시한다', () => {
    const { socket, messages } = makeSocket();
    socket.connect();
    FakeWebSocket.instances[0]!.serverOpen();
    FakeWebSocket.instances[0]!.onmessage?.({ data: '{broken json' });
    FakeWebSocket.instances[0]!.onmessage?.({ data: '{"noType":true}' });
    FakeWebSocket.instances[0]!.serverMessage({ type: 'pong', now: 5 });
    expect(messages).toEqual([{ type: 'pong', now: 5 }]);
    socket.close();
  });

  it('최초 연결 실패는 대기자를 거부하고 자동 재시도를 하지 않는다', async () => {
    vi.useFakeTimers();
    const { socket, statuses } = makeSocket();
    socket.connect();
    const wait = socket.waitForOpen(1000);
    const assertion = expect(wait).rejects.toThrow('서버에 연결할 수 없습니다');
    FakeWebSocket.instances[0]!.serverClose();
    await assertion;
    expect(statuses).toEqual(['connecting', 'closed']);
    expect(socket.isConnected()).toBe(false);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('연결 후 끊기면 지수 백오프로 재접속한다 (1s → 2s)', async () => {
    vi.useFakeTimers();
    const { socket, statuses } = makeSocket();
    socket.connect();
    const first = FakeWebSocket.instances[0]!;
    first.serverOpen();
    expect(statuses).toEqual(['connecting', 'connected']);

    first.serverClose();
    expect(statuses).toEqual(['connecting', 'connected', 'reconnecting']);
    expect(FakeWebSocket.instances).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeWebSocket.instances).toHaveLength(2);

    // 두 번째 연결도 실패하면 다시 2초 후 재시도
    FakeWebSocket.instances[1]!.serverClose();
    await vi.advanceTimersByTimeAsync(1999);
    expect(FakeWebSocket.instances).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.instances).toHaveLength(3);

    // 세 번째 연결 성공 → connected, 백오프 초기화
    FakeWebSocket.instances[2]!.serverOpen();
    expect(statuses[statuses.length - 1]).toBe('connected');
    expect(socket.isConnected()).toBe(true);

    socket.close();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(FakeWebSocket.instances).toHaveLength(3);
  });

  it('close()는 재접속을 멈추고 대기 중인 연결 요청을 거부한다', async () => {
    const { socket } = makeSocket();
    socket.connect();
    const wait = socket.waitForOpen(1000);
    socket.close();
    await expect(wait).rejects.toThrow('연결이 종료되었습니다');
    expect(FakeWebSocket.instances[0]!.readyState).toBe(FakeWebSocket.CLOSED);
  });

  it('연결 전에는 send가 false를 반환한다', () => {
    const { socket } = makeSocket();
    expect(socket.send({ type: 'ping' })).toBe(false);
    socket.connect();
    expect(socket.send({ type: 'ping' })).toBe(false);
    FakeWebSocket.instances[0]!.serverOpen();
    expect(socket.send({ type: 'ping' })).toBe(true);
    socket.close();
  });
});
