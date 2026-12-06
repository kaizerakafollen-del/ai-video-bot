/**
 * One-off setup of the bot on Telegram's side: webhook (with secret), command list and the menu
 * button that opens the Mini App. Safe to re-run.
 *
 *   TELEGRAM_BOT_TOKEN=… TELEGRAM_WEBHOOK_SECRET=… PUBLIC_BASE_URL=https://… \
 *     pnpm --filter @avp/bot run telegram:setup
 *
 * Reads the same variables as the api (from the environment; `.env` is not loaded here).
 * Never prints the token.
 */
import { createFetchTelegramApi } from '../api.js';
import { COMMANDS, OPEN_APP_BUTTON } from '../texts.js';

const out = (line: string) => process.stdout.write(`${line}\n`);

function fail(message: string): never {
  process.stderr.write(`Ошибка: ${message}\n`);
  process.exit(1);
}

const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
const baseUrl = process.env.PUBLIC_BASE_URL;

if (!token) fail('не задан TELEGRAM_BOT_TOKEN');
if (!secret || !/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
  fail('TELEGRAM_WEBHOOK_SECRET должен состоять из букв, цифр, "_" и "-" (1–256 символов)');
}
let publicUrl: URL | undefined;
try {
  publicUrl = baseUrl ? new URL(baseUrl) : undefined;
} catch {
  publicUrl = undefined;
}
if (!publicUrl || publicUrl.protocol !== 'https:') {
  fail('PUBLIC_BASE_URL должен быть публичным HTTPS-адресом (например, адрес туннеля или домен)');
}
const origin = publicUrl.origin;

const api = createFetchTelegramApi({ token });

try {
  const me = await api.getMe();
  out(`Бот: @${me.username ?? me.first_name}`);

  await api.setWebhook({
    url: `${origin}/api/telegram/webhook`,
    secretToken: secret,
    allowedUpdates: ['message', 'pre_checkout_query'],
  });
  await api.setMyCommands([...COMMANDS]);
  await api.setChatMenuButton({
    type: 'web_app',
    text: OPEN_APP_BUTTON,
    web_app: { url: origin },
  });

  const info = await api.getWebhookInfo();
  out(`Webhook: ${info.url}`);
  out(`Ожидают обработки: ${info.pending_update_count}`);
  out(`Последняя ошибка Telegram: ${info.last_error_message ?? 'нет'}`);
  out('Готово. Отправьте боту /start.');
} catch (err) {
  fail(err instanceof Error ? err.message : 'неизвестная ошибка');
}
