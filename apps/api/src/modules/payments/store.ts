export type OrderStatus =
  | 'CREATED'
  | 'INVOICE_SENT'
  | 'PRE_CHECKOUT_OK'
  | 'PAID'
  | 'REFUND_PENDING'
  | 'REFUNDED'
  | 'EXPIRED'
  | 'FAILED';

export interface PackageRow {
  id: string;
  code: string;
  name: string;
  xtrAmount: bigint;
  /** Credits including the bonus. */
  credits: bigint;
  bonusCredits: bigint;
}

export interface OrderRow {
  id: string;
  userId: string;
  /** Telegram id of the order's owner (the only person allowed to pay it). */
  telegramId: number | null;
  status: OrderStatus;
  xtrAmount: bigint;
  creditsAmount: bigint;
}

export interface CreditPaymentInput {
  order: OrderRow;
  chargeId: string;
  providerChargeId?: string | undefined;
  /** SHA-256 of the received payment, kept in payment_events for audits. */
  payloadHash: string;
}

/** Persistence port of the payments module. Implemented on Prisma in `prisma-store.ts`. */
export interface PaymentStore {
  listPackages(now: Date): Promise<PackageRow[]>;
  findPackage(code: string, now: Date): Promise<PackageRow | null>;
  createOrder(input: {
    userId: string;
    packageId: string;
    xtrAmount: bigint;
    creditsAmount: bigint;
    payload: string;
  }): Promise<{ id: string }>;
  /** Moves the order to `to` only if it is currently in one of `from` (no-op otherwise). */
  setOrderStatus(orderId: string, from: OrderStatus[], to: OrderStatus): Promise<void>;
  findOrderByPayload(payload: string): Promise<OrderRow | null>;
  /**
   * Atomically: records the payment event, posts the TOPUP and marks the order PAID.
   * A repeated charge id changes nothing and returns `created: false`.
   */
  creditPayment(input: CreditPaymentInput): Promise<{ created: boolean; balance: bigint }>;
  /** Keeps a trace of a payment that could not be credited, for manual handling. */
  recordRejectedPayment(input: {
    chargeId: string;
    orderId?: string | undefined;
    payloadHash: string;
    reason: string;
  }): Promise<void>;
}
