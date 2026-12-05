import { describe, expect, it, vi } from 'vitest';
import type { SendMessageOptions, TelegramApi } from './api.js';
import {
  createBot,
  type BotPayments,
  type BotUser,
  type PaymentOutcome,
  type PreCheckoutDecision,
  type PreCheckoutQuery,
  type RegistrationResult,
  type SuccessfulPayment,
} from './bot.js';
import { TEXTS } from './texts.js';

function setup(
  registration: Partial<RegistrationResult> = {},
  miniAppUrl = 'https://app.example.com',
) {
  const sent: { chatId: number; text: string; options?: SendMessageOptions }[] = [];
  const api = {
    sendMessage: vi.fn(async (chatId: number, text: string, options?: SendMessageOptions) => {
      sent.push({ chatId, text, options });
    }),
  } as unknown as TelegramApi;
  const registered: BotUser[] = [];
  const bot = createBot({
    api,
    miniAppUrl,
    registerUser: async (user) => {
      registered.push(user);
      return { status: 'ACTIVE', isNew: false, consentRequired: false, ...registration };
    },
  });
  return { bot, sent, registered };
}

const message = (text: string, over: Record<string, unknown> = {}) => ({
  update_id: 1,
  message: {
    chat: { id: 42, type: 'private' },
    from: { id: 42, first_name: 'Ann', language_code: 'ru', is_premium: true },
    text,
    ...over,
  },
});

describe('bot', () => {
  it('/start registers the user and greets a new one with an open-app button', async () => {
    const { bot, sent, registered } = setup({ isNew: true, consentRequired: true });
    await bot.handleUpdate(message('/start'));
    expect(registered).toHaveLength(1);
    expect(registered[0]).toMatchObject({
      id: 42,
      firstName: 'Ann',
      languageCode: 'ru',
      isPremium: true,
    });
    expect(sent[0]?.text).toBe(TEXTS.welcomeNew);
    expect(sent[0]?.options?.replyMarkup?.inline_keyboard[0]?.[0]?.web_app?.url).toBe(
      'https://app.example.com',
    );
  });

  it('accepts /start with payload and @botname suffix', async () => {
    const { bot, registered } = setup();
    await bot.handleUpdate(message('/start ref123'));
    await bot.handleUpdate(message('/start@my_bot'));
    expect(registered).toHaveLength(2);
  });

  it('reminds about consent for a returning user who has not accepted', async () => {
    const { bot, sent } = setup({ consentRequired: true });
    await bot.handleUpdate(message('/start'));
    expect(sent[0]?.text).toBe(TEXTS.welcomeConsentPending);
  });

  it('welcomes back a user with valid consent', async () => {
    const { bot, sent } = setup();
    await bot.handleUpdate(message('/start'));
    expect(sent[0]?.text).toBe(TEXTS.welcomeBack);
  });

  it('tells a blocked user, without an app button', async () => {
    const { bot, sent } = setup({ status: 'BLOCKED' });
    await bot.handleUpdate(message('/start'));
    expect(sent[0]?.text).toBe(TEXTS.blocked);
    expect(sent[0]?.options?.replyMarkup).toBeUndefined();
  });

  it('does not offer a button when the Mini App URL is not https', async () => {
    const { bot, sent } = setup({}, 'http://localhost');
    await bot.handleUpdate(message('/start'));
    expect(sent[0]?.text).toBe(TEXTS.noAppUrl);
    expect(sent[0]?.options?.replyMarkup).toBeUndefined();
  });

  it('/help and unknown text', async () => {
    const { bot, sent, registered } = setup();
    await bot.handleUpdate(message('/help'));
    await bot.handleUpdate(message('привет'));
    await bot.handleUpdate(message('/unknowncmd'));
    expect(sent.map((s) => s.text)).toEqual([TEXTS.help, TEXTS.unknown, TEXTS.unknown]);
    expect(registered).toHaveLength(0);
  });

  it('ignores groups, bots, non-text and malformed updates', async () => {
    const { bot, sent, registered } = setup();
    await bot.handleUpdate(message('/start', { chat: { id: -5, type: 'group' } }));
    await bot.handleUpdate(message('/start', { from: { id: 7, is_bot: true } }));
    await bot.handleUpdate({
      update_id: 2,
      message: { chat: { id: 1, type: 'private' }, from: { id: 1 } },
    });
    await bot.handleUpdate({ update_id: 3, message: 'nope' });
    await bot.handleUpdate({ update_id: 4, edited_message: {} });
    await bot.handleUpdate(message('/start', { from: { id: 'x' } }));
    expect(sent).toHaveLength(0);
    expect(registered).toHaveLength(0);
  });
});

