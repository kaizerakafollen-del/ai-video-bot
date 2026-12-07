/**
 * Integration tests of the Stars payment flow on a REAL Postgres (migrations applied and seed run:
 * the seeded p250/p500/p2500 packs must exist). See packages/db/test/ledger.integration.test.ts for how to run.
 */
import { randomInt, randomUUID } from 'node:crypto';
import { createPrismaClient } from '@avp/db';
import { createWalletService } from '@avp/wallet';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaAuthStore } from '../auth/prisma-store.js';
import { createPaymentsService } from './service.js';
import { createPrismaPaymentStore } from './prisma-store.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for integration tests');

const prisma = createPrismaClient({ connectionString: databaseUrl, max: 20 });
const wallet = createWalletService(prisma);
const payments = createPaymentsService({
  store: createPrismaPaymentStore(prisma),
  api: { createInvoiceLink: async () => 'https://t.me/$test-invoice' },
});

/** A 100-Star pack for these tests: the sold packs are seeded (see seed.ts), this one is test-only. */
const TEST_PACK = 'test-pack-100';

beforeAll(async () => {
  await prisma.topupPackage.upsert({
    where: { code_version: { code: TEST_PACK, version: 1 } },
    update: { enabled: true },
    create: { code: TEST_PACK, name: 'Test', xtrAmount: 100n, creditsAmount: 100n, version: 1 },
  });
});
afterAll(() => prisma.$disconnect());

async function newUser() {
  const telegramId = randomInt(1, 2 ** 40);
  const registered = await createPrismaAuthStore(prisma).registerTelegramUser({
    id: telegramId,
    isPremium: false,
  });
  return { userId: registered.userId, telegramId };
}

async function newInvoice(userId: string) {
  const res = await payments.createInvoice(userId, TEST_PACK);
  expect(res.ok).toBe(true);
  const order = await prisma.paymentOrder.findFirstOrThrow({
    where: { userId },
    orderBy: { createdAt: 'desc' },
  });
  return order;
}

const paymentOf = (
  order: { invoicePayload: string },
  telegramId: number,
  over: Record<string, unknown> = {},
) => ({
  fromId: telegramId,
  chatId: telegramId,
  currency: 'XTR',
  totalAmount: 100,
  payload: order.invoicePayload,
  chargeId: randomUUID(),
  ...over,
});

describe('Stars payment flow (Postgres)', () => {
  it('invoice → pre-checkout → payment credits the wallet and marks the order PAID', async () => {
    const { userId, telegramId } = await newUser();
    const order = await newInvoice(userId);
    expect(order.status).toBe('INVOICE_SENT');

    const pre = await payments.preCheckout({
      id: 'q',
      fromId: telegramId,
      currency: 'XTR',
      totalAmount: 100,
      payload: order.invoicePayload,
    });
    expect(pre).toEqual({ ok: true });
    expect((await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'PRE_CHECKOUT_OK',
    );

    const payment = paymentOf(order, telegramId);
    const outcome = await payments.successfulPayment(payment);
    expect(outcome).toEqual({ status: 'credited', credits: '100', balance: '100' });
    expect((await wallet.getBalance(userId)).available).toBe(100n);

    const paid = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(paid.status).toBe('PAID');
    expect(paid.telegramPaymentChargeId).toBe(payment.chargeId);
    expect(paid.paidAt).not.toBeNull();
    const event = await prisma.paymentEvent.findUniqueOrThrow({
      where: { source_eventId: { source: 'TELEGRAM', eventId: payment.chargeId } },
    });
    expect(event.status).toBe('PROCESSED');
  });

  it('20 parallel deliveries of one payment credit exactly once', async () => {
    const { userId, telegramId } = await newUser();
    const order = await newInvoice(userId);
    const payment = paymentOf(order, telegramId);
    const outcomes = await Promise.all(
      Array.from({ length: 20 }, () => payments.successfulPayment(payment)),
    );
    expect(outcomes.filter((o) => o.status === 'credited')).toHaveLength(1);
    expect(outcomes.filter((o) => o.status === 'duplicate')).toHaveLength(19);
    expect((await wallet.getBalance(userId)).available).toBe(100n);
  });

  it('a paid order is declined at pre-checkout; a second real payment is still credited', async () => {
    const { userId, telegramId } = await newUser();
    const order = await newInvoice(userId);
    const first = paymentOf(order, telegramId);
    await payments.successfulPayment(first);

    const pre = await payments.preCheckout({
      id: 'q',
      fromId: telegramId,
      currency: 'XTR',
      totalAmount: 100,
      payload: order.invoicePayload,
    });
    expect(pre.ok).toBe(false);

    // Money that Telegram really took is never dropped, even if it targets an already paid order.
    const second = await payments.successfulPayment(paymentOf(order, telegramId));
    expect(second.status).toBe('credited');
    expect((await wallet.getBalance(userId)).available).toBe(200n);
    const unchanged = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(unchanged.telegramPaymentChargeId).toBe(first.chargeId);
  });

  it('rejects a payment from another user or with a wrong amount, and keeps a FAILED trace', async () => {
    const { userId, telegramId } = await newUser();
    const order = await newInvoice(userId);

    const stranger = paymentOf(order, telegramId + 1);
    expect(await payments.successfulPayment(stranger)).toEqual({ status: 'rejected' });
    const wrongAmount = paymentOf(order, telegramId, { totalAmount: 1 });
    expect(await payments.successfulPayment(wrongAmount)).toEqual({ status: 'rejected' });

    expect((await wallet.getBalance(userId)).available).toBe(0n);
    for (const p of [stranger, wrongAmount]) {
      const event = await prisma.paymentEvent.findUniqueOrThrow({
        where: { source_eventId: { source: 'TELEGRAM', eventId: p.chargeId } },
      });
      expect(event.status).toBe('FAILED');
    }
    expect((await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'INVOICE_SENT',
    );
  });

  it('credits a payment whose charge id is as long as the real Telegram ones (~130 chars)', async () => {
    const { userId, telegramId } = await newUser();
    const order = await newInvoice(userId);
    const chargeId = `stxxn${randomUUID().replaceAll('-', '')}-${'A'.repeat(100)}`;
    expect(chargeId.length).toBeGreaterThan(128);
    const outcome = await payments.successfulPayment(paymentOf(order, telegramId, { chargeId }));
    expect(outcome.status).toBe('credited');
    expect((await wallet.getBalance(userId)).available).toBe(100n);
  });

  it('lists the seeded packs with their bonus, newest version per code', async () => {
    const list = await payments.listPackages();
    expect(list.find((p) => p.code === 'p250')).toMatchObject({
      xtrAmount: 250,
      credits: 250,
      bonusCredits: 0,
    });
    expect(list.find((p) => p.code === 'p500')).toMatchObject({ credits: 525, bonusCredits: 25 });
    expect(list.find((p) => p.code === 'p2500')).toMatchObject({
      credits: 2875,
      bonusCredits: 375,
    });
    // The old codes are switched off by the seed.
    expect(list.map((p) => p.code)).not.toContain('starter');
    expect(new Set(list.map((p) => p.code)).size).toBe(list.length);
  });
});
