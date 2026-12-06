/**
 * Integration tests of HOLD / CAPTURE / RELEASE against a REAL Postgres (migrations applied and
 * seed run: the `mock-i2v-v1` model must exist). See packages/db/test/ledger.integration.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { createPrismaClient } from '@avp/db';
import { afterAll, describe, expect, it } from 'vitest';
import {
  WalletError,
  createWalletService,
  postCapture,
  postHold,
  postRelease,
} from '../src/index.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for integration tests');

const prisma = createPrismaClient({ connectionString: databaseUrl, max: 30 });
const wallet = createWalletService(prisma);
const inOneHour = () => new Date(Date.now() + 3_600_000);

afterAll(() => prisma.$disconnect());

async function newFundedUser(credits: bigint) {
  const user = await prisma.user.create({ data: {} });
  await prisma.walletAccount.create({ data: { kind: 'USER', userId: user.id } });
  if (credits > 0n) await wallet.topup({ userId: user.id, credits, chargeId: randomUUID() });
  return user.id;
}

async function newGeneration(userId: string, price = 100n) {
  const model = await prisma.aiModel.findUniqueOrThrow({ where: { modelId: 'mock-i2v-v1' } });
  const quote = await prisma.generationQuote.create({
    data: {
      userId,
      modelId: model.id,
      pricingVersionId: model.pricingVersionId!,
      settingsJson: {},
      priceCredits: price,
      providerCostEstimateMicros: 0n,
      expiresAt: inOneHour(),
    },
  });
  const generation = await prisma.generationRequest.create({
    data: {
      userId,
      quoteId: quote.id,
      modelId: model.id,
      providerId: model.providerId,
      idempotencyKey: randomUUID(),
      status: 'AWAITING_CONFIRMATION',
    },
  });
  return generation.id;
}

const hold = (userId: string, generationId: string, amount = 100n) =>
  prisma.$transaction((tx) =>
    postHold(tx, { userId, generationId, amount, expiresAt: inOneHour() }),
  );
const capture = (generationId: string) =>
  prisma.$transaction((tx) => postCapture(tx, generationId));
const release = (generationId: string) =>
  prisma.$transaction((tx) => postRelease(tx, generationId));

/** Σ CREDIT − Σ DEBIT of one bucket from the ledger itself (the source of truth). */
async function ledger(userId: string, bucket: 'AVAILABLE' | 'RESERVED'): Promise<bigint> {
  const rows = await prisma.$queryRaw<{ balance: bigint | null }[]>`
    SELECT SUM(CASE e.direction WHEN 'CREDIT' THEN e.amount ELSE -e.amount END)::bigint AS balance
    FROM wallet_entries e JOIN wallet_accounts a ON a.id = e.account_id
    WHERE a.user_id = ${userId}::uuid AND e.bucket = ${bucket}::"WalletBucket"`;
  return rows[0]?.balance ?? 0n;
}

async function expectConsistent(userId: string, available: bigint, reserved: bigint) {
  expect(await wallet.getBalance(userId)).toEqual({ available, reserved });
  expect(await ledger(userId, 'AVAILABLE')).toBe(available);
  expect(await ledger(userId, 'RESERVED')).toBe(reserved);
}

describe('wallet hold', () => {
  it('moves credits from AVAILABLE to RESERVED and records an ACTIVE hold', async () => {
    const userId = await newFundedUser(250n);
    const generationId = await newGeneration(userId);
    expect((await hold(userId, generationId)).created).toBe(true);
    await expectConsistent(userId, 150n, 100n);
    const row = await prisma.walletHold.findUniqueOrThrow({ where: { generationId } });
    expect(row).toMatchObject({ status: 'ACTIVE', amount: 100n, userId });
  });

  it('a repeated hold for the same generation changes nothing', async () => {
    const userId = await newFundedUser(250n);
    const generationId = await newGeneration(userId);
    const first = await hold(userId, generationId);
    const second = await hold(userId, generationId);
    expect(second).toEqual({ transactionId: first.transactionId, created: false });
    await expectConsistent(userId, 150n, 100n);
  });

  it('refuses when funds are insufficient and persists nothing', async () => {
    const userId = await newFundedUser(99n);
    const generationId = await newGeneration(userId);
    await expect(hold(userId, generationId)).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
    await expectConsistent(userId, 99n, 0n);
    expect(await prisma.walletHold.count({ where: { generationId } })).toBe(0);
  });

  it('20 parallel holds with money for 10: exactly 10 succeed, nothing goes negative', async () => {
    const userId = await newFundedUser(1000n);
    const ids = await Promise.all(Array.from({ length: 20 }, () => newGeneration(userId)));
    const results = await Promise.allSettled(ids.map((id) => hold(userId, id)));
    const failures = results.filter((r) => r.status === 'rejected');
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    for (const f of failures) {
      expect((f as PromiseRejectedResult).reason).toBeInstanceOf(WalletError);
      expect((f as PromiseRejectedResult).reason).toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
    }
    await expectConsistent(userId, 0n, 1000n);
  });
});

