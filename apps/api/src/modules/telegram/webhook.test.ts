import { createLogger } from '@avp/observability';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import type { ClaimResult, TelegramUpdate, WebhookEventStore } from './index.js';

const SECRET = 'webhook-secret-for-tests';
const HEADER = 'x-telegram-bot-api-secret-token';
const logger = createLogger({ service: 'api-test', level: 'silent' });
const config = { APP_VERSION: 'test', TRUST_PROXY: false };
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

class FakeEvents implements WebhookEventStore {
  readonly seen = new Map<string, { status?: string; error?: string }>();

  async claim({
    provider,
    eventKey,
  }: {
    provider: string;
    eventKey: string;
  }): Promise<ClaimResult> {
    const key = `${provider}:${eventKey}`;
    if (this.seen.has(key)) return 'duplicate';
    this.seen.set(key, {});
    return 'new';
  }

  async finish(
    provider: string,
    eventKey: string,
    outcome: { status: 'PROCESSED' | 'IGNORED' | 'FAILED'; error?: string },
  ) {
    this.seen.set(`${provider}:${eventKey}`, outcome);
  }
}

async function build(
  opts: { secret?: string | undefined; onUpdate?: (u: TelegramUpdate) => Promise<void> } = {},
) {
  const events = new FakeEvents();
  const handled: TelegramUpdate[] = [];
  app = await buildApp({
    config,
    logger,
    probes: {},
    telegram: {
      botToken: undefined,
      webhookSecret: 'secret' in opts ? opts.secret : SECRET,
      authStore: {
        registerTelegramUser: async () => {
          throw new Error('not used');
        },
        latestConsent: async () => null,
        recordConsent: async () => {},
      },
      webhookEvents: events,
      onUpdate:
        opts.onUpdate ??
        (async (update) => {
          handled.push(update);
        }),
    },
  });
  return { app, events, handled };
}

// `null` = send no secret header (an `undefined` argument would fall back to the default secret).
const send = (a: FastifyInstance, payload: unknown, secret: string | null = SECRET) =>
  a.inject({
    method: 'POST',
    url: '/api/telegram/webhook',
    headers: secret === null ? {} : { [HEADER]: secret },
    payload: payload as object,
  });

describe('POST /api/telegram/webhook', () => {
  it('rejects a missing or wrong secret without touching the store or the handler', async () => {
    const { app, events, handled } = await build();
    expect((await send(app, { update_id: 1 }, null)).statusCode).toBe(401);
    expect((await send(app, { update_id: 1 }, 'wrong')).statusCode).toBe(401);
    expect(events.seen.size).toBe(0);
    expect(handled).toHaveLength(0);
  });

  it('answers 503 when the secret is not configured, even for a request with a header', async () => {
    const { app } = await build({ secret: undefined });
    expect((await send(app, { update_id: 1 }, 'anything')).statusCode).toBe(503);
  });

  it('rejects bodies without a valid update_id', async () => {
    const { app, handled } = await build();
    for (const payload of [{}, { update_id: 'x' }, { update_id: -1 }, { update_id: 1.5 }, []]) {
      expect((await send(app, payload)).statusCode).toBe(400);
    }
    expect(handled).toHaveLength(0);
  });

  it('hands a new update to the handler and marks it processed', async () => {
    const { app, events, handled } = await build();
    const res = await send(app, { update_id: 7, message: { text: '/start' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(handled).toHaveLength(1);
    expect(events.seen.get('telegram:7')).toEqual({ status: 'PROCESSED' });
  });

  it('deduplicates repeated updates by update_id', async () => {
    const { app, handled } = await build();
    await send(app, { update_id: 7 });
    const again = await send(app, { update_id: 7 });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ ok: true, duplicate: true });
    expect(handled).toHaveLength(1);
  });

  it('still answers 200 when the handler fails and records FAILED', async () => {
    const { app, events } = await build({
      onUpdate: async () => {
        throw new Error('boom');
      },
    });
    const res = await send(app, { update_id: 9 });
    expect(res.statusCode).toBe(200);
    expect(events.seen.get('telegram:9')).toEqual({ status: 'FAILED', error: 'boom' });
  });
});
