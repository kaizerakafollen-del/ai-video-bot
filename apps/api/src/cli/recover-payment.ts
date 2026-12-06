/**
 * Manual recovery of ONE Telegram Stars payment that was taken but not credited (ADR-0011 §5).
 * Uses exactly the same code path as the webhook, so it is idempotent: running it twice, or for a
 * payment that was credited meanwhile, never credits twice.
 *
 *   DATABASE_URL=… pnpm --filter @avp/api run payments:recover -- --order <payment_orders.id> --charge-id <telegram_payment_charge_id>
 *
 * The charge id is the one shown to the user ("ID платежа"). Check it against the Telegram
 * payment before running. The amount, currency and payer are taken from the order itself.
 */
import { createPrismaClient } from '@avp/db';
import { createPrismaPaymentStore } from '../modules/payments/prisma-store.js';
import { createPaymentsService } from '../modules/payments/service.js';

const out = (line: string) => process.stdout.write(`${line}\n`);
function fail(message: string): never {
  process.stderr.write(`Ошибка: ${message}\n`);
  process.exit(1);
}

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

const orderId = arg('order');
const chargeId = arg('charge-id');
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) fail('не задан DATABASE_URL');
if (!orderId || !chargeId) fail('нужны --order <id заказа> и --charge-id <ID платежа>');
if (!/^[A-Za-z0-9_-]{1,256}$/.test(chargeId)) fail('--charge-id содержит недопустимые символы');

const prisma = createPrismaClient({ connectionString: databaseUrl, max: 2 });
try {
  const order = await prisma.paymentOrder.findUnique({
    where: { id: orderId },
    select: {
      invoicePayload: true,
      xtrAmount: true,
      creditsAmount: true,
      status: true,
      user: { select: { telegramAccount: { select: { telegramId: true } } } },
    },
  });
  if (!order) fail('заказ не найден');
  const telegramId = order.user.telegramAccount?.telegramId;
  if (telegramId === undefined) fail('у заказа нет Telegram-аккаунта');

  out(`Заказ: статус ${order.status}, ${order.xtrAmount} ⭐ → ${order.creditsAmount} кредитов`);
  const payments = createPaymentsService({
    store: createPrismaPaymentStore(prisma),
    api: {
      createInvoiceLink: () => Promise.reject(new Error('not available in this script')),
    },
    logger: {
      error: (obj, msg) => process.stderr.write(`${msg} ${JSON.stringify(obj)}\n`),
      warn: (obj, msg) => process.stderr.write(`${msg} ${JSON.stringify(obj)}\n`),
    },
  });
  const outcome = await payments.successfulPayment({
    fromId: Number(telegramId),
    chatId: Number(telegramId),
    currency: 'XTR',
    totalAmount: Number(order.xtrAmount),
    payload: order.invoicePayload,
    chargeId,
  });
  out(`Результат: ${JSON.stringify(outcome)}`);
} finally {
  await prisma.$disconnect();
}
