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
export * from './persistence/finalize.js';
export * from './rooms/TableRoom.js';
export * from './rooms/RoomManager.js';
export * from './matchmaking/types.js';
export * from './matchmaking/MatchmakingQueue.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const server = createTrickFourServer({ config });
  const { port, host } = await server.listen();
  console.log(`[trickfour] 서버 실행 중: http://${host}:${port}  (health: /health, ws: /ws, 게스트: POST /auth/guest)`);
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
