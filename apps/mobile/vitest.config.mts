import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const engineSrc = fileURLToPath(new URL('../../packages/game-engine/src/index.ts', import.meta.url));
const serverSrc = fileURLToPath(new URL('../server/src/index.ts', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      // 테스트에서는 빌드 산출물(dist) 없이 엔진·서버 소스를 직접 사용한다.
      '@trickfour/game-engine': engineSrc,
      '@trickfour/server': serverSrc,
      // UI 렌더 스모크 테스트(SSR)에서 React Native 컴포넌트를 react-native-web으로 해석한다.
      'react-native': 'react-native-web',
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
