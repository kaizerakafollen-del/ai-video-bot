import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';

// Local dev: reuse the monorepo root .env. In containers env vars come from Compose.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (!process.env.DATABASE_URL && existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // `prisma generate` must work without a database (Docker build), so no hard env() here.
    url: process.env.DATABASE_URL ?? '',
    // Only needed for `prisma migrate diff --from-migrations` (CI drift check).
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
