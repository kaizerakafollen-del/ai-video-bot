import { describe, expect, it, vi } from 'vitest';
import { createPaymentsService } from './service.js';
import type {
  CreditPaymentInput,
  OrderRow,
  OrderStatus,
  PackageRow,
  PaymentStore,
} from './store.js';

const PKG: PackageRow = {
  id: 'pkg-1',
  code: 'starter',
  name: 'Starter',
  xtrAmount: 100n,
  credits: 110n,
  bonusCredits: 10n,
};

function setup() {
  const orders = new Map<string, OrderRow & { payload: string }>();
  const credited = new Set<string>();
  const rejected: { chargeId: string; reason: string }[] = [];
  let balance = 0n;
  const store: PaymentStore = {
    listPackages: async () => [PKG],
    findPackage: async (code) => (code === PKG.code ? PKG : null),
    createOrder: async (input) => {
      const id = `order-${orders.size + 1}`;
      orders.set(id, {
        id,
        userId: input.userId,
        telegramId: 777,
        status: 'CREATED',
        xtrAmount: input.xtrAmount,
        creditsAmount: input.creditsAmount,
        payload: input.payload,
      });
      return { id };
    },
    setOrderStatus: async (id: string, from: OrderStatus[], to: OrderStatus) => {
      const order = orders.get(id);
      if (order && from.includes(order.status)) order.status = to;
    },
    findOrderByPayload: async (payload) =>
      [...orders.values()].find((o) => o.payload === payload) ?? null,
    creditPayment: async ({ order, chargeId }: CreditPaymentInput) => {
      const created = !credited.has(chargeId);
      if (created) {
        credited.add(chargeId);
        balance += order.creditsAmount;
        orders.get(order.id)!.status = 'PAID';
      }
      return { created, balance };
    },
    recordRejectedPayment: async ({ chargeId, reason }) => {
      rejected.push({ chargeId, reason });
    },
  };
  const createInvoiceLink = vi.fn(async (_p: unknown) => 'https://t.me/$invoice');
  const service = createPaymentsService({ store, api: { createInvoiceLink } });
  return { service, orders, rejected, createInvoiceLink };
}

async function newOrder(ctx: ReturnType<typeof setup>) {
  const res = await ctx.service.createInvoice('user-1', 'starter');
  expect(res.ok).toBe(true);
  const order = [...ctx.orders.values()][0]!;
  return order;
}

const pay = (order: { payload: string }, over: Record<string, unknown> = {}) => ({
  fromId: 777,
  chatId: 777,
  currency: 'XTR',
  totalAmount: 100,
  payload: order.payload,
  chargeId: 'charge-1',
  ...over,
});

describe('payments service', () => {
  it('lists packages with bonus included', async () => {
    const { service } = setup();
    expect(await service.listPackages()).toEqual([
      { code: 'starter', name: 'Starter', xtrAmount: 100, credits: 110, bonusCredits: 10 },
    ]);
  });

  it('createInvoice makes an order and a Stars invoice link', async () => {
    const ctx = setup();
    const res = await ctx.service.createInvoice('user-1', 'starter');
    expect(res).toEqual({ ok: true, invoiceUrl: 'https://t.me/$invoice' });
    const order = [...ctx.orders.values()][0]!;
    expect(order.status).toBe('INVOICE_SENT');
    expect(order.payload).toMatch(/^po_[0-9a-f]{32}$/);
    expect(ctx.createInvoiceLink.mock.calls[0]?.[0]).toMatchObject({
      payload: order.payload,
      prices: [{ label: 'Starter', amount: 100 }],
    });
  });

  it('createInvoice: unknown package; Telegram failure marks the order FAILED', async () => {
    const ctx = setup();
    expect(await ctx.service.createInvoice('user-1', 'nope')).toEqual({
      ok: false,
      error: 'package_not_found',
    });
    ctx.createInvoiceLink.mockImplementationOnce(async () => {
      throw new Error('telegram down');
    });
    await expect(ctx.service.createInvoice('user-1', 'starter')).rejects.toThrow();
    expect([...ctx.orders.values()][0]?.status).toBe('FAILED');
  });

  it('preCheckout accepts a valid order and moves it to PRE_CHECKOUT_OK', async () => {
    const ctx = setup();
    const order = await newOrder(ctx);
    const q = { id: 'q1', fromId: 777, currency: 'XTR', totalAmount: 100, payload: order.payload };
    expect(await ctx.service.preCheckout(q)).toEqual({ ok: true });
    expect(order.status).toBe('PRE_CHECKOUT_OK');
  });

  it('preCheckout declines: unknown payload, other user, wrong amount/currency, paid order', async () => {
    const ctx = setup();
    const order = await newOrder(ctx);
    const base = {
      id: 'q',
      fromId: 777,
      currency: 'XTR',
      totalAmount: 100,
      payload: order.payload,
    };
    for (const q of [
      { ...base, payload: 'po_unknown' },
      { ...base, fromId: 1 },
      { ...base, totalAmount: 1 },
      { ...base, currency: 'USD' },
    ]) {
      expect((await ctx.service.preCheckout(q)).ok).toBe(false);
    }
    order.status = 'PAID';
    expect(await ctx.service.preCheckout(base)).toMatchObject({ ok: false });
  });

  it('successfulPayment credits once; a repeat is a duplicate', async () => {
    const ctx = setup();
    const order = await newOrder(ctx);
    expect(await ctx.service.successfulPayment(pay(order))).toEqual({
      status: 'credited',
      credits: '110',
      balance: '110',
    });
    expect(await ctx.service.successfulPayment(pay(order))).toEqual({ status: 'duplicate' });
  });

  it('successfulPayment rejects and records: unknown order, wrong user, wrong amount', async () => {
    const ctx = setup();
    const order = await newOrder(ctx);
    expect(
      await ctx.service.successfulPayment(pay(order, { payload: 'po_x', chargeId: 'c1' })),
    ).toEqual({ status: 'rejected' });
    expect(await ctx.service.successfulPayment(pay(order, { fromId: 5, chargeId: 'c2' }))).toEqual({
      status: 'rejected',
    });
    expect(
      await ctx.service.successfulPayment(pay(order, { totalAmount: 5, chargeId: 'c3' })),
    ).toEqual({ status: 'rejected' });
    expect(ctx.rejected.map((r) => r.reason)).toEqual([
      'unknown_order',
      'wrong_user',
      'amount_mismatch',
    ]);
  });
});
