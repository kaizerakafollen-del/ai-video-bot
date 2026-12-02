# apps/bot

grammY-обработчики Telegram-бота. **Phase 3** (ТЗ §13).

По ADR-0001 бот — библиотека, монтируемая в `apps/api` (один webhook endpoint
`POST /api/telegram/webhook` с проверкой `X-Telegram-Bot-Api-Secret-Token`), а не отдельный процесс.
В Phase 2 кода нет намеренно.
