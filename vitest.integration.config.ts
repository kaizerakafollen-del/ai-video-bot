import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Integration tests: need a real Postgres with migrations applied (DATABASE_URL).
// Run: pnpm test:integration. Not part of `pnpm test` / `pnpm check`.
//
// Deliberately NO `resolve.conditions` / `ssr.resolve` overrides (unlike vitest.config.ts): custom
// conditions made Vitest resolve `pg` / `pg-pool` inconsistently ("Class extends value [object
// Module]"). The workspace packages the tests need are aliased to their sources instead.
export default defineConfig({
  resolve: {
    alias: {
      '@avp/db': fileURLToPath(new URL('./packages/db/src/index.ts', import.meta.url)),
      '@avp/wallet': fileURLToPath(new URL('./packages/wallet/src/index.ts', import.meta.url)),
      '@avp/pricing': fileURLToPath(new URL('./packages/pricing/src/index.ts', import.meta.url)),
      '@avp/providers': fileURLToPath(
        new URL('./packages/providers/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    include: ['{apps,packages}/*/{src,test}/**/*.integration.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Files share one database; keep them sequential.
    fileParallelism: false,
  },
});
