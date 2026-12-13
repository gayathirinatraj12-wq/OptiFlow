import { defineConfig } from 'vitest/config';

/** API-level end-to-end flow: order → reserve → plan → approve → dispatch → deliver. */
export default defineConfig({
  test: {
    name: 'e2e',
    environment: 'node',
    include: ['apps/**/*.e2e.test.ts'],
    passWithNoTests: true,
    testTimeout: 90_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