describe('bot payments', () => {
  function paymentSetup(payments?: Partial<BotPayments>) {
    const answers: { id: string; answer: PreCheckoutDecision }[] = [];
    const sent: string[] = [];
    const api = {
      sendMessage: vi.fn(async (_chat: number, text: string) => {
        sent.push(text);
      }),
      answerPreCheckoutQuery: vi.fn(async (id: string, answer: PreCheckoutDecision) => {
        answers.push({ id, answer });
      }),
    } as unknown as TelegramApi;
    const bot = createBot({
      api,
      registerUser: async () => ({ status: 'ACTIVE', isNew: false, consentRequired: false }),
      ...(payments
        ? {
            payments: {
              preCheckout: async () => ({ ok: true }),
              successfulPayment: async () => ({ status: 'duplicate' }),
              ...payments,
            } as BotPayments,
          }
        : {}),
    });
    return { bot, answers, sent };
  }

  const preCheckoutUpdate = {
    update_id: 10,
    pre_checkout_query: {
      id: 'q1',
      from: { id: 42 },
      currency: 'XTR',
      total_amount: 100,
      invoice_payload: 'po_abc',
    },
  };
  const paidUpdate = {
    update_id: 11,
    message: {
      chat: { id: 42, type: 'private' },
      from: { id: 42 },
      successful_payment: {
        currency: 'XTR',
        total_amount: 100,
        invoice_payload: 'po_abc',
        telegram_payment_charge_id: 'tg-charge',
        provider_payment_charge_id: 'prov-charge',
      },
    },
  };

  it('answers pre_checkout_query with the service decision', async () => {
    const preCheckout = vi.fn(
      async (_q: PreCheckoutQuery) => ({ ok: false, error: 'nope' }) as PreCheckoutDecision,
    );
    const { bot, answers } = paymentSetup({ preCheckout });
    await bot.handleUpdate(preCheckoutUpdate);
    expect(preCheckout.mock.calls[0]?.[0]).toEqual({
      id: 'q1',
      fromId: 42,
      currency: 'XTR',
      totalAmount: 100,
      payload: 'po_abc',
    });
    expect(answers).toEqual([{ id: 'q1', answer: { ok: false, error: 'nope' } }]);
  });

  it('fails closed when the pre-checkout handler throws, or payments are not configured', async () => {
    const failing = paymentSetup({
      preCheckout: async () => {
        throw new Error('db down');
      },
    });
    await failing.bot.handleUpdate(preCheckoutUpdate);
    expect(failing.answers[0]?.answer.ok).toBe(false);

    const none = paymentSetup();
    await none.bot.handleUpdate(preCheckoutUpdate);
    expect(none.answers[0]?.answer.ok).toBe(false);
  });

  it('confirms a credited payment to the user', async () => {
    const successfulPayment = vi.fn(
      async (_p: SuccessfulPayment) =>
        ({ status: 'credited', credits: '110', balance: '210' }) as PaymentOutcome,
    );
    const { bot, sent } = paymentSetup({ successfulPayment });
    await bot.handleUpdate(paidUpdate);
    expect(successfulPayment.mock.calls[0]?.[0]).toEqual({
      fromId: 42,
      chatId: 42,
      currency: 'XTR',
      totalAmount: 100,
      payload: 'po_abc',
      chargeId: 'tg-charge',
      providerChargeId: 'prov-charge',
    });
    expect(sent).toEqual([TEXTS.paymentCredited('110', '210')]);
  });

  it('stays silent on a duplicate, reports a rejected payment', async () => {
    const dup = paymentSetup();
    await dup.bot.handleUpdate(paidUpdate);
    expect(dup.sent).toEqual([]);

    const rej = paymentSetup({ successfulPayment: async () => ({ status: 'rejected' }) });
    await rej.bot.handleUpdate(paidUpdate);
    expect(rej.sent).toEqual([TEXTS.paymentRejected('tg-charge')]);
  });

  it('tells the user and rethrows when crediting crashes', async () => {
    const { bot, sent } = paymentSetup({
      successfulPayment: async () => {
        throw new Error('db down');
      },
    });
    await expect(bot.handleUpdate(paidUpdate)).rejects.toThrow();
    expect(sent).toEqual([TEXTS.paymentDelayed('tg-charge')]);
  });
});
