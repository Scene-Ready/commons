import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const migrations = await readD1Migrations('./migrations/outbox');

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          include: ['tests/*.test.ts', 'tests/*.test.tsx'],
          environment: 'node',
        },
      },
      {
        // The fake issuer, the Directory contract and the Geo contract run in apps' tests under workerd too; analytics/worker, feedback and pdf run in Workers.
        plugins: [cloudflareTest({ miniflare: { compatibilityDate: '2026-11-23' } })],
        test: {
          name: 'workerd',
          include: [
            'tests/oidc-testing.test.ts',
            'tests/auth-testing.test.ts',
            'tests/geo-testing.test.ts',
            'tests/analytics-worker.test.ts',
            'tests/feedback.test.ts',
            'tests/pdf.test.ts',
          ],
        },
      },
      {
        // The outbox on real D1, in workerd.
        plugins: [
          cloudflareTest({
            miniflare: {
              compatibilityDate: '2026-11-23',
              d1Databases: ['DB'],
              bindings: { TEST_MIGRATIONS: migrations },
            },
          }),
        ],
        test: {
          name: 'd1',
          include: ['tests/d1/*.test.ts'],
          setupFiles: ['./tests/d1/setup.ts'],
        },
      },
      {
        // The Durable Object outbox on a real object's SQLite, in workerd.
        plugins: [
          cloudflareTest({
            main: './tests/do/worker.ts',
            miniflare: {
              compatibilityDate: '2026-11-23',
              durableObjects: { PUBLISHER: { className: 'Publisher', useSQLite: true } },
            },
          }),
        ],
        test: { name: 'do', include: ['tests/do/*.test.ts'] },
      },
    ],
  },
});
