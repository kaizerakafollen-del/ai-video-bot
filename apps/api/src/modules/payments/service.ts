import { createHash, randomBytes } from 'node:crypto';
import type {
  PaymentOutcome,
  PreCheckoutDecision,
  PreCheckoutQuery,
  SuccessfulPayment,
  TelegramApi,
} from '@avp/bot';
import type { TopupPackageView } from '@avp/contracts';
import type { PaymentStore } from './store.js';

export interface PaymentsLogger {
  error(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface PaymentsServiceDeps {
  store: PaymentStore;
  api: Pick<TelegramApi, 'createInvoiceLink'>;
  logger?: PaymentsLogger;
  /** Injectable clock for tests. */
  now?: () => Date;
}

export type CreateInvoiceResult =
  { ok: true; invoiceUrl: string } | { ok: false; error: 'package_not_found' };

export interface PaymentsService {
  listPackages(): Promise<TopupPackageView[]>;
  createInvoice(userId: string, packageCode: string): Promise<CreateInvoiceResult>;
  preCheckout(query: PreCheckoutQuery): Promise<PreCheckoutDecision>;
  successfulPayment(payment: SuccessfulPayment): Promise<PaymentOutcome>;
}

const PAYABLE = ['CREATED', 'INVOICE_SENT', 'PRE_CHECKOUT_OK'] as const;
const STARS = 'XTR';

const ALREADY_PAID = 'Этот счёт уже оплачен.';
const INVALID_ORDER = 'Счёт недействителен. Создайте новый в приложении.';

export function createPaymentsService(deps: PaymentsServiceDeps): PaymentsService {
  const { store, api, logger } = deps;
  const now = deps.now ?? (() => new Date());

  return {
    async listPackages() {
      const rows = await store.listPackages(now());
      return rows.map((p) => ({
        code: p.code,
        name: p.name,
        xtrAmount: Number(p.xtrAmount),
        credits: Number(p.credits),
        bonusCredits: Number(p.bonusCredits),
      }));
    },

    async createInvoice(userId, packageCode) {
      const pkg = await store.findPackage(packageCode, now());
      if (!pkg) return { ok: false, error: 'package_not_found' };

      const payload = `po_${randomBytes(16).toString('hex')}`;
      const order = await store.createOrder({
        userId,
        packageId: pkg.id,
        xtrAmount: pkg.xtrAmount,
        creditsAmount: pkg.credits,
        payload,
      });
      try {
        const invoiceUrl = await api.createInvoiceLink({
          title: pkg.name.slice(0, 32),
          description: `${pkg.credits} кредитов для создания видео`,
          payload,
          prices: [{ label: pkg.name.slice(0, 32), amount: Number(pkg.xtrAmount) }],
        });
        await store.setOrderStatus(order.id, ['CREATED'], 'INVOICE_SENT');
        return { ok: true, invoiceUrl };
      } catch (err) {
        await store.setOrderStatus(order.id, ['CREATED'], 'FAILED');
        throw err;
      }
    },

    async preCheckout(query) {
      const order = await store.findOrderByPayload(query.payload);
      if (!order || order.telegramId !== query.fromId) return { ok: false, error: INVALID_ORDER };
      if (order.status === 'PAID') return { ok: false, error: ALREADY_PAID };
      if (!(PAYABLE as readonly string[]).includes(order.status)) {
        return { ok: false, error: INVALID_ORDER };
      }
      if (query.currency !== STARS || BigInt(query.totalAmount) !== order.xtrAmount) {
        logger?.warn({ orderId: order.id }, 'pre_checkout amount/currency mismatch');
        return { ok: false, error: INVALID_ORDER };
      }
      await store.setOrderStatus(order.id, ['CREATED', 'INVOICE_SENT'], 'PRE_CHECKOUT_OK');
      return { ok: true };
    },

    async successfulPayment(payment) {
      const payloadHash = createHash('sha256')
        .update(
          JSON.stringify([
            payment.chargeId,
            payment.fromId,
            payment.currency,
            payment.totalAmount,
            payment.payload,
          ]),
        )
        .digest('hex');
      const order = await store.findOrderByPayload(payment.payload);

      const reject = async (reason: string): Promise<PaymentOutcome> => {
        logger?.error(
          { reason, chargeId: payment.chargeId, orderId: order?.id },
          'successful_payment could not be credited: manual review needed',
        );
        await store.recordRejectedPayment({
          chargeId: payment.chargeId,
          orderId: order?.id,
          payloadHash,
          reason,
        });
        return { status: 'rejected' };
      };

      if (!order) return reject('unknown_order');
      if (order.telegramId !== payment.fromId) return reject('wrong_user');
      if (payment.currency !== STARS || BigInt(payment.totalAmount) !== order.xtrAmount) {
        return reject('amount_mismatch');
      }

      // Idempotent by charge id: Telegram or our webhook may deliver the same payment twice.
      const result = await store.creditPayment({
        order,
        chargeId: payment.chargeId,
        providerChargeId: payment.providerChargeId,
        payloadHash,
      });
      return result.created
        ? {
            status: 'credited',
            credits: order.creditsAmount.toString(),
            balance: result.balance.toString(),
          }
        : { status: 'duplicate' };
    },
  };
}
