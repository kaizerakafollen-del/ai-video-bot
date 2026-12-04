import { defineConfig } from 'vitest/config';

// Integration tests: need a real Postgres with migrations applied (DATABASE_URL).
// Run: pnpm test:integration. Not part of `pnpm test` / `pnpm check`.
const conditions = ['@avp/source', 'module', 'node', 'import', 'default'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: ['@avp/source'] } },
  test: {
    include: ['{apps,packages}/*/test/**/*.integration.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Files share one database; keep them sequential.
    fileParallelism: false,
  },
});
