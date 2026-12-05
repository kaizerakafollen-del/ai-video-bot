import type { PrismaClient } from '@avp/db';
import { WalletError } from './errors.js';
import { postTopup, type PostingResult, type TopupParams } from './topup.js';

export interface Balance {
  available: bigint;
  reserved: bigint;
}

export interface WalletService {
  /** Idempotent top-up in its own SQL transaction. */
  topup(params: TopupParams): Promise<PostingResult>;
  getBalance(userId: string): Promise<Balance>;
}

export function createWalletService(prisma: PrismaClient): WalletService {
  return {
    topup: (params) => prisma.$transaction((tx) => postTopup(tx, params)),
    async getBalance(userId) {
      const account = await prisma.walletAccount.findUnique({
        where: { userId },
        select: { cachedAvailable: true, cachedReserved: true },
      });
      if (!account) throw new WalletError('ACCOUNT_NOT_FOUND', 'user has no wallet account');
      return { available: account.cachedAvailable, reserved: account.cachedReserved };
    },
  };
}
