import { defineConfig } from 'vitest/config';

/**
 * Unit and property tests. These need no external services.
 * Integration (`*.int.test.ts`) and end-to-end (`*.e2e.test.ts`) suites have their own configs.
 */
const slowSuites = ['**/*.int.test.ts', '**/*.e2e.test.ts', '**/node_modules/**', '**/dist/**'];

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: [
            'packages/**/*.test.ts',
            'apps/api/**/*.test.ts',
            'apps/worker/**/*.test.ts',
            'fixtures/**/*.test.ts',
          ],
          exclude: slowSuites,
        },
      },
      {
        esbuild: { jsx: 'automatic' },
        test: {
          name: 'web',
          environment: 'jsdom',
          include: ['apps/web/**/*.test.{ts,tsx}'],
          setupFiles: ['apps/web/src/test/setup.ts'],
          exclude: slowSuites,
        },
      },
    ],
  },
});
