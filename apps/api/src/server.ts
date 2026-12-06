import { createBot, createFetchTelegramApi } from '@avp/bot';
import { loadConfig } from '@avp/config';
import { createPrismaClient, pingDatabase } from '@avp/db';
import { createLogger } from '@avp/observability';
import { createGenerationsService, createLocalStorage } from '@avp/generations';
import { QUEUE_NAMES, createQueue, jobIds } from '@avp/queue';
import { createWalletService } from '@avp/wallet';
import { Redis } from 'ioredis';
import { buildApp } from './app.js';
import { isConsentRequired } from './modules/auth/index.js';
import { createPrismaAuthStore } from './modules/auth/prisma-store.js';
import { createPaymentsService } from './modules/payments/index.js';
import { createPrismaPaymentStore } from './modules/payments/prisma-store.js';
import { createPrismaWebhookEventStore } from './modules/telegram/prisma-store.js';

const config = loadConfig();
const logger = createLogger({ service: 'api', level: config.LOG_LEVEL, pretty: config.LOG_PRETTY });

const prisma = createPrismaClient({ connectionString: config.DATABASE_URL });
const redis = new Redis(config.REDIS_URL, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  connectionName: 'api',
});
redis.on('error', (err) => logger.warn({ err: err.message }, 'redis connection error'));

if (!config.TELEGRAM_BOT_TOKEN) {
  logger.warn('TELEGRAM_BOT_TOKEN is not set: /api/auth/telegram and /api/consent answer 503');
}
if (!config.TELEGRAM_WEBHOOK_SECRET) {
  logger.warn('TELEGRAM_WEBHOOK_SECRET is not set: /api/telegram/webhook answers 503');
}

const authStore = createPrismaAuthStore(prisma);
const wallet = createWalletService(prisma);

const generationQueue = createQueue(QUEUE_NAMES.generation, config.REDIS_URL);
const generations = createGenerationsService({
  prisma,
  storage: createLocalStorage(config.STORAGE_DIR),
  providerKey: config.PROVIDER_MODE,
  logger,
  queue: {
    enqueueSubmit: async (generationId, correlationId) => {
      await generationQueue.add(
        'submit',
        { generationId, correlationId },
        { jobId: jobIds.submit(generationId) },
      );
    },
  },
});

// ADR-0009 / ADR-0010: the bot is a library mounted here; it needs the token to talk to Telegram.
const telegramApi = config.TELEGRAM_BOT_TOKEN
  ? createFetchTelegramApi({ token: config.TELEGRAM_BOT_TOKEN })
  : undefined;
const payments = telegramApi
  ? createPaymentsService({ store: createPrismaPaymentStore(prisma), api: telegramApi, logger })
  : undefined;
const bot = telegramApi
  ? createBot({
      api: telegramApi,
      miniAppUrl: config.PUBLIC_BASE_URL,
      logger,
      ...(payments ? { payments } : {}),
      registerUser: async (user) => {
        const registered = await authStore.registerTelegramUser(user);
        return {
          status: registered.status,
          isNew: registered.isNew,
          consentRequired: await isConsentRequired(authStore, registered.userId),
        };
      },
    })
  : undefined;

const app = await buildApp({
  config,
  logger,
  telegram: {
    botToken: config.TELEGRAM_BOT_TOKEN,
    webhookSecret: config.TELEGRAM_WEBHOOK_SECRET,
    authStore,
    webhookEvents: createPrismaWebhookEventStore(prisma),
    ...(payments ? { payments: { payments, wallet } } : {}),
    generations,
    onUpdate: async (update) => {
      if (bot) {
        await bot.handleUpdate(update);
        return;
      }
      logger.debug({ updateId: update.update_id }, 'telegram update recorded (bot is disabled)');
    },
  },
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
    await Promise.allSettled([prisma.$disconnect(), redis.quit(), generationQueue.close()]);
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
