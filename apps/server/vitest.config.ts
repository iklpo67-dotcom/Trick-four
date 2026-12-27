import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const engineSrc = fileURLToPath(new URL('../../packages/game-engine/src/index.ts', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@trickfour/game-engine': engineSrc,
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
