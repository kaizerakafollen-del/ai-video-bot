/**
 * Integration tests for the Prisma stores of the auth and webhook modules against a real Postgres
 * (see packages/db/test/ledger.integration.test.ts for how to prepare the database).
 */
import { randomInt } from 'node:crypto';
import { createPrismaClient } from '@avp/db';
import { afterAll, describe, expect, it } from 'vitest';
import { createPrismaWebhookEventStore } from '../telegram/prisma-store.js';
import { createPrismaAuthStore } from './prisma-store.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for integration tests');

const prisma = createPrismaClient({ connectionString: databaseUrl, max: 20 });
const auth = createPrismaAuthStore(prisma);
const webhooks = createPrismaWebhookEventStore(prisma);

// Unique Telegram ids per run: the ledger is append-only, so rows of earlier runs stay in the DB.
const newTelegramId = () => 1_000_000_000 + randomInt(1, 900_000_000);

afterAll(async () => {
  await prisma.$disconnect();
});

describe('auth store: registerTelegramUser', () => {
  it('creates user, telegram account and USER wallet account', async () => {
    const id = newTelegramId();
    const result = await auth.registerTelegramUser({
      id,
      firstName: 'Anna',
      username: 'anna',
      languageCode: 'en',
      isPremium: false,
    });

    expect(result).toMatchObject({ isNew: true, status: 'ACTIVE' });
    const account = await prisma.telegramAccount.findUniqueOrThrow({
      where: { telegramId: BigInt(id) },
      include: { user: { include: { walletAccount: true } } },
    });
    expect(account.username).toBe('anna');
    expect(account.user.locale).toBe('en');
    expect(account.user.walletAccount).toMatchObject({
      id: result.walletAccountId,
      kind: 'USER',
      cachedAvailable: 0n,
      cachedReserved: 0n,
    });
  });

  it('is idempotent and refreshes profile changes', async () => {
    const id = newTelegramId();
    const first = await auth.registerTelegramUser({ id, username: 'old', isPremium: false });
    const second = await auth.registerTelegramUser({ id, username: 'new', isPremium: true });

    expect(second).toMatchObject({
      isNew: false,
      userId: first.userId,
      walletAccountId: first.walletAccountId,
    });
    const account = await prisma.telegramAccount.findUniqueOrThrow({
      where: { telegramId: BigInt(id) },
    });
    expect(account).toMatchObject({ username: 'new', isPremium: true });
  });

  it('survives 20 concurrent first logins: one user, one wallet account', async () => {
    const id = newTelegramId();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => auth.registerTelegramUser({ id, isPremium: false })),
    );

    expect(new Set(results.map((r) => r.userId)).size).toBe(1);
    expect(new Set(results.map((r) => r.walletAccountId)).size).toBe(1);
    expect(results.filter((r) => r.isNew)).toHaveLength(1);
    expect(await prisma.telegramAccount.count({ where: { telegramId: BigInt(id) } })).toBe(1);
  });

  it('reports a blocked status', async () => {
    const id = newTelegramId();
    const { userId } = await auth.registerTelegramUser({ id, isPremium: false });
    await prisma.user.update({ where: { id: userId }, data: { status: 'BLOCKED' } });

    expect((await auth.registerTelegramUser({ id, isPremium: false })).status).toBe('BLOCKED');
  });
});

describe('auth store: consent', () => {
  it('returns the latest consent', async () => {
    const { userId } = await auth.registerTelegramUser({ id: newTelegramId(), isPremium: false });
    expect(await auth.latestConsent(userId)).toBeNull();

    await auth.recordConsent(userId, {
      termsVersion: 'v1',
      privacyVersion: 'v1',
      mediaProcessingConsent: true,
    });
    await auth.recordConsent(userId, {
      termsVersion: 'v2',
      privacyVersion: 'v2',
      mediaProcessingConsent: true,
    });

    expect(await auth.latestConsent(userId)).toEqual({
      termsVersion: 'v2',
      privacyVersion: 'v2',
      mediaProcessingConsent: true,
    });
  });
});

describe('webhook event store', () => {
  const event = (eventKey: string) => ({
    provider: 'telegram',
    eventKey,
    payloadHash: 'a'.repeat(64),
    signatureVerified: true,
  });

  it('claims an event once and reports repeats as duplicates', async () => {
    const eventKey = `it-${newTelegramId()}`;
    expect(await webhooks.claim(event(eventKey))).toBe('new');
    expect(await webhooks.claim(event(eventKey))).toBe('duplicate');
  });

  it('survives concurrent claims of the same event: exactly one wins', async () => {
    const eventKey = `it-${newTelegramId()}`;
    const results = await Promise.all(
      Array.from({ length: 20 }, () => webhooks.claim(event(eventKey))),
    );
    expect(results.filter((r) => r === 'new')).toHaveLength(1);
    expect(results.filter((r) => r === 'duplicate')).toHaveLength(19);
  });

  it('records the processing outcome', async () => {
    const eventKey = `it-${newTelegramId()}`;
    await webhooks.claim(event(eventKey));
    await webhooks.finish('telegram', eventKey, { status: 'FAILED', error: 'boom' });

    const row = await prisma.webhookEvent.findUniqueOrThrow({
      where: { provider_eventKey: { provider: 'telegram', eventKey } },
    });
    expect(row).toMatchObject({ status: 'FAILED', error: 'boom' });
    expect(row.processedAt).not.toBeNull();
  });
});
