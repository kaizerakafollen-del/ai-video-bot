import {
  createInvoiceRequestSchema,
  type InvoiceResponse,
  type TopupPackageView,
  type WalletResponse,
} from '@avp/contracts';
import type { WalletService } from '@avp/wallet';
import type { FastifyPluginAsync } from 'fastify';
import { createActiveUserGuard } from '../auth/active-user.js';
import type { AuthStore } from '../auth/index.js';
import type { PaymentsService } from './service.js';

export type { PaymentsService } from './service.js';
export { createPaymentsService } from './service.js';
export type { PaymentStore } from './store.js';

export interface PaymentsPluginOptions {
  /** TELEGRAM_BOT_TOKEN. Without it every route answers 503. */
  botToken: string | undefined;
  initDataMaxAgeSeconds?: number | undefined;
  authStore: AuthStore;
  payments: PaymentsService;
  wallet: Pick<WalletService, 'getBalance'>;
}

/** Mini App routes for the wallet: balance, top-up packages, Stars invoice. */
export const paymentsPlugin: FastifyPluginAsync<PaymentsPluginOptions> = async (app, opts) => {
  const activeUser = createActiveUserGuard(opts);

  app.get('/wallet', async (req, reply) => {
    const user = await activeUser(req, reply);
    if (!user) return reply;
    const balance = await opts.wallet.getBalance(user.userId);
    const body: WalletResponse = {
      available: balance.available.toString(),
      reserved: balance.reserved.toString(),
    };
    return body;
  });

  app.get('/packages', async (req, reply) => {
    const user = await activeUser(req, reply);
    if (!user) return reply;
    const body: TopupPackageView[] = await opts.payments.listPackages();
    return body;
  });

  app.post('/payments/invoice', async (req, reply) => {
    const user = await activeUser(req, reply, { requireConsent: true });
    if (!user) return reply;

    const parsed = createInvoiceRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_request', requestId: req.id });
    }
    const result = await opts.payments.createInvoice(user.userId, parsed.data.packageCode);
    if (!result.ok) {
      return reply.code(404).send({ error: result.error, requestId: req.id });
    }
    const body: InvoiceResponse = { invoiceUrl: result.invoiceUrl };
    return body;
  });
};
