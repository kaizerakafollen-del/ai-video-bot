import { createHmac } from 'node:crypto';
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '@avp/contracts';
import { createLogger } from '@avp/observability';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import type { AuthStore, ConsentRecord, RegisteredUser, UserStatus } from './store.js';

const BOT_TOKEN = '123456789:TEST-bot-token-not-real';
const logger = createLogger({ service: 'api-test', level: 'silent' });
const config = { APP_VERSION: 'test', TRUST_PROXY: false };
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function signInitData(user: object, authDate = Math.floor(Date.now() / 1000), token = BOT_TOKEN) {
  const fields: Record<string, string> = {
    auth_date: String(authDate),
    user: JSON.stringify(user),
  };
  const dataCheckString = Object.entries(fields)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secret).update(dataCheckString).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

/** In-memory AuthStore: enough to test routing, status codes and idempotency. */
class FakeAuthStore implements AuthStore {
  readonly users = new Map<number, { userId: string; status: UserStatus }>();
  readonly consents = new Map<string, ConsentRecord[]>();
  registerCalls = 0;

  async registerTelegramUser(user: { id: number }): Promise<RegisteredUser> {
    this.registerCalls++;
    const existing = this.users.get(user.id);
    if (existing) {
      return {
        userId: existing.userId,
        walletAccountId: `w-${existing.userId}`,
        isNew: false,
        status: existing.status,
      };
    }
    const userId = `user-${user.id}`;
    this.users.set(user.id, { userId, status: 'ACTIVE' });
    return { userId, walletAccountId: `w-${userId}`, isNew: true, status: 'ACTIVE' };
  }

  async latestConsent(userId: string) {
    return this.consents.get(userId)?.at(-1) ?? null;
  }

  async recordConsent(userId: string, consent: ConsentRecord) {
    this.consents.set(userId, [...(this.consents.get(userId) ?? []), consent]);
  }
}

async function build(
  store = new FakeAuthStore(),
  // Explicit `{ botToken: undefined }` means "not configured"; an omitted key means the default.
  opts: { botToken?: string | undefined } = {},
) {
  const botToken = 'botToken' in opts ? opts.botToken : BOT_TOKEN;
  app = await buildApp({
    config,
    logger,
    probes: {},
    telegram: {
      botToken,
      webhookSecret: undefined,
      authStore: store,
      webhookEvents: { claim: async () => 'new', finish: async () => {} },
      onUpdate: async () => {},
    },
  });
  return { app, store };
}

const tma = (initData: string) => ({ authorization: `tma ${initData}` });
const validConsent = {
  termsVersion: CURRENT_TERMS_VERSION,
  privacyVersion: CURRENT_PRIVACY_VERSION,
  mediaProcessingConsent: true,
};

describe('POST /api/auth/telegram', () => {
  it('rejects requests without or with a malformed Authorization header', async () => {
    const { app } = await build();
    for (const headers of [{}, { authorization: 'Bearer abc' }, { authorization: 'tma ' }]) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/telegram', headers });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ error: 'unauthorized' });
    }
  });

  it('rejects data signed with another token and expired data, without leaking the reason', async () => {
    const { app, store } = await build();
    const wrongToken = signInitData({ id: 1 }, undefined, '999:OTHER');
    const expired = signInitData({ id: 1 }, Math.floor(Date.now() / 1000) - 3 * 24 * 3600);
    for (const initData of [wrongToken, expired]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/telegram',
        headers: tma(initData),
      });
      expect(res.statusCode).toBe(401);
      expect(res.body).not.toContain('signature');
      expect(res.body).not.toContain('expired');
    }
    expect(store.registerCalls).toBe(0);
  });

  it('registers a new user and asks for consent', async () => {
    const { app } = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram',
      headers: tma(signInitData({ id: 42, first_name: 'Anna' })),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      userId: 'user-42',
      isNew: true,
      consent: {
        required: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
      },
    });
  });

  it('is idempotent: the second login is not new', async () => {
    const { app } = await build();
    const headers = tma(signInitData({ id: 42 }));
    await app.inject({ method: 'POST', url: '/api/auth/telegram', headers });
    const second = await app.inject({ method: 'POST', url: '/api/auth/telegram', headers });
    expect(second.json()).toMatchObject({ userId: 'user-42', isNew: false });
  });

  it('refuses blocked users', async () => {
    const store = new FakeAuthStore();
    store.users.set(42, { userId: 'user-42', status: 'BLOCKED' });
    const { app } = await build(store);
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram',
      headers: tma(signInitData({ id: 42 })),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: 'user_blocked' });
  });

  it('answers 503 when TELEGRAM_BOT_TOKEN is not configured', async () => {
    const { app } = await build(new FakeAuthStore(), { botToken: undefined });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram',
      headers: tma(signInitData({ id: 42 })),
    });
    expect(res.statusCode).toBe(503);
  });
});

describe('POST /api/consent', () => {
  const post = (app: FastifyInstance, payload: unknown, userId = 42) =>
    app.inject({
      method: 'POST',
      url: '/api/consent',
      headers: tma(signInitData({ id: userId })),
      payload: payload as object,
    });

  it('requires authentication', async () => {
    const { app } = await build();
    const res = await app.inject({ method: 'POST', url: '/api/consent', payload: validConsent });
    expect(res.statusCode).toBe(401);
  });

  it('rejects malformed bodies and missing media processing consent', async () => {
    const { app, store } = await build();
    expect((await post(app, { termsVersion: 1 })).statusCode).toBe(400);
    expect((await post(app, { ...validConsent, mediaProcessingConsent: false })).statusCode).toBe(
      422,
    );
    expect(store.consents.size).toBe(0);
  });

  it('rejects outdated document versions and reports the current ones', async () => {
    const { app } = await build();
    const res = await post(app, { ...validConsent, termsVersion: '2020-01-01' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      error: 'consent_version_mismatch',
      termsVersion: CURRENT_TERMS_VERSION,
    });
  });

  it('records consent once and then no longer requires it', async () => {
    const { app, store } = await build();
    const first = await post(app, validConsent);
    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({ recorded: true });

    const second = await post(app, validConsent);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({ recorded: false });
    expect(store.consents.get('user-42')).toHaveLength(1);

    const session = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram',
      headers: tma(signInitData({ id: 42 })),
    });
    expect(session.json().consent.required).toBe(false);
  });
});
