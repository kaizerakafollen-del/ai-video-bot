import type { AppConfig } from '@avp/config';
import { resolveRequestId, type Logger } from '@avp/observability';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { authPlugin, type AuthStore } from './modules/auth/index.js';
import { generationsPlugin, type GenerationsPluginOptions } from './modules/generations/index.js';
import { paymentsPlugin, type PaymentsPluginOptions } from './modules/payments/index.js';
import { healthPlugin, type ReadinessProbe } from './modules/health/index.js';
import {
  telegramWebhookPlugin,
  type UpdateHandler,
  type WebhookEventStore,
} from './modules/telegram/index.js';

export interface TelegramModuleOptions {
  /** TELEGRAM_BOT_TOKEN: validates Mini App initData. */
  botToken: string | undefined;
  /** TELEGRAM_WEBHOOK_SECRET: validates the webhook secret header. */
  webhookSecret: string | undefined;
  initDataMaxAgeSeconds?: number;
  authStore: AuthStore;
  webhookEvents: WebhookEventStore;
  onUpdate: UpdateHandler;
  /** Wallet routes (balance, packages, invoice). Omitted in tests that do not need them. */
  payments?: Pick<PaymentsPluginOptions, 'payments' | 'wallet'>;
  /** Video generation routes (models, upload, create, status). */
  generations?: GenerationsPluginOptions['generations'];
}

export interface BuildAppOptions {
  config: Pick<AppConfig, 'APP_VERSION' | 'TRUST_PROXY'>;
  logger: Logger;
  probes: Record<string, ReadinessProbe>;
  /** Telegram modules (auth, consent, webhook). Omitted in tests that do not need them. */
  telegram?: TelegramModuleOptions;
}

export async function buildApp({
  config,
  logger,
  probes,
  telegram,
}: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    // pino's Logger is structurally wider than FastifyBaseLogger; Fastify only needs the base API.
    loggerInstance: logger as FastifyBaseLogger,
    trustProxy: config.TRUST_PROXY,
    requestIdHeader: false,
    genReqId: (req) => resolveRequestId(req.headers['x-request-id']),
    bodyLimit: 1024 * 1024,
  });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', req.id);
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const statusCode = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (statusCode >= 500) {
      req.log.error({ err }, 'unhandled error');
      return reply.code(statusCode).send({ error: 'internal_error', requestId: req.id });
    }
    return reply.code(statusCode).send({ error: err.message, requestId: req.id });
  });

  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send({ error: 'not_found', requestId: req.id }),
  );

  // Module plugins (wallet, payments, generations, …) are registered here in Phase 4+.
  await app.register(
    async (api) => {
      await api.register(healthPlugin, { service: 'api', version: config.APP_VERSION, probes });
      if (telegram) {
        await api.register(authPlugin, {
          botToken: telegram.botToken,
          store: telegram.authStore,
          ...(telegram.initDataMaxAgeSeconds === undefined
            ? {}
            : { initDataMaxAgeSeconds: telegram.initDataMaxAgeSeconds }),
        });
        await api.register(telegramWebhookPlugin, {
          secret: telegram.webhookSecret,
          events: telegram.webhookEvents,
          onUpdate: telegram.onUpdate,
        });
        if (telegram.generations) {
          await api.register(generationsPlugin, {
            botToken: telegram.botToken,
            initDataMaxAgeSeconds: telegram.initDataMaxAgeSeconds,
            authStore: telegram.authStore,
            generations: telegram.generations,
          });
        }
        if (telegram.payments) {
          await api.register(paymentsPlugin, {
            botToken: telegram.botToken,
            initDataMaxAgeSeconds: telegram.initDataMaxAgeSeconds,
            authStore: telegram.authStore,
            ...telegram.payments,
          });
        }
      }
    },
    { prefix: '/api' },
  );

  return app;
}
