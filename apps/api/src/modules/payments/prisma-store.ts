import type { PrismaClient } from '@avp/db';
import { postTopup } from '@avp/wallet';
import type { OrderRow, OrderStatus, PackageRow, PaymentStore } from './store.js';

const toPackage = (p: {
  id: string;
  code: string;
  name: string;
  xtrAmount: bigint;
  creditsAmount: bigint;
  bonusCredits: bigint;
}): PackageRow => ({
  id: p.id,
  code: p.code,
  name: p.name,
  xtrAmount: p.xtrAmount,
  credits: p.creditsAmount + p.bonusCredits,
  bonusCredits: p.bonusCredits,
});

export function createPrismaPaymentStore(prisma: PrismaClient): PaymentStore {
  const activeAt = (now: Date) => ({
    enabled: true,
    activeFrom: { lte: now },
    OR: [{ activeTo: null }, { activeTo: { gt: now } }],
  });

  return {
    async listPackages(now) {
      // The newest version of each code wins.
      const rows = await prisma.topupPackage.findMany({
        where: activeAt(now),
        orderBy: [{ xtrAmount: 'asc' }, { version: 'desc' }],
      });
      const seen = new Set<string>();
      return rows.filter((p) => !seen.has(p.code) && seen.add(p.code)).map(toPackage);
    },

    async findPackage(code, now) {
      const row = await prisma.topupPackage.findFirst({
        where: { code, ...activeAt(now) },
        orderBy: { version: 'desc' },
      });
      return row ? toPackage(row) : null;
    },

    async createOrder(input) {
      return prisma.paymentOrder.create({
        data: {
          userId: input.userId,
          packageId: input.packageId,
          xtrAmount: input.xtrAmount,
          creditsAmount: input.creditsAmount,
          invoicePayload: input.payload,
        },
        select: { id: true },
      });
    },

    async setOrderStatus(orderId, from: OrderStatus[], to) {
      await prisma.paymentOrder.updateMany({
        where: { id: orderId, status: { in: from } },
        data: { status: to },
      });
    },

    async findOrderByPayload(payload): Promise<OrderRow | null> {
      const row = await prisma.paymentOrder.findUnique({
        where: { invoicePayload: payload },
        select: {
          id: true,
          userId: true,
          status: true,
          xtrAmount: true,
          creditsAmount: true,
          user: { select: { telegramAccount: { select: { telegramId: true } } } },
        },
      });
      if (!row) return null;
      const telegramId = row.user.telegramAccount?.telegramId;
      return {
        id: row.id,
        userId: row.userId,
        telegramId: telegramId === undefined ? null : Number(telegramId),
        status: row.status,
        xtrAmount: row.xtrAmount,
        creditsAmount: row.creditsAmount,
      };
    },

    async creditPayment({ order, chargeId, providerChargeId, payloadHash }) {
      // The event row is written first and outside the transaction: if crediting fails, the trace stays.
      await prisma.paymentEvent.upsert({
        where: { source_eventId: { source: 'TELEGRAM', eventId: chargeId } },
        create: {
          source: 'TELEGRAM',
          eventId: chargeId,
          eventType: 'successful_payment',
          paymentOrderId: order.id,
          payloadHash,
        },
        update: {},
      });

      return prisma.$transaction(async (tx) => {
        const posting = await postTopup(tx, {
          userId: order.userId,
          credits: order.creditsAmount,
          chargeId,
          paymentOrderId: order.id,
          description: 'Stars top-up',
        });
        if (posting.created) {
          // Only the first delivery of a charge touches the order (its charge id is UNIQUE).
          await tx.paymentOrder.updateMany({
            where: { id: order.id, telegramPaymentChargeId: null },
            data: {
              status: 'PAID',
              telegramPaymentChargeId: chargeId,
              providerPaymentChargeId: providerChargeId ?? null,
              paidAt: new Date(),
            },
          });
        }
        await tx.paymentEvent.update({
          where: { source_eventId: { source: 'TELEGRAM', eventId: chargeId } },
          data: { status: 'PROCESSED', processedAt: new Date() },
        });
        const account = await tx.walletAccount.findUniqueOrThrow({
          where: { userId: order.userId },
          select: { cachedAvailable: true },
        });
        return { created: posting.created, balance: account.cachedAvailable };
      });
    },

    async recordRejectedPayment({ chargeId, orderId, payloadHash, reason }) {
      await prisma.paymentEvent.upsert({
        where: { source_eventId: { source: 'TELEGRAM', eventId: chargeId } },
        create: {
          source: 'TELEGRAM',
          eventId: chargeId,
          eventType: 'successful_payment',
          paymentOrderId: orderId ?? null,
          payloadHash,
          status: 'FAILED',
          error: reason,
        },
        update: { status: 'FAILED', error: reason },
      });
    },
  };
}
