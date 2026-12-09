import { defineConfig } from 'vitest/config';

/**
 * Live integration tests against the real Gemini and GitHub APIs, using credentials from
 * server/.env (never from the test files). Tests whose credential is missing are skipped and
 * reported as skipped: they are not counted as passing evidence.
 *   npm run test:live
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/live/**/*.live.test.js'],
    env: { NODE_ENV: 'development' },
    fileParallelism: false,
    testTimeout: 90_000,
  },
});
