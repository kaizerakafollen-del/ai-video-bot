import { loadConfig } from '@avp/config';
import { createPrismaClient, pingDatabase } from '@avp/db';
import { createLogger } from '@avp/observability';
import { QUEUE_NAMES, createWorker, type QueueName } from '@avp/queue';
import { Redis } from 'ioredis';
import { createHealthServer } from './health-server.js';
import { notImplementedProcessor } from './processors.js';

const config = loadConfig();
const logger = createLogger({
  service: 'worker',
  level: config.LOG_LEVEL,
  pretty: config.LOG_PRETTY,
});

const prisma = createPrismaClient({ connectionString: config.DATABASE_URL, max: 5 });
const redis = new Redis(config.REDIS_URL, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  connectionName: 'worker-health',
});
redis.on('error', (err) => logger.warn({ err: err.message }, 'redis connection error'));

const workers = (Object.values(QUEUE_NAMES) as QueueName[]).map((name) => {
  const worker = createWorker(name, config.REDIS_URL, notImplementedProcessor(name, logger), {
    concurrency: config.WORKER_CONCURRENCY,
  });
  worker.on('failed', (job, err) =>
    logger.error({ queue: name, jobId: job?.id, err: err.message }, 'job failed'),
  );
  worker.on('error', (err) => logger.error({ queue: name, err: err.message }, 'worker error'));
  return worker;
});

const health = createHealthServer({
  version: config.APP_VERSION,
  probes: {
    postgres: () => pingDatabase(prisma),
    redis: async () => {
      await redis.ping();
    },
    workers: async () => {
      const stopped = workers.filter((w) => !w.isRunning()).map((w) => w.name);
      if (stopped.length) throw new Error(`not running: ${stopped.join(', ')}`);
    },
  },
});
health.listen(config.WORKER_HEALTH_PORT, '0.0.0.0', () =>
  logger.info(
    { port: config.WORKER_HEALTH_PORT, queues: workers.map((w) => w.name) },
    'worker started',
  ),
);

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
  // Let in-flight jobs finish; BullMQ stops fetching new ones immediately.
  await Promise.allSettled(workers.map((w) => w.close()));
  await new Promise<void>((resolve) => health.close(() => resolve()));
  await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
  logger.info('shutdown complete');
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
