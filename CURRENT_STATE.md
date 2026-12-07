# CURRENT_STATE

_Обновлено: 2026-12-05. Завершены Phase 0, 1, 2, 3a и 3b._

## Готово

### Phase 0 — Research

- `docs/PROVIDERS_RESEARCH.md`: цены и схемы Kling 2.5/3.0 на fal.ai, с датой проверки и source URL. Непроверенное помечено 🔴.
- `docs/UNIT_ECONOMICS.md`, `docs/SERVER_COST_ANALYSIS.md`, `docs/COMPLIANCE_CHECKLIST.md`.

### Phase 1 — Architecture

- `docs/ARCHITECTURE.md`, `docs/DATABASE_SCHEMA.md`, `docs/ER_DIAGRAM.md`, `docs/WALLET_SPECIFICATION.md`, `docs/PROVIDER_ADAPTERS.md`, `docs/PRICING_ENGINE.md`, `docs/SECURITY.md`.
- ADR 0001–0007: Fastify (а не NestJS), pnpm monorepo, double-entry ledger, очередь + webhook + polling, Caddy, fal.ai, Prisma + raw SQL.

### Phase 2 — Foundation

- pnpm monorepo по §7 ТЗ: `apps/{api,worker,mini-app}`, заготовки `apps/{bot,admin}`, `packages/*`.
- Prisma 7: 26 таблиц по §8.
  - Миграция `init` (сгенерирована).
  - Миграция `ledger_constraints` (написана вручную): append-only триггеры (UPDATE/DELETE/TRUNCATE), отложенная проверка баланса на COMMIT, CHECK-ограничения сумм и статусов, одна активная версия цены на модель, 4 системных счёта.
- Идемпотентный seed: 3 пакета Stars (1 credit = 1 XTR), провайдеры `mock` и `kling/fal`, модель Kling 2.5 Turbo Pro в статусе DRAFT с неактивной версией цены.
- `packages/config` — Zod, fail-fast, защита от платных вызовов.
- `packages/observability` — pino, redaction секретов, request-id.
- `packages/queue` — BullMQ: очереди generation, delivery, maintenance.
- `packages/contracts` — state machine генерации.
- `packages/pricing` — целочисленная формула цены.
- API (Fastify): `/api/health`, `/api/ready`. Тело 503 без внутренних деталей. JSON 404/500 с requestId. Graceful shutdown.
- Worker: 3 BullMQ worker'а (processors пока бросают `UnrecoverableError` — Phase 5), health server, graceful shutdown.
- Mini-app: Vue 3 + Vite, показывает статус API.
- Docker: multi-stage Dockerfile (non-root, tini, `pnpm deploy --prod`), Compose (postgres, redis, migrate, api, worker, mini-app, caddy).

### Phase 3b — бот и Mini App

- `apps/bot` (`@avp/bot`): `createBot(deps)`, `/start` (регистрация, кнопка Mini App), `/help`; клиент Bot API на `fetch` (ADR-0010); `telegram:setup` настраивает webhook, команды и кнопку меню.
- `apps/api` создаёт бота, если задан `TELEGRAM_BOT_TOKEN`, и передаёт ему апдейты из webhook.
- Mini-app: Telegram SDK, авторизация `Authorization: tma <initData>`, экран согласия, состояния «вне Telegram», «заблокирован», «ошибка».
- Не сделано: реальные тексты Terms/Privacy, rate limit, платежи (Phase 4), создание видео.

### Phase 4 — кошелёк и Stars (без hold/capture/release)

- `packages/wallet`: `postTopup`/`topup` (идемпотентно по `charge_id`, блокировка счёта `FOR UPDATE`), `getBalance`.
- `apps/api`: `GET /api/wallet`, `GET /api/packages`, `POST /api/payments/invoice`; `pre_checkout_query` и `successful_payment` через бота (ADR-0011).
- Mini-app: баланс, пакеты пополнения, оплата через `openInvoice`.
- После обновления нужно заново выполнить `pnpm --filter @avp/bot run telegram:setup` (новый `allowed_updates`).

### Phase 5 — создание видео (mock-провайдер)

