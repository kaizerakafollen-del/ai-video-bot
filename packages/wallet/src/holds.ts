import { WalletError } from './errors.js';
import { ledgerKeys } from './keys.js';
import type { PostingResult, Tx } from './topup.js';

/** Locks the user's wallet account row; every posting for one user runs one after another. */
export async function lockUserAccount(tx: Tx, userId: string) {
  const rows = await tx.$queryRaw<{ id: string; status: string }[]>`
    SELECT id, status::text AS status FROM wallet_accounts
    WHERE user_id = ${userId}::uuid FOR UPDATE`;
  const account = rows[0];
  if (!account) throw new WalletError('ACCOUNT_NOT_FOUND', 'user has no wallet account');
  return account;
}

async function systemAccountId(tx: Tx, code: 'GENERATION_REVENUE') {
  const account = await tx.walletAccount.findUnique({
    where: { systemCode: code },
    select: { id: true },
  });
  if (!account) throw new WalletError('SYSTEM_ACCOUNT_MISSING', `${code} is not seeded`);
  return account.id;
}

export interface HoldParams {
  userId: string;
  generationId: string;
  /** Credits to reserve. Must be positive. */
  amount: bigint;
  expiresAt: Date;
}

/**
 * HOLD (WALLET_SPECIFICATION §4): user AVAILABLE → user RESERVED, plus the `wallet_holds` row.
 * Runs in the caller's SQL transaction so the generation row can change status atomically.
 * Idempotent by `hold:<generationId>`.
 */
export async function postHold(tx: Tx, params: HoldParams): Promise<PostingResult> {
  const { userId, generationId, amount } = params;
  if (amount <= 0n) throw new WalletError('INVALID_AMOUNT', 'hold must be positive');

  const account = await lockUserAccount(tx, userId);
  const idempotencyKey = ledgerKeys.hold(generationId);
  const existing = await tx.walletTransaction.findUnique({
    where: { idempotencyKey },
    select: { id: true, userId: true, type: true },
  });
  if (existing) {
    if (existing.userId !== userId || existing.type !== 'HOLD') {
      throw new WalletError('IDEMPOTENCY_CONFLICT', 'key already used by another posting');
    }
    return { transactionId: existing.id, created: false };
  }
  if (account.status !== 'ACTIVE') {
    throw new WalletError('ACCOUNT_NOT_ACTIVE', `wallet account is ${account.status}`);
  }

  const balance = await tx.walletAccount.findUniqueOrThrow({
    where: { id: account.id },
    select: { cachedAvailable: true },
  });
  if (balance.cachedAvailable < amount) {
    throw new WalletError('INSUFFICIENT_FUNDS', 'not enough available credits');
  }

  const header = await tx.walletTransaction.create({
    data: {
      userId,
      type: 'HOLD',
      idempotencyKey,
      referenceType: 'generation',
      referenceId: generationId,
    },
    select: { id: true },
  });
  await tx.walletEntry.createMany({
    data: [
      {
        transactionId: header.id,
        accountId: account.id,
        bucket: 'AVAILABLE',
        direction: 'DEBIT',
        amount,
      },
      {
        transactionId: header.id,
        accountId: account.id,
        bucket: 'RESERVED',
        direction: 'CREDIT',
        amount,
      },
    ],
  });
  await tx.walletHold.create({
    data: { generationId, userId, amount, expiresAt: params.expiresAt },
  });
  await tx.walletAccount.update({
    where: { id: account.id },
    data: {
      cachedAvailable: { decrement: amount },
      cachedReserved: { increment: amount },
      version: { increment: 1 },
    },
  });
  return { transactionId: header.id, created: true };
}

type SettleKind = 'CAPTURE' | 'RELEASE';

/**
 * CAPTURE: user RESERVED → GENERATION_REVENUE (the credits are spent).
 * RELEASE: user RESERVED → user AVAILABLE (the credits go back).
 * Only an ACTIVE hold can be settled, once; a repeat returns `created: false`.
 * A hold settled the other way (captured, then released or vice versa) is an error.
 */
async function settleHold(tx: Tx, generationId: string, kind: SettleKind): Promise<PostingResult> {
  const hold = await tx.walletHold.findUnique({
    where: { generationId },
    select: { userId: true },
  });
  if (!hold) throw new WalletError('HOLD_NOT_FOUND', 'no hold for this generation');
  const account = await lockUserAccount(tx, hold.userId);

  const idempotencyKey =
    kind === 'CAPTURE' ? ledgerKeys.capture(generationId) : ledgerKeys.release(generationId);
  const existing = await tx.walletTransaction.findUnique({
    where: { idempotencyKey },
    select: { id: true },
  });
  if (existing) return { transactionId: existing.id, created: false };

  // Re-read under the account lock: another settlement may have committed meanwhile.
  const current = await tx.walletHold.findUniqueOrThrow({
    where: { generationId },
    select: { amount: true, status: true },
  });
  if (current.status !== 'ACTIVE') {
    throw new WalletError('HOLD_NOT_ACTIVE', `hold is already ${current.status}`);
  }

  const { amount } = current;
  const header = await tx.walletTransaction.create({
    data: {
      userId: hold.userId,
      type: kind,
      idempotencyKey,
      referenceType: 'generation',
      referenceId: generationId,
    },
    select: { id: true },
  });
  const target =
    kind === 'CAPTURE'
      ? { accountId: await systemAccountId(tx, 'GENERATION_REVENUE') }
      : { accountId: account.id };
  await tx.walletEntry.createMany({
    data: [
      {
        transactionId: header.id,
        accountId: account.id,
        bucket: 'RESERVED',
        direction: 'DEBIT',
        amount,
      },
      {
        transactionId: header.id,
        accountId: target.accountId,
        bucket: 'AVAILABLE',
        direction: 'CREDIT',
        amount,
      },
    ],
  });
  const now = new Date();
  await tx.walletHold.update({
    where: { generationId },
    data:
      kind === 'CAPTURE'
        ? { status: 'CAPTURED', capturedAt: now }
        : { status: 'RELEASED', releasedAt: now },
  });
  await tx.walletAccount.update({
    where: { id: account.id },
    data: {
      cachedReserved: { decrement: amount },
      ...(kind === 'RELEASE' ? { cachedAvailable: { increment: amount } } : {}),
      version: { increment: 1 },
    },
  });
  return { transactionId: header.id, created: true };
}

export const postCapture = (tx: Tx, generationId: string) =>
  settleHold(tx, generationId, 'CAPTURE');
export const postRelease = (tx: Tx, generationId: string) =>
  settleHold(tx, generationId, 'RELEASE');
