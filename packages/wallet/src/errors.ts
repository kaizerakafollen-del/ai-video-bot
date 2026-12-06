export type WalletErrorCode =
  | 'INVALID_AMOUNT'
  | 'ACCOUNT_NOT_FOUND'
  | 'ACCOUNT_NOT_ACTIVE'
  | 'SYSTEM_ACCOUNT_MISSING'
  | 'IDEMPOTENCY_CONFLICT';

export class WalletError extends Error {
  constructor(
    readonly code: WalletErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'WalletError';
  }
}
