# apps/bot

Обработчики Telegram-бота (`@avp/bot`), **Phase 3b**. Библиотека без runtime-зависимостей,
монтируется в `apps/api` (ADR-0001, ADR-0009, ADR-0010): отдельного процесса нет, апдейты приходят на
`POST /api/telegram/webhook`.

- `src/api.ts` — клиент Bot API на `fetch` (интерфейс `TelegramApi`).
- `src/bot.ts` — `createBot(deps)`: `/start` (регистрация, кнопка Mini App), `/help`.
- `src/texts.ts` — тексты на русском.
- `src/cli/setup.ts` — настройка бота в Telegram: webhook с секретом, команды, кнопка меню.

## Настройка бота

Нужен публичный HTTPS-адрес (домен или туннель, см. `docs/SETUP.md` §5):

```sh
TELEGRAM_BOT_TOKEN=… TELEGRAM_WEBHOOK_SECRET=… PUBLIC_BASE_URL=https://example.com \
  pnpm --filter @avp/bot run telegram:setup
```

Команду можно запускать повторно. Токен не выводится.
