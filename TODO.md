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
- [x] Hold/capture/release в `packages/wallet` (Phase 5, ADR-0012).
- [x] Интеграционные тесты ограничений ledger против реального Postgres: `packages/db/test/ledger.integration.test.ts` (`pnpm test:integration`).
- [x] Интеграционные тесты top-up (идемпотентность, 20 параллельных доставок): `packages/wallet/test`.
- [x] Интеграционные тесты hold/capture/release: `packages/wallet/test/holds.integration.test.ts`.
- [x] Инвойсы Stars, `pre_checkout_query`, `successful_payment`, идемпотентность по `telegram_payment_charge_id`; экран пополнения в Mini App.
- [ ] Возврат Stars (`refundStarPayment`), ежедневная сверка `wallet.reconcile`.
- [ ] Повторная обработка платежей в статусе `RECEIVED`/`FAILED` (maintenance), срок жизни неоплаченных заказов (`EXPIRED`).
- [x] Хранение quotes (`generation_quotes`) и цены из `pricing`.

## Phase 5 — генерации (mock-провайдер, ADR-0012)

- [x] Mock provider + тесты; `PROVIDER_MODE`, защита от платных вызовов.
- [x] `packages/generations`: загрузка фото, create (quote + hold), submit/poll/finalize, capture/release, доставка.
- [x] Processors в worker, `/api/models`, `/api/uploads`, `/api/generations`, `sendVideo`.
- [x] Mini App: экран «Создать видео», статус, история.
- [x] Тесты: хранилище, проверка фото, вся цепочка на реальном Postgres (`packages/generations/test`).

## Phase 6 — каталог шаблонов (mock, ADR-0013)

- [x] Таблица `video_templates`, 20 стартовых шаблонов, цена от модели `effects` (215/430 кредитов, около 390 ₽ за 5 с).
- [x] `GET /api/templates`, `templateSlug` при создании, экран каталога в Mini App.
- [x] Поддержка превью: файл `apps/mini-app/public/previews/<slug>.jpg` (нет файла: цветная плитка).
- [ ] Добавить сами превью для 20 шаблонов (присылает владелец, вертикальные 600×800 JPG, права на изображения).
- [ ] Проверить список эффектов и цену Kling на fal перед включением (сейчас найдены только эффекты v1.x).
- [ ] Админка шаблонов (включение, порядок, цена) вместо SQL.

## Phase 7 — витрина Mini App (ADR-0014)

- [x] Новый интерфейс: вкладки, тренды и категории, экран шаблона, пополнение, профиль, история.
- [x] «Мой референс»: до 3 сохранённых фото, `GET/POST/DELETE /api/references`.
- [x] Пакеты 250/500/1000/2500 с бонусом, `bonusCredits` в API пакетов.
- [ ] Своё название, логотип и иконка бота/приложения.
- [ ] Вкладка «Фото» (нужна модель генерации изображений).
- [ ] Промокоды, ссылки на публичную оферту и политику на экране пополнения.
- [ ] Очистка по сроку (`retention.cleanup`) с учётом сохранённых референсов.

## После Phase 5

- [ ] **Модерация загружаемых фото** — до реальных пользователей и платежей.
- [ ] fal adapter (только с разрешения владельца на платные вызовы); защита от двойной отправки провайдеру.
- [ ] Maintenance: `retention.cleanup` (фото 30 дней, видео 90), `holds.expire`, перепостановка зависших генераций.
- [ ] Хранилище S3/R2 вместо локального диска.
- [ ] Воспроизведение видео в Mini App (сейчас видео приходит в чат).
- [ ] Возврат Stars, rate limits, бэкапы.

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
