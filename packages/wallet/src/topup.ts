import type { Prisma } from '@avp/db';
import { WalletError } from './errors.js';
import { ledgerKeys } from './keys.js';

/** A Prisma client bound to one SQL transaction. */
export type Tx = Prisma.TransactionClient;

export interface TopupParams {
  userId: string;
  /** Credits to add (1 credit = 1 ledger unit). Must be positive. */
  credits: bigint;
  /** Telegram `telegram_payment_charge_id`: the idempotency key of the whole top-up. */
  chargeId: string;
  paymentOrderId?: string;
  description?: string;
}

export interface PostingResult {
  transactionId: string;
  /** False when the same charge had already been posted (a repeat changes nothing). */
  created: boolean;
}

/**
 * TOPUP posting (WALLET_SPECIFICATION §3): DEBIT STARS_FUNDING / CREDIT user, AVAILABLE bucket.
 * Runs inside the caller's SQL transaction so a payment order and its credits commit together.
 *
 * The user's account row is locked first: concurrent postings for one user (and therefore for one
 * charge id) run one after another, so the idempotency lookup below cannot race an insert.
 * `cached_available` is updated for the user only; system accounts have no cache (ADR-0008).
 */
export async function postTopup(tx: Tx, params: TopupParams): Promise<PostingResult> {
  const { userId, credits, chargeId } = params;
  if (credits <= 0n) throw new WalletError('INVALID_AMOUNT', 'top-up must be positive');

  const locked = await tx.$queryRaw<{ id: string; status: string }[]>`
    SELECT id, status::text AS status FROM wallet_accounts
    WHERE user_id = ${userId}::uuid FOR UPDATE`;
  const account = locked[0];
  if (!account) throw new WalletError('ACCOUNT_NOT_FOUND', 'user has no wallet account');

  const idempotencyKey = ledgerKeys.topup(chargeId);
  const existing = await tx.walletTransaction.findUnique({
    where: { idempotencyKey },
    select: { id: true, userId: true, type: true },
  });
  if (existing) {
    if (existing.userId !== userId || existing.type !== 'TOPUP') {
      throw new WalletError('IDEMPOTENCY_CONFLICT', 'charge id already used by another posting');
    }
    return { transactionId: existing.id, created: false };
  }

  if (account.status !== 'ACTIVE') {
    throw new WalletError('ACCOUNT_NOT_ACTIVE', `wallet account is ${account.status}`);
  }
  const funding = await tx.walletAccount.findUnique({
    where: { systemCode: 'STARS_FUNDING' },
    select: { id: true },
  });
  if (!funding) throw new WalletError('SYSTEM_ACCOUNT_MISSING', 'STARS_FUNDING is not seeded');

  const header = await tx.walletTransaction.create({
    data: {
      userId,
      type: 'TOPUP',
      idempotencyKey,
      ...(params.paymentOrderId
        ? { referenceType: 'payment_order', referenceId: params.paymentOrderId }
        : {}),
      ...(params.description ? { description: params.description } : {}),
    },
    select: { id: true },
  });
  await tx.walletEntry.createMany({
    data: [
      {
        transactionId: header.id,
        accountId: funding.id,
        bucket: 'AVAILABLE',
        direction: 'DEBIT',
        amount: credits,
      },
      {
        transactionId: header.id,
        accountId: account.id,
        bucket: 'AVAILABLE',
        direction: 'CREDIT',
        amount: credits,
      },
    ],
  });
  await tx.walletAccount.update({
    where: { id: account.id },
    data: { cachedAvailable: { increment: credits }, version: { increment: 1 } },
  });
  return { transactionId: header.id, created: true };
}
