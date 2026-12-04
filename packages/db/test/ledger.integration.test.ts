/**
 * Integration tests for the ledger constraints from migration `ledger_constraints`
 * (ADR-0003, ADR-0007). They run against a REAL Postgres with all migrations applied.
 *
 *   createdb avp_test   # use a dedicated database: the ledger is append-only, rows cannot be cleaned
 *   DATABASE_URL=postgresql://avp:<password>@localhost:5432/avp_test?schema=public \
 *     pnpm db:migrate:deploy && pnpm test:integration
 *
 * Assertions on failures check that the call is rejected AND that nothing was persisted,
 * not the exact driver message (it differs between Prisma/driver versions).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../src/index.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for integration tests');

const prisma = createPrismaClient({ connectionString: databaseUrl, max: 20 });

type Direction = 'DEBIT' | 'CREDIT';
interface Leg {
  accountId: string;
  direction: Direction;
  amount: bigint;
}

async function createUserWithAccount() {
  const user = await prisma.user.create({ data: {} });
  const account = await prisma.walletAccount.create({ data: { kind: 'USER', userId: user.id } });
  return { userId: user.id, accountId: account.id };
}

async function systemAccountId(
  code: 'STARS_FUNDING' | 'GENERATION_REVENUE' | 'PROMO' | 'ADJUSTMENT',
) {
  const account = await prisma.walletAccount.findUniqueOrThrow({ where: { systemCode: code } });
  return account.id;
}

/**
 * One DB transaction = one ledger transaction. The balance trigger is DEFERRED, so a violation
 * surfaces at COMMIT, i.e. when `$transaction` resolves, not at the INSERT.
 */
async function post(legs: Leg[], idempotencyKey: string = randomUUID()): Promise<string> {
  return prisma.$transaction(
    async (tx) => {
      const header = await tx.walletTransaction.create({
        data: { type: 'ADJUSTMENT', idempotencyKey },
      });
      if (legs.length > 0) {
        await tx.walletEntry.createMany({
          data: legs.map((leg) => ({
            transactionId: header.id,
            accountId: leg.accountId,
            bucket: 'AVAILABLE' as const,
            direction: leg.direction,
            amount: leg.amount,
          })),
        });
      }
      return header.id;
    },
    { maxWait: 20_000, timeout: 30_000 },
  );
}

const persisted = (idempotencyKey: string) =>
  prisma.walletTransaction.count({ where: { idempotencyKey } });

afterAll(async () => {
  await prisma.$disconnect();
});

describe('system accounts', () => {
  it('has the four system accounts created by the migration', async () => {
    const accounts = await prisma.walletAccount.findMany({
      where: { kind: 'SYSTEM' },
      select: { systemCode: true },
    });
    expect(accounts.map((a) => a.systemCode).sort()).toEqual(
      ['ADJUSTMENT', 'GENERATION_REVENUE', 'PROMO', 'STARS_FUNDING'].sort(),
    );
  });
});

describe('double-entry balance (checked at COMMIT)', () => {
  it('accepts a balanced two-entry transaction', async () => {
    const user = await createUserWithAccount();
    const funding = await systemAccountId('STARS_FUNDING');

    const txId = await post([
      { accountId: funding, direction: 'DEBIT', amount: 100n },
      { accountId: user.accountId, direction: 'CREDIT', amount: 100n },
    ]);

    expect(await prisma.walletEntry.count({ where: { transactionId: txId } })).toBe(2);
  });

  it('accepts a balanced transaction with several entries', async () => {
    const a = await createUserWithAccount();
    const b = await createUserWithAccount();
    const funding = await systemAccountId('STARS_FUNDING');

    const txId = await post([
      { accountId: funding, direction: 'DEBIT', amount: 70n },
      { accountId: funding, direction: 'DEBIT', amount: 30n },
      { accountId: a.accountId, direction: 'CREDIT', amount: 60n },
      { accountId: b.accountId, direction: 'CREDIT', amount: 40n },
    ]);

    expect(await prisma.walletEntry.count({ where: { transactionId: txId } })).toBe(4);
  });

  it('rejects a transaction with a single entry', async () => {
    const user = await createUserWithAccount();
    const key = randomUUID();

    await expect(
      post([{ accountId: user.accountId, direction: 'CREDIT', amount: 10n }], key),
    ).rejects.toThrow();
    expect(await persisted(key)).toBe(0);
  });

  it('rejects a transaction without entries', async () => {
    const key = randomUUID();

    await expect(post([], key)).rejects.toThrow();
    expect(await persisted(key)).toBe(0);
  });

  it('rejects an unbalanced transaction (debit 100, credit 99)', async () => {
    const user = await createUserWithAccount();
    const funding = await systemAccountId('STARS_FUNDING');
    const key = randomUUID();

    await expect(
      post(
        [
          { accountId: funding, direction: 'DEBIT', amount: 100n },
          { accountId: user.accountId, direction: 'CREDIT', amount: 99n },
        ],
        key,
      ),
    ).rejects.toThrow();
    expect(await persisted(key)).toBe(0);
  });

  it('rejects zero and negative amounts (CHECK amount > 0)', async () => {
    const user = await createUserWithAccount();
    const funding = await systemAccountId('STARS_FUNDING');

    for (const amount of [0n, -5n]) {
      const key = randomUUID();
      await expect(
        post(
          [
            { accountId: funding, direction: 'DEBIT', amount },
            { accountId: user.accountId, direction: 'CREDIT', amount },
          ],
          key,
        ),
      ).rejects.toThrow();
      expect(await persisted(key)).toBe(0);
    }
  });

  it('rejects a reused idempotency key (no double posting, e.g. repeated Stars payment)', async () => {
    const user = await createUserWithAccount();
    const funding = await systemAccountId('STARS_FUNDING');
    const key = randomUUID();
    const legs: Leg[] = [
      { accountId: funding, direction: 'DEBIT', amount: 5n },
      { accountId: user.accountId, direction: 'CREDIT', amount: 5n },
    ];

    await post(legs, key);
    await expect(post(legs, key)).rejects.toThrow();

    expect(await persisted(key)).toBe(1);
  });
});