- `packages/wallet`: `postHold`/`postCapture`/`postRelease` (ADR-0012).
- `packages/providers`: mock-адаптер (`[fail]` в промпте → ошибка), фабрика по `PROVIDER_MODE`; `fal` пока отказывается стартовать.
- `packages/generations`: загрузка фото (тип по байтам), create (quote + hold под блокировкой кошелька, идемпотентность по `requestId`), submit/poll/finalize/fail, доставка в Telegram, локальное хранилище.
- `apps/api`: `GET /api/models`, `POST /api/uploads`, `POST/GET /api/generations`; `apps/worker`: processors; `apps/bot`: `sendVideo`.
- Mini App: экран «Создать видео» (фото, описание, 5/10 с, цена, статус, история). Цена: 100 кредитов за 5 с.
- Ограничения: нет модерации фото, нет maintenance-задач, нет адаптера fal, видео приходит только в чат. Подробнее в ADR-0012.

### Phase 6 — каталог шаблонов (mock)

- Таблица `video_templates`, 20 шаблонов (танцы, мемы, превращения, приключения) = эффекты Kling Effects. Цена берётся из модели `effects` (215 кредитов за 5 с и 430 за 10 с, около 390 ₽ за 5 с; реальная Kling Effects Pro в `DRAFT`, стоимость провайдера $0.098/с).
- `GET /api/templates`, `templateSlug` в `POST /api/generations`; `effectScene` передаётся провайдеру в `settings.extra`.
- Mini App: каталог с категориями и плиткой «Своё видео», форма с фото и длительностью.
- Не сделано: адаптер fal (платные вызовы выключены), превью, хранилище S3/R2, модерация фото. См. ADR-0013.

### Phase 7 — витрина Mini App (ADR-0014)

- Тёмный интерфейс с нижними вкладками (Главная, Создать, История, Профиль); «Тренды» и категории; экран шаблона с выбором 5/10 с и фото; пополнение; профиль; история. Вкладка «Фото» показана как «скоро».
- «Мой референс»: таблица `user_references`, до 3 фото на пользователя, сохранённое фото берётся как вход нового видео. API: `GET/POST /api/references`, `DELETE /api/references/:id`, `GET /api/references/:id/image`.
- Пакеты пополнения: 250, 500 (+25), 1000 (+100), 2500 (+375) звёзд; старые `starter`, `basic`, `pro` выключены сидом.
- Не сделано: свои название и логотип, промокоды, фото-генерация, модерация фото, очистка по сроку.

## Проверено (2026-12-02)

- `pnpm check`: lint, typecheck, 16 тестов, build — OK. `pnpm format:check` — OK.
- `docker compose up -d --build`:
  - Все сервисы healthy, migrate завершился с exit 0.
  - `/api/health` и `/api/ready` отвечают 200, `/` отдаёт mini-app, `/ready` worker'а — OK.
  - SIGTERM → корректное завершение api и worker с кодом 0.
- Ограничения ledger проверены вручную в psql:
  - Сбалансированная транзакция проходит.
  - Транзакции с 1 записью, без записей и с Σ DEBIT ≠ Σ CREDIT отклоняются на COMMIT.
  - UPDATE, DELETE и TRUNCATE отклоняются.
  - CHECK-ограничения на `wallet_accounts` и `topup_packages` срабатывают.
- Seed идемпотентен: второй запуск не дублирует данные.

## Не сделано / ограничения

- Telegram (бот, `initData`, webhook), Stars, wallet-операции, генерации, R2, админка — Phase 3+.
- Нет автоматических интеграционных тестов против реального Postgres: ограничения ledger проверены вручную. Тесты появятся вместе с wallet-сервисом (Phase 4).
- HTTPS через Caddy не проверялся: локально используется `:80`. Для prod нужен `CADDY_SITE_ADDRESS=<домен>`.
- Prisma 7, BullMQ 6, ioredis 6, Vite 8 — свежие мажорные версии. Базовые сценарии проверены, но API может меняться.
- Цены из `PROVIDERS_RESEARCH.md` надо перепроверить перед включением модели (статус ACTIVE).

## Дополнение 2026-12-03 (CI, тесты ledger, ADR-0008/0009)

Добавлено:

