import { describe, expect, it, vi } from 'vitest';
import type { SendMessageOptions, TelegramApi } from './api.js';
import { createBot, type BotUser, type RegistrationResult } from './bot.js';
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
