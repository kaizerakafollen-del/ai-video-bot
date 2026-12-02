import { loadConfig } from '@avp/config';
import { createPrismaClient, pingDatabase } from '@avp/db';
import { createLogger } from '@avp/observability';
import { Redis } from 'ioredis';
import { buildApp } from './app.js';

const config = loadConfig();
const logger = createLogger({ service: 'api', level: config.LOG_LEVEL, pretty: config.LOG_PRETTY });

const prisma = createPrismaClient({ connectionString: config.DATABASE_URL });
const redis = new Redis(config.REDIS_URL, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  connectionName: 'api',
});
redis.on('error', (err) => logger.warn({ err: err.message }, 'redis connection error'));

const app = await buildApp({
  config,
  logger,
  probes: {
    postgres: () => pingDatabase(prisma),
    redis: async () => {
      await redis.ping();
    },
  },
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  const force = setTimeout(() => {
    logger.error('graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, config.SHUTDOWN_TIMEOUT_MS);
  force.unref();
  try {
    await app.close();
    await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    logger.info('shutdown complete');
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'error during shutdown');
    process.exit(1);
  }
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.API_HOST, port: config.API_PORT });