- `.github/workflows/ci.yml`: jobs `check`, `integration` (Postgres 16 + Redis, миграции, двойной seed), `schema-drift` (informational), `docker-build` (4 target'а).
- `packages/db/test/ledger.integration.test.ts` + `vitest.integration.config.ts`, скрипт `pnpm test:integration`: баланс на COMMIT, append-only, CHECK, идемпотентность ключа, инварианты `wallet_accounts`, 100 параллельных проводок.
- `infra/bench/ledger-hot-row/`: скрипты `pgbench` для замера горячей строки системного счёта.
- ADR-0008 (системные счета без `cached_*`, предложено), ADR-0009 (контракт Telegram webhook, предложено).
- `docs/LAUNCH_GUIDE.md`: шаги до запуска (BotFather, webhook, Stars, провайдер, модерация, эксплуатация).

Проверено (Postgres 16.15, ваши миграции `init` + `ledger_constraints`, вручную через psql):

- Поведение всех ограничений, на которые рассчитаны тесты: сбалансированная транзакция проходит; 1 запись, 0 записей и дисбаланс отклоняются на COMMIT; `amount = 0` отклоняется CHECK; UPDATE/DELETE/TRUNCATE отклоняются; USER-счёт без `user_id`, второй счёт с тем же `system_code` и отрицательный `cached_available` у USER отклоняются.
- Замер горячей строки (см. ADR-0008): при 64 клиентах 230 tps / 279 мс с кэшем на системном счёте против 1978 tps / 32 мс без него.
- Синтаксис TypeScript и YAML (транспиляция, `prettier`).

**Не проверено:**

- TypeScript-тесты и `pnpm check` не запускались: в среде, где они готовились, нет `node_modules` и доступа к пакетному реестру. Первый прогон выполнить локально (`pnpm test:integration` на пустой БД) и в CI.
- Workflow `ci.yml` ещё не запускался на GitHub. Команда `prisma migrate diff` для drift может показывать ручные объекты (триггеры, CHECK, частичный индекс, ADR-0007) как расхождение, поэтому job пока informational.
- Утверждения тестов о повторном использовании `idempotency_key` и о `$transaction` с отложенным триггером опираются на поведение Prisma 7 + `adapter-pg`; проверьте на первом запуске.

### Первый прогон CI (2026-12-04, PR feat/ci-ledger-tests-adrs)

- Зелёные: `check` (lint, typecheck, unit, build, format), сборка образов `api`, `worker`, `migrate`, `mini-app`.
- В `integration` прошли реальные миграции (`init` + `ledger_constraints`) и идемпотентный двойной seed на чистом Postgres.
- Упал запуск тестов: `Class extends value [object Module]` при загрузке `pg` из-за `resolve.conditions` в конфиге Vitest. Исправлено: у `vitest.integration.config.ts` убраны переопределения резолвера.
- `schema-drift`: Prisma 7 требует `datasource.shadowDatabaseUrl` для `--from-migrations`. Добавлено (`SHADOW_DATABASE_URL`, только для этой проверки).
- CI переведён на Postgres 17 (как в `docker-compose.yml`).
- Результат повторного прогона записать сюда после проверки.

## Phase 3a — безопасное ядро Telegram (2026-12-04, ветка `feat/phase3a-telegram-auth`)

Добавлено:

- `packages/telegram`: `validateInitData` (HMAC `WebAppData`, `auth_date`, проверка подписи до разбора `user`; допускает `signature` и в строке, и вне её, так как документация для HMAC-метода не уточняет), `verifyWebhookSecret` (константное время, fail-closed).
- `apps/api`: модули `auth` (`POST /api/auth/telegram`, `POST /api/consent`, заголовок `Authorization: tma <initData>`) и `telegram` (`POST /api/telegram/webhook`, дедупликация по `update_id` в `webhook_events`); порты `AuthStore` и `WebhookEventStore` с реализацией на Prisma. Без `TELEGRAM_BOT_TOKEN` / `TELEGRAM_WEBHOOK_SECRET` маршруты отвечают 503.
- `packages/contracts`: `consent.ts` (схема запроса, версии документов — **заглушки**).
- `docs/SETUP.md` §5: BotFather, переменные окружения, ручная проверка webhook, `setWebhook`.
- Интеграционные тесты хранилищ (`apps/api/src/modules/auth/prisma-store.integration.test.ts`): регистрация, идемпотентность, 20 параллельных первых входов, согласие, конкурентный `claim` события.
- `vitest.config.ts` исключает `*.integration.test.ts`; `vitest.integration.config.ts` берёт алиас `@avp/db` на исходники.

Проверено:

- 13 unit-тестов `packages/telegram` прошли (в среде без `node_modules`, через минимальную замену `vitest`), включая known-answer вектор, посчитанный независимой реализацией на Python.
- Синтаксис всех новых файлов и `prettier --check`.

**Не проверено:** `pnpm check` и тесты `apps/api` (нужны зависимости), интеграционные тесты хранилищ, типы Prisma в `prisma-store.ts`. `pnpm-lock.yaml` дополнен вручную одной workspace-ссылкой (`@avp/telegram` в `apps/api`); если `pnpm install --frozen-lockfile` в CI пожалуется, выполнить `pnpm install` локально и закоммитить lockfile.

**Не сделано в 3a:** обработчики бота (grammY), Mini App, тексты Terms/Privacy, rate limit.
