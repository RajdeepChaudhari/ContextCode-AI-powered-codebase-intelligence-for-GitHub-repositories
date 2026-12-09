import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    env: { NODE_ENV: 'test' },
    // Live tests call real external APIs; they run only with `npm run test:live`.
    exclude: [...configDefaults.exclude, 'tests/live/**'],
    // Integration tests share one Postgres database; run files serially.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
