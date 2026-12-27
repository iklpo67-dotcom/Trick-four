/**
 * 모바일 네트워크 클라이언트 통합 테스트
 * - 실제 `@trickfour/server`를 임시 포트로 띄우고
 * - 모바일의 HTTP 세션 발급 · TrickFourSocket · applyServerMessage 리듀서 · 뷰 기반 합법 수로
 *   친선 방 생성 → 봇 3명 충원 → 준비/시작 → 매치 완주 → 정산까지 수행한다.
 * (같은 Node 프로세스에서 WebSocket 전역 구현을 사용한다)
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTrickFourServer, type TrickFourServer } from '@trickfour/server';

import { toWsUrl } from '../src/net/config';
import { PROTOCOL_VERSION, type ClientAction, type ServerMessage } from '../src/net/protocol';
import { fetchHealth, fetchLeaderboard, requestGuestSession } from '../src/net/session';
import { TrickFourSocket, type SocketStatus } from '../src/net/socket';
import {
  applyServerMessage,
  canHostStart,
  createInitialState,
  type AppState,
} from '../src/state/appState';
import { getViewLegalPlays } from '../src/state/legal';
import { newRequestId } from '../src/utils/codes';

import type { PlayerView, Seat } from '@trickfour/game-engine';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error(`timeout waiting for ${label}`);
    await sleep(5);
  }
}

/** PlayerView만 보고 다음 액션을 고르는 모바일 클라이언트 측 자동 응답기 */
function decideFromView(view: PlayerView): ClientAction | null {
  switch (view.phase) {
    case 'GRAND_CALL':
      return view.legal.canCallGrand ? { type: 'decideGrandCall', call: false } : null;
    case 'EXCHANGE': {
      if (!view.legal.mustSubmitExchange) return null;
      const ids = view.hand.slice(0, 3).map((card) => card.id);
      return { type: 'submitExchange', pick: { toNext: ids[0]!, toPartner: ids[1]!, toPrevious: ids[2]! } };
    }
    case 'SMALL_CALL':
      return view.legal.canCallSmall ? { type: 'decideSmallCall', call: false } : null;
    case 'DRAGON_GIFT': {
      if (!view.legal.mustChooseDragonGift) return null;
      const target = ((view.you + 1) % 4) as Seat;
      return { type: 'chooseDragonGift', targetSeat: target };
    }
    case 'PLAY': {
      if (!view.legal.isYourTurn) return null;
      const legal = getViewLegalPlays(view).filter((play) => !play.outOfTurnBomb);
      if (legal.length === 0) return view.legal.canPass ? { type: 'pass' } : null;
      if (view.legal.canPass && view.currentPlay && view.currentPlay.seat % 2 === view.you % 2) {
        return { type: 'pass' };
      }
      const play = legal[0]!;
      return { type: 'playCards', cardIds: play.cardIds, ...(play.canDeclareWish ? { wish: 14 } : {}) };
    }
    default:
      return null;
  }
}

