import { configDefaults, defineConfig } from 'vitest/config';

// Resolve workspace packages to their TypeScript sources so tests need no prior build.
const conditions = ['@avp/source', 'module', 'node', 'import', 'default'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: ['@avp/source'] } },
  test: {
    include: ['{apps,packages}/*/src/**/*.test.ts'],
    // Integration tests need Postgres: they run via `pnpm test:integration`.
    exclude: [...configDefaults.exclude, '**/*.integration.test.ts'],
    environment: 'node',
  },
});
