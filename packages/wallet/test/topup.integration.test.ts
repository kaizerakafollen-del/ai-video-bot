/**
 * Integration tests of the Stars top-up posting against a REAL Postgres (see
 * packages/db/test/ledger.integration.test.ts for how to run them). Use a dedicated database.
 */
import { randomUUID } from 'node:crypto';
import { createPrismaClient } from '@avp/db';
import { afterAll, describe, expect, it } from 'vitest';
import { WalletError, createWalletService } from '../src/index.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for integration tests');

const prisma = createPrismaClient({ connectionString: databaseUrl, max: 30 });
const wallet = createWalletService(prisma);

async function newUser(status: 'ACTIVE' | 'FROZEN' = 'ACTIVE') {
  const user = await prisma.user.create({ data: {} });
  await prisma.walletAccount.create({ data: { kind: 'USER', userId: user.id, status } });
  return user.id;
}

/** Σ CREDIT − Σ DEBIT of the AVAILABLE bucket from the ledger itself (the source of truth). */
async function ledgerBalance(userId: string): Promise<bigint> {
  const rows = await prisma.$queryRaw<{ balance: bigint | null }[]>`
    SELECT SUM(CASE e.direction WHEN 'CREDIT' THEN e.amount ELSE -e.amount END)::bigint AS balance
    FROM wallet_entries e JOIN wallet_accounts a ON a.id = e.account_id
    WHERE a.user_id = ${userId}::uuid AND e.bucket = 'AVAILABLE'`;
  return rows[0]?.balance ?? 0n;
}

const txCount = (userId: string) => prisma.walletTransaction.count({ where: { userId } });

afterAll(() => prisma.$disconnect());

describe('wallet top-up', () => {
  it('credits the user; the cache matches the ledger', async () => {
    const userId = await newUser();
    const result = await wallet.topup({ userId, credits: 150n, chargeId: randomUUID() });
    expect(result.created).toBe(true);
    expect(await wallet.getBalance(userId)).toEqual({ available: 150n, reserved: 0n });
    expect(await ledgerBalance(userId)).toBe(150n);
  });

  it('a repeated charge id changes nothing', async () => {
    const userId = await newUser();
    const chargeId = randomUUID();
    const first = await wallet.topup({ userId, credits: 100n, chargeId });
    const second = await wallet.topup({ userId, credits: 100n, chargeId });
    expect(second).toEqual({ transactionId: first.transactionId, created: false });
    expect((await wallet.getBalance(userId)).available).toBe(100n);
    expect(await txCount(userId)).toBe(1);
  });

  it('20 parallel deliveries of one payment credit exactly once', async () => {
    const userId = await newUser();
    const chargeId = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => wallet.topup({ userId, credits: 70n, chargeId })),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.transactionId)).size).toBe(1);
    expect((await wallet.getBalance(userId)).available).toBe(70n);
    expect(await ledgerBalance(userId)).toBe(70n);
  });

  it('20 parallel different payments all land and sum up', async () => {
    const userId = await newUser();
    await Promise.all(
      Array.from({ length: 20 }, () =>
        wallet.topup({ userId, credits: 5n, chargeId: randomUUID() }),
      ),
    );
    expect((await wallet.getBalance(userId)).available).toBe(100n);
    expect(await ledgerBalance(userId)).toBe(100n);
  });

  it('refuses a non-positive amount', async () => {
    const userId = await newUser();
    for (const credits of [0n, -5n]) {
      await expect(wallet.topup({ userId, credits, chargeId: randomUUID() })).rejects.toMatchObject(
        {
          code: 'INVALID_AMOUNT',
        },
      );
    }
    expect(await txCount(userId)).toBe(0);
  });

  it('refuses a frozen account and persists nothing', async () => {
    const userId = await newUser('FROZEN');
    const err = await wallet
      .topup({ userId, credits: 10n, chargeId: randomUUID() })
      .catch((e) => e);
    expect(err).toBeInstanceOf(WalletError);
    expect(err).toMatchObject({ code: 'ACCOUNT_NOT_ACTIVE' });
    expect(await txCount(userId)).toBe(0);
    expect((await wallet.getBalance(userId)).available).toBe(0n);
  });

  it('refuses a user without a wallet account', async () => {
    const user = await prisma.user.create({ data: {} });
    await expect(
      wallet.topup({ userId: user.id, credits: 1n, chargeId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
  });

  it('one charge id cannot be reused for another user', async () => {
    const [a, b] = [await newUser(), await newUser()];
    const chargeId = randomUUID();
    await wallet.topup({ userId: a, credits: 10n, chargeId });
    await expect(wallet.topup({ userId: b, credits: 10n, chargeId })).rejects.toMatchObject({
      code: 'IDEMPOTENCY_CONFLICT',
    });
    expect((await wallet.getBalance(b)).available).toBe(0n);
  });

  it('system accounts keep no cache (ADR-0008)', async () => {
    const userId = await newUser();
    await wallet.topup({ userId, credits: 10n, chargeId: randomUUID() });
    const funding = await prisma.walletAccount.findUniqueOrThrow({
      where: { systemCode: 'STARS_FUNDING' },
    });
    expect(funding.cachedAvailable).toBe(0n);
  });
});
