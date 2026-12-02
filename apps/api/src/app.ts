import type { AppConfig } from '@avp/config';
import { resolveRequestId, type Logger } from '@avp/observability';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { healthPlugin, type ReadinessProbe } from './modules/health/index.js';

export interface BuildAppOptions {
  config: Pick<AppConfig, 'APP_VERSION' | 'TRUST_PROXY'>;
  logger: Logger;
  probes: Record<string, ReadinessProbe>;
}

export async function buildApp({
  config,
  logger,
  probes,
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

  // Module plugins (auth, wallet, payments, generations, …) are registered here in Phase 3+.
  await app.register(
    async (api) => {
      await api.register(healthPlugin, { service: 'api', version: config.APP_VERSION, probes });
    },
    { prefix: '/api' },
  );

  return app;
}
