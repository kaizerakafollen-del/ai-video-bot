import { createLogger } from '@avp/observability';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';

const logger = createLogger({ service: 'api-test', level: 'silent' });
const config = { APP_VERSION: 'test', TRUST_PROXY: false };
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('health endpoints', () => {
  it('GET /api/health is always ok and echoes a valid request id', async () => {
    app = await buildApp({ config, logger, probes: {} });
    const res = await app.inject({
      url: '/api/health',
      headers: { 'x-request-id': 'req-12345678' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', service: 'api', version: 'test' });
    expect(res.headers['x-request-id']).toBe('req-12345678');
  });

  it('GET /api/ready returns 200 when all probes pass', async () => {
    app = await buildApp({
      config,
      logger,
      probes: { postgres: async () => {}, redis: async () => {} },
    });
    const res = await app.inject({ url: '/api/ready' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('ready');
  });

  it('GET /api/ready returns 503 when a dependency is down', async () => {
    app = await buildApp({
      config,
      logger,
      probes: {
        postgres: async () => {},
        redis: () => Promise.reject(new Error('ECONNREFUSED')),
      },
    });
    const res = await app.inject({ url: '/api/ready' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      status: 'not_ready',
      checks: { postgres: { status: 'up' }, redis: { status: 'down' } },
    });
    expect(res.body).not.toContain('ECONNREFUSED');
  });

  it('unknown routes return JSON 404 with request id', async () => {
    app = await buildApp({ config, logger, probes: {} });
    const res = await app.inject({ url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'not_found' });
    expect(typeof res.json().requestId).toBe('string');
  });
});
