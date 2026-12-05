import type { TelegramWebAppUser } from '@avp/telegram';

export type UserStatus = 'ACTIVE' | 'BLOCKED' | 'DELETED';

export interface RegisteredUser {
  userId: string;
  walletAccountId: string;
  /** True only when this call created the user. */
  isNew: boolean;
  status: UserStatus;
}

export interface ConsentRecord {
  termsVersion: string;
  privacyVersion: string;
  mediaProcessingConsent: boolean;
}

/** Persistence port of the auth module. Implemented on Prisma in `prisma-store.ts`. */
export interface AuthStore {
  /** Idempotent find-or-create of User + TelegramAccount + USER wallet account. */
  registerTelegramUser(user: TelegramWebAppUser): Promise<RegisteredUser>;
  latestConsent(userId: string): Promise<ConsentRecord | null>;
  recordConsent(userId: string, consent: ConsentRecord): Promise<void>;
}