describe('wallet capture', () => {
  it('spends the reserved credits: they end up in GENERATION_REVENUE', async () => {
    const userId = await newFundedUser(100n);
    const generationId = await newGeneration(userId);
    await hold(userId, generationId);
    const before = await ledgerOfSystem();
    expect((await capture(generationId)).created).toBe(true);
    await expectConsistent(userId, 0n, 0n);
    expect(await ledgerOfSystem()).toBe(before + 100n);
    const row = await prisma.walletHold.findUniqueOrThrow({ where: { generationId } });
    expect(row.status).toBe('CAPTURED');
    expect(row.capturedAt).not.toBeNull();
  });

  it('is idempotent, and a captured hold cannot be released', async () => {
    const userId = await newFundedUser(100n);
    const generationId = await newGeneration(userId);
    await hold(userId, generationId);
    const first = await capture(generationId);
    expect(await capture(generationId)).toEqual({
      transactionId: first.transactionId,
      created: false,
    });
    await expect(release(generationId)).rejects.toMatchObject({ code: 'HOLD_NOT_ACTIVE' });
    await expectConsistent(userId, 0n, 0n);
  });

  it('refuses a generation without a hold', async () => {
    const userId = await newFundedUser(100n);
    const generationId = await newGeneration(userId);
    await expect(capture(generationId)).rejects.toMatchObject({ code: 'HOLD_NOT_FOUND' });
  });
});

describe('wallet release', () => {
  it('returns the reserved credits to AVAILABLE', async () => {
    const userId = await newFundedUser(100n);
    const generationId = await newGeneration(userId);
    await hold(userId, generationId);
    expect((await release(generationId)).created).toBe(true);
    await expectConsistent(userId, 100n, 0n);
    const row = await prisma.walletHold.findUniqueOrThrow({ where: { generationId } });
    expect(row.status).toBe('RELEASED');
  });

  it('is idempotent, and a released hold cannot be captured', async () => {
    const userId = await newFundedUser(100n);
    const generationId = await newGeneration(userId);
    await hold(userId, generationId);
    const first = await release(generationId);
    expect(await release(generationId)).toEqual({
      transactionId: first.transactionId,
      created: false,
    });
    await expect(capture(generationId)).rejects.toMatchObject({ code: 'HOLD_NOT_ACTIVE' });
    await expectConsistent(userId, 100n, 0n);
  });

  it('capture and release racing for one hold: exactly one wins, balances stay consistent', async () => {
    const userId = await newFundedUser(100n);
    const generationId = await newGeneration(userId);
    await hold(userId, generationId);
    const results = await Promise.allSettled([
      ...Array.from({ length: 5 }, () => capture(generationId)),
      ...Array.from({ length: 5 }, () => release(generationId)),
    ]);
    const kinds = new Set(
      (
        await prisma.walletTransaction.findMany({
          where: { userId, type: { in: ['CAPTURE', 'RELEASE'] } },
          select: { type: true },
        })
      ).map((t) => t.type),
    );
    expect(kinds.size).toBe(1);
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
    const won = [...kinds][0];
    await expectConsistent(userId, won === 'RELEASE' ? 100n : 0n, 0n);
  });
});

async function ledgerOfSystem(): Promise<bigint> {
  const rows = await prisma.$queryRaw<{ balance: bigint | null }[]>`
    SELECT SUM(CASE e.direction WHEN 'CREDIT' THEN e.amount ELSE -e.amount END)::bigint AS balance
    FROM wallet_entries e JOIN wallet_accounts a ON a.id = e.account_id
    WHERE a.system_code = 'GENERATION_REVENUE'`;
  return rows[0]?.balance ?? 0n;
}
