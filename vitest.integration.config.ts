import { defineConfig } from 'vitest/config';

// Integration tests: need a real Postgres with migrations applied (DATABASE_URL).
// Run: pnpm test:integration. Not part of `pnpm test` / `pnpm check`.
//
// Deliberately NO `resolve.conditions` / `ssr.resolve` overrides (unlike vitest.config.ts):
// these tests import only relative paths plus external packages. Custom conditions made Vitest
// resolve `pg` / `pg-pool` inconsistently ("Class extends value [object Module]").
export default defineConfig({
  test: {
    include: ['{apps,packages}/*/test/**/*.integration.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Files share one database; keep them sequential.
    fileParallelism: false,
  },
});