describe('append-only tables', () => {
  // Row-level triggers do not fire when no row matches, so each case first makes sure rows exist.
  async function seedLedgerRow() {
    const user = await createUserWithAccount();
    const funding = await systemAccountId('STARS_FUNDING');
    return post([
      { accountId: funding, direction: 'DEBIT', amount: 1n },
      { accountId: user.accountId, direction: 'CREDIT', amount: 1n },
    ]);
  }

  it('forbids UPDATE, DELETE and TRUNCATE on wallet_entries', async () => {
    const txId = await seedLedgerRow();
    const before = await prisma.walletEntry.aggregate({
      where: { transactionId: txId },
      _count: true,
      _sum: { amount: true },
    });

    await expect(
      prisma.$executeRawUnsafe('UPDATE "wallet_entries" SET amount = amount + 1'),
    ).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe('DELETE FROM "wallet_entries"')).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe('TRUNCATE "wallet_entries" CASCADE')).rejects.toThrow();

    const after = await prisma.walletEntry.aggregate({
      where: { transactionId: txId },
      _count: true,
      _sum: { amount: true },
    });
    expect(after).toEqual(before);
  });

  it('forbids UPDATE, DELETE and TRUNCATE on wallet_transactions', async () => {
    const txId = await seedLedgerRow();

    await expect(
      prisma.$executeRawUnsafe(`UPDATE "wallet_transactions" SET description = 'tampered'`),
    ).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe('DELETE FROM "wallet_transactions"')).rejects.toThrow();
    await expect(
      prisma.$executeRawUnsafe('TRUNCATE "wallet_transactions" CASCADE'),
    ).rejects.toThrow();

    const row = await prisma.walletTransaction.findUniqueOrThrow({ where: { id: txId } });
    expect(row.description).toBeNull();
  });

  it('forbids UPDATE, DELETE and TRUNCATE on admin_audit_logs', async () => {
    const admin = await prisma.user.create({ data: { role: 'ADMIN' } });
    const log = await prisma.adminAuditLog.create({
      data: { adminId: admin.id, action: 'test', targetType: 'test' },
    });

    await expect(
      prisma.$executeRawUnsafe(`UPDATE "admin_audit_logs" SET action = 'tampered'`),
    ).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe('DELETE FROM "admin_audit_logs"')).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe('TRUNCATE "admin_audit_logs" CASCADE')).rejects.toThrow();

    const row = await prisma.adminAuditLog.findUniqueOrThrow({ where: { id: log.id } });
    expect(row.action).toBe('test');
  });
});

describe('wallet account invariants', () => {
  it('rejects a USER account without user_id', async () => {
    await expect(prisma.walletAccount.create({ data: { kind: 'USER' } })).rejects.toThrow();
  });

  it('rejects a second account for the same system code', async () => {
    await expect(
      prisma.walletAccount.create({ data: { kind: 'SYSTEM', systemCode: 'PROMO' } }),
    ).rejects.toThrow();
  });

  it('rejects a negative cached balance on a USER account', async () => {
    const user = await createUserWithAccount();

    await expect(
      prisma.walletAccount.update({
        where: { id: user.accountId },
        data: { cachedAvailable: -1n },
      }),
    ).rejects.toThrow();

    const account = await prisma.walletAccount.findUniqueOrThrow({ where: { id: user.accountId } });
    expect(account.cachedAvailable).toBe(0n);
  });
});

/**
 * Correctness under concurrency for ADR-0008: many transactions through the same system account
 * must not deadlock, and the ledger must stay balanced. This is NOT a benchmark; throughput
 * numbers live in infra/bench/ledger-hot-row.
 */
describe('concurrent postings through one system account', () => {
  it('100 parallel transactions: no failures, totals match', async () => {
    const revenue = await systemAccountId('GENERATION_REVENUE');
    const users = await Promise.all(Array.from({ length: 10 }, () => createUserWithAccount()));
    const prefix = `concurrency-${randomUUID()}`;
    const total = 100;

    const results = await Promise.allSettled(
      Array.from({ length: total }, (_, i) =>
        post(
          [
            { accountId: users[i % users.length]!.accountId, direction: 'DEBIT', amount: 10n },
            { accountId: revenue, direction: 'CREDIT', amount: 10n },
          ],
          `${prefix}-${i}`,
        ),
      ),
    );

    const failures = results.filter((r) => r.status === 'rejected');
    expect(failures.map((f) => String((f as PromiseRejectedResult).reason))).toEqual([]);

    const credited = await prisma.walletEntry.aggregate({
      where: {
        accountId: revenue,
        direction: 'CREDIT',
        transaction: { idempotencyKey: { startsWith: prefix } },
      },
      _sum: { amount: true },
    });
    const debited = await prisma.walletEntry.aggregate({
      where: {
        direction: 'DEBIT',
        transaction: { idempotencyKey: { startsWith: prefix } },
      },
      _sum: { amount: true },
    });
    expect(credited._sum.amount).toBe(BigInt(total) * 10n);
    expect(debited._sum.amount).toBe(credited._sum.amount);
  });
});
