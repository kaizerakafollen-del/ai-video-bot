import {
  createInvoiceRequestSchema,
  type InvoiceResponse,
  type TopupPackageView,
  type WalletResponse,
} from '@avp/contracts';
import type { WalletService } from '@avp/wallet';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { authenticateTma, isConsentRequired, type AuthStore } from '../auth/index.js';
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
  /** Verified, active user; otherwise the reply has been sent and undefined is returned. */
  async function activeUser(req: FastifyRequest, reply: FastifyReply) {
    if (!opts.botToken) {
      void reply.code(503).send({ error: 'not_configured', requestId: req.id });
      return undefined;
    }
    const telegramUser = authenticateTma(req, reply, opts);
    if (!telegramUser) return undefined;
    const user = await opts.authStore.registerTelegramUser(telegramUser);
    if (user.status !== 'ACTIVE') {
      void reply.code(403).send({ error: 'user_blocked', requestId: req.id });
      return undefined;
    }
    return user;
  }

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
    const user = await activeUser(req, reply);
    if (!user) return reply;

    const parsed = createInvoiceRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_request', requestId: req.id });
    }
    // Paying requires accepted Terms: the money buys a service the user has agreed to.
    if (await isConsentRequired(opts.authStore, user.userId)) {
      return reply.code(403).send({ error: 'consent_required', requestId: req.id });
    }
    const result = await opts.payments.createInvoice(user.userId, parsed.data.packageCode);
    if (!result.ok) {
      return reply.code(404).send({ error: result.error, requestId: req.id });
    }
    const body: InvoiceResponse = { invoiceUrl: result.invoiceUrl };
    return body;
  });
};
