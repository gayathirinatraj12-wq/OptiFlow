import { defineConfig } from 'vitest/config';

/**
 * Integration tests run against MongoDB (replica set) and Redis from
 * `docker compose -f infra/docker-compose.yml up -d mongo redis`.
 * Each test file uses its own database name, so files may run in parallel.
 */
export default defineConfig({
  test: {
    name: 'integration',
    environment: 'node',
    include: ['apps/**/*.int.test.ts', 'packages/**/*.int.test.ts'],
    passWithNoTests: true,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
