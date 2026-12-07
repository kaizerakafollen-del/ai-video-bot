import { z } from 'zod';

export const createInvoiceRequestSchema = z.object({
  packageCode: z.string().min(1).max(64),
});
export type CreateInvoiceRequest = z.infer<typeof createInvoiceRequestSchema>;

export interface TopupPackageView {
  code: string;
  name: string;
  /** Price in Telegram Stars. */
  xtrAmount: number;
  /** Credits received, bonus included. */
  credits: number;
  /** The part of `credits` that is the volume bonus (0 when there is none). */
  bonusCredits: number;
}

export interface InvoiceResponse {
  invoiceUrl: string;
}

/** Balances are strings: ledger amounts are BIGINT and must not lose precision in JSON. */
export interface WalletResponse {
  available: string;
  reserved: string;
}
