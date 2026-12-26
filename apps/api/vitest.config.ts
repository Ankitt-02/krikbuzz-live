import { configDefaults, defineConfig } from 'vitest/config';

const runLive = process.env.RUN_LIVE_TESTS === '1';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    testTimeout: 30000,
    hookTimeout: 30000,
    exclude: runLive ? configDefaults.exclude : [...configDefaults.exclude, '**/*.live.test.ts'],
    sequence: {
      concurrent: false,
    },
  },
});
