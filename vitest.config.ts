import { defineConfig } from 'vitest/config';

// Workspace packages are loaded from TypeScript source, never from a stale dist/.
const source = {
  // NestJS uses legacy decorators.
  oxc: { decorator: { legacy: true } },
  resolve: { conditions: ['@certiflow/source', 'node'] },
  ssr: {
    resolve: { conditions: ['@certiflow/source', 'node'] },
  },
};

// These suites need Docker; `npm test` must not.
const containers = { testTimeout: 60_000, hookTimeout: 180_000 };

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: [
        'packages/{shared,domain,ai}/src/**/*.ts',
        'apps/worker/src/**/*.ts',
        'apps/api/src/**/*.service.ts',
      ],
      exclude: ['**/index.ts', '**/main.ts'],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
    projects: [
      {
        ...source,
        test: {
          name: 'unit',
          include: [
            'packages/{shared,platform,ai}/{src,test}/**/*.test.ts',
            'apps/worker/test/unit/**/*.test.ts',
            'apps/api/src/**/*.test.ts',
          ],
        },
      },
      {
        ...source,
        test: { name: 'web', include: ['apps/web/src/**/*.test.{ts,tsx}'] },
      },
      {
        ...source,
        test: {
          name: 'integration',
          include: [
            'packages/{db,domain,pdf}/test/**/*.test.ts',
            'apps/worker/test/integration/**/*.test.ts',
            'apps/api/test/integration/**/*.test.ts',
          ],
          ...containers,
        },
      },
      {
        ...source,
        test: { name: 'security', include: ['apps/api/test/security/**/*.test.ts'], ...containers },
      },
    ],
  },
});
