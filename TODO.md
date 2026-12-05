# TODO

Порядок — по §13 ТЗ. Отмечайте выполненное и переносите итоги в `CURRENT_STATE.md`.

## Phase 3 — Telegram

### 3a — безопасное ядро (сделано, PR `feat/phase3a-telegram-auth`)

- [x] Документация по настройке BotFather: [docs/SETUP.md](docs/SETUP.md) §5; тестовый бот — только приватный.
- [x] Валидация `initData` (HMAC, `auth_date` TTL) в `packages/telegram` с тестами (known-answer вектор из независимой реализации).
- [x] Регистрация пользователя, создание USER wallet account, согласие с условиями (`user_consents`): `POST /api/auth/telegram`, `POST /api/consent`.
- [x] Webhook `POST /api/telegram/webhook`: секрет в заголовке, дедупликация `update_id` (ADR-0009).

### 3b — бот и Mini App (сделано, PR `feat/phase3b-bot-miniapp`)

- [x] `apps/bot`: `createBot(deps)`, `/start`, `/help`, монтирование в `api` как `onUpdate`; клиент Bot API на `fetch` без grammY (ADR-0010); CLI `telegram:setup` (webhook, команды, кнопка меню).
- [x] Mini-app: Telegram WebApp SDK, тема, авторизация через `initData` (`Authorization: tma …`), экран согласия.
- [ ] Реальные тексты Terms и Privacy Policy; заменить заглушки версий в `packages/contracts/src/consent.ts` (без этого платный запуск невозможен).
- [ ] Rate limit на `/api/auth/*`, `/api/consent`, `/api/telegram/webhook`.
- [ ] Повторная обработка апдейтов со статусом `FAILED` (maintenance).

## Phase 4 — Wallet и Stars (4a/4b сделаны, PR `feat/phase4-wallet-stars`)

- [x] Wallet-сервис в `packages/wallet`: `topup`, `getBalance`, обновление `cached_*` в одной транзакции (ADR-0011).
- [ ] Hold/capture/release в `packages/wallet` (вместе с генерациями, Phase 5).
- [x] Интеграционные тесты ограничений ledger против реального Postgres: `packages/db/test/ledger.integration.test.ts` (`pnpm test:integration`).
- [x] Интеграционные тесты top-up (идемпотентность, 20 параллельных доставок): `packages/wallet/test`.
- [ ] Интеграционные тесты hold/capture/release — вместе с их реализацией.
- [x] Инвойсы Stars, `pre_checkout_query`, `successful_payment`, идемпотентность по `telegram_payment_charge_id`; экран пополнения в Mini App.
- [ ] Возврат Stars (`refundStarPayment`), ежедневная сверка `wallet.reconcile`.
- [ ] Повторная обработка платежей в статусе `RECEIVED`/`FAILED` (maintenance), срок жизни неоплаченных заказов (`EXPIRED`).
- [ ] Хранение quotes (`generation_quotes`) и цены из `pricing`.

## Phase 5+ — генерации

- [ ] Mock provider + contract tests; затем fal adapter (только с разрешения владельца на платные вызовы).
- [ ] Processors в worker вместо `notImplementedProcessor`.
- [ ] R2-хранилище, доставка mp4 в Telegram.

## Документы из §15 ТЗ, которых ещё нет

- [ ] `PROJECT_OVERVIEW.md`, `PRODUCT_SPEC.md`, `PROVIDER_PRICING.md`, `IMAGE_TO_VIDEO_FLOW.md`
- [ ] `TELEGRAM_STARS_COMPLIANCE.md` (частично покрыт `COMPLIANCE_CHECKLIST.md`), `PRIVACY_AND_RETENTION.md`
- [ ] `DEPLOYMENT.md`, `OPERATIONS.md`, `REFERENCE_AUDIT.md`
- [ ] `infra/scripts`, `infra/backup` (бэкапы Postgres)

## Техдолг

- [ ] Метрики (Prometheus / OpenTelemetry) в `packages/observability`.
- [x] CI (GitHub Actions): `.github/workflows/ci.yml` — check, integration, drift (informational), сборка образов. **Ещё не запускался на GitHub**: проверить первый прогон и убрать `continue-on-error` у `schema-drift`.
- [ ] Проверка HTTPS-конфигурации Caddy на staging-домене.

## Из архитектурного обзора 2026-12-03

- [ ] ADR-0008 (системные счета без `cached_*`): нагрузочная проверка на staging, правка `WALLET_SPECIFICATION.md`, затем «Принято».
- [ ] ADR-0009 (контракт Telegram webhook): реализовать дедупликацию `update_id`, `createBot(deps)`.
- [ ] Согласованность БД и очереди: перепостановка «зависших» generation, истечение старых hold, сверка расходов провайдера с ledger (maintenance); Redis с AOF.
- [ ] Модерация контента: правила для загружаемых фото (NSFW, несовершеннолетние, реальные люди), жалобы, блокировка пользователей. До приёма реальных платежей.
- [ ] Refund Stars: сценарий и компенсирующие проводки.
- [ ] Бэкапы Postgres с проверкой восстановления — раньше запуска с реальными деньгами.
- [ ] Инструмент ручных компенсаций (`ADJUSTMENT`) с audit log для поддержки.
- [ ] Rate limit на маршруты webhook, генерации и оплаты.
- [ ] Пошаговый план запуска: [docs/LAUNCH_GUIDE.md](docs/LAUNCH_GUIDE.md).