describe('모바일 클라이언트 ↔ 실제 서버 통합 (friends room + 3 AI)', () => {
  let server: TrickFourServer;
  let baseUrl: string;

  beforeAll(async () => {
    server = createTrickFourServer({
      config: {
        host: '127.0.0.1',
        port: 0,
        targetScore: 300,
        botMoveDelayMs: 1,
        roundEndDelayMs: 30,
        callTimeMs: 3000,
        turnTimeLeadMs: 3000,
        turnTimeFollowMs: 3000,
        dragonGiftTimeMs: 3000,
        bombWindowMs: 30,
        matchTickMs: 10,
        heartbeatIntervalMs: 60_000,
        heartbeatTimeoutMs: 120_000,
        rateLimitPerSecond: 2000,
      },
    });
    const address = await server.listen();
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await server.close();
  });

  it('HTTP 상태 확인·게스트 발급 → 방 생성 → 봇 충원 → 시작 → 매치 완주 → 정산', async () => {
    // 1) HTTP: 헬스 체크 · 리더보드 · 게스트 세션
    const health = await fetchHealth(baseUrl);
    expect(health.status).toBe('ok');
    expect(health.protocolVersion).toBe(PROTOCOL_VERSION);
    expect(await fetchLeaderboard(baseUrl)).toEqual([]);

    const session = await requestGuestSession(baseUrl, '모바일테스터');
    expect(session.token.length).toBeGreaterThan(10);
    expect(session.user.nickname).toBe('모바일테스터');
    expect(session.user.isGuest).toBe(true);
    expect(session.protocolVersion).toBe(PROTOCOL_VERSION);

    // 2) WebSocket 클라이언트 + 앱 상태 리듀서 연결
    let state: AppState = createInitialState(baseUrl);
    const received: ServerMessage[] = [];
    const statuses: SocketStatus[] = [];
    let staleSent = false;
    let staleRejected = false;
    let finalized = false;
    let matchEnded = false;
    let lastView: PlayerView | null = null;
    let lastVersion = 0;
    // eslint-disable-next-line prefer-const
    let socket: TrickFourSocket;

    const sendActionFor = (view: PlayerView, version: number): void => {
      if (view.phase === 'ROUND_END' || view.phase === 'MATCH_END') return;
      const action = decideFromView(view);
      if (action) socket.sendAction(action, version);
    };

    const onMessage = (message: ServerMessage): void => {
      received.push(message);
      state = applyServerMessage(state, message);

      if (message.type === 'actionRejected') {
        // 낡은 상태 버전으로 보낸 액션은 STALE_STATE로 거부되어야 한다
        expect(message.code).toBe('STALE_STATE');
        expect(state.rejection?.code).toBe('STALE_STATE');
        expect(state.notice?.kind).toBe('error');
        staleRejected = true;
        if (lastView) sendActionFor(lastView, lastVersion);
        return;
      }
      if (message.type === 'matchFinalized') {
        finalized = true;
        return;
      }
      if (message.type === 'state') {
        lastView = message.view;
        lastVersion = message.stateVersion;
        if (message.view.phase === 'MATCH_END') {
          matchEnded = true;
          return;
        }
        // 첫 그랜드 콜 상태에서 실수로 낡은 버전(version-1)을 보내 거부 처리 검증
        if (!staleSent && message.view.phase === 'GRAND_CALL' && message.view.legal.canCallGrand) {
          staleSent = true;
          socket.sendAction({ type: 'decideGrandCall', call: false }, message.stateVersion - 1);
          return;
        }
        sendActionFor(message.view, message.stateVersion);
      }
    };

    socket = new TrickFourSocket(toWsUrl(baseUrl, session.token), {
      onMessage,
      onStatus: (status) => statuses.push(status),
    });
    socket.connect();
    await socket.waitForOpen();
    await waitFor(() => state.user?.nickname === '모바일테스터' && state.connection === 'connected', 3000, 'welcome');
    expect(statuses).toContain('connecting');
    expect(statuses).toContain('connected');

    // 3) 친선 방 생성 + 6자리 초대 코드
    socket.send({ type: 'createRoom', requestId: newRequestId() });
    await waitFor(() => state.room !== null && state.room.inviteCode !== null && state.route === 'room', 3000, 'roomCreated');
    expect(state.room?.inviteCode).toMatch(/^[A-Z0-9]{6}$/);
    expect(state.room?.mySeat).toBe(0);
    expect(state.room?.mode).toBe('custom');
    await waitFor(() => state.room?.seats.some((seat) => seat !== null) ?? false, 3000, 'roomInfo seats');
    expect(state.room?.seats[0]?.isHost).toBe(true);
    expect(canHostStart(state.room)).toBe(false);

    // 4) AI 봇 3명 충원 (빈 자리)
    socket.send({ type: 'fillBots', requestId: newRequestId() });
    await waitFor(() => state.room?.seats.filter((seat) => seat !== null).length === 4, 3000, 'fillBots');
    expect(state.room?.seats.filter((seat) => seat?.isBot)).toHaveLength(3);
    expect(canHostStart(state.room)).toBe(false); // 아직 준비 전

    // 5) 준비 → 시작
    socket.send({ type: 'setReady', requestId: newRequestId(), ready: true });
    await waitFor(() => canHostStart(state.room), 3000, 'ready');
    socket.send({ type: 'startMatch', requestId: newRequestId() });
    await waitFor(() => state.match?.view?.phase === 'GRAND_CALL', 3000, 'matchStarted + state');
    expect(state.route).toBe('table');
    expect(state.match?.seats).toHaveLength(4);
    expect(state.match?.mode).toBe('custom');
    expect(state.match?.view?.hand).toHaveLength(8);
    expect(state.room?.started).toBe(true);

    // 6) 뷰만 보고 매치 완주 + 정산
    await waitFor(() => matchEnded && finalized, 28_000, 'match end + finalize');

    const finalView = state.match?.view;
    expect(finalView?.phase).toBe('MATCH_END');
    expect(finalView?.status).toBe('MATCH_END');
    expect(finalView?.matchWinner === 0 || finalView?.matchWinner === 1).toBe(true);
    expect(state.finalize).not.toBeNull();
    expect(state.finalize?.matchId).toBe(state.match?.matchId);
    expect(state.finalize?.mode).toBe('custom');
    expect(state.finalize?.ranked).toBe(false);
    expect(state.finalize?.scores).toEqual([finalView!.scores[0], finalView!.scores[1]]);
    expect(state.finalize?.winnerTeam).toBe(finalView!.matchWinner);
    // 친선 방(비랭크)은 MMR·전적에 반영되지 않는다
    expect(state.profile).toEqual({ mmr: 1200, gamesPlayed: 0, wins: 0, peakMmr: 1200 });

    expect(staleSent).toBe(true);
    expect(staleRejected).toBe(true);
    expect(received.filter((message) => message.type === 'state').length).toBeGreaterThan(20);
    expect(received.filter((message) => message.type === 'error')).toHaveLength(0);

    // 7) 방 나가기 → 홈 복귀
    socket.send({ type: 'leaveRoom', requestId: newRequestId() });
    await waitFor(() => state.route === 'home' && state.room === null && state.match === null, 3000, 'roomLeft');
    expect(state.finalize).toBeNull();

    socket.close();
    expect(socket.isConnected()).toBe(false);
    await waitFor(() => statuses[statuses.length - 1] === 'closed', 1000, 'socket closed');
  }, 30_000);
});
