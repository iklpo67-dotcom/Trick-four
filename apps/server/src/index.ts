/**
 * @trickfour/server 공개 진입점
 * 라이브러리로 import하거나, `node dist/index.js`로 직접 실행한다.
 */

import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.js';
import { createTrickFourServer } from './server.js';

export * from './config.js';
export * from './protocol.js';
export * from './server.js';
export * from './auth/types.js';
export * from './auth/local.js';
export * from './auth/supabaseJwt.js';
export * from './auth/session.js';
export * from './persistence/types.js';
export * from './persistence/inMemoryStore.js';
export * from './persistence/jsonFileStore.js';
export * from './persistence/supabaseStore.js';
export * from './persistence/finalize.js';
export * from './rooms/TableRoom.js';
export * from './rooms/RoomManager.js';
export * from './matchmaking/types.js';
export * from './matchmaking/MatchmakingQueue.js';
export * from './clans/types.js';
export * from './clans/store.js';
export * from './clans/service.js';
export * from './clans/http.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const server = createTrickFourServer({ config });
  try {
    // Supabase 실 DB 저장소면 레이팅·닉네임 캐시를 먼저 적재한다 (실패해도 서버는 기동)
    await server.ready();
  } catch (err) {
    console.error('[trickfour] 저장소 초기화 실패 — 빈 캐시로 계속 기동합니다', err);
  }
  const { port, host } = await server.listen();
  console.log(
    `[trickfour] 서버 실행 중: http://${host}:${port}  (store: ${storeLabel(server)}, health: /health, ws: /ws, 게스트: POST /auth/guest, 계정 삭제: DELETE /account)`,
  );
  const shutdown = (): void => {
    server
      .close()
      .catch((err) => console.error('[trickfour] 종료 중 오류', err))
      .finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  main().catch((err) => {
    console.error('[trickfour] 서버 시작 실패', err);
    process.exit(1);
  });
}

function storeLabel(server: ReturnType<typeof createTrickFourServer>): string {
  return server.store.kind ?? 'custom';
}
