# DATABASE_SCHEMA — PostgreSQL

Статус: Phase 1 (дизайн) → реализовано в Phase 2: `packages/db/prisma/schema.prisma` + `packages/db/prisma/migrations/`. Диаграмма — `ER_DIAGRAM.md`.

## 1. Общие правила (ТЗ §8)

- PK — `uuid` (`gen_random_uuid()` на стороне БД, работает и для raw SQL).
- Время — `timestamptz(3)`, всегда UTC.
- Деньги — только `bigint`: Credits/XTR — целые единицы; стоимость провайдера — USD **micros** (`*_usd_micros`, `amount_micros`). `numeric`/`float` для денег не используются.
- Все FK — `ON DELETE RESTRICT`: финансовые и аудиторские данные никогда не удаляются каскадно. Удаление пользователя — анонимизация (`users.status = DELETED`, `deleted_at`), удаление медиа — через `assets.status = DELETED` + удаление объекта в R2.
- Enum-ы — нативные PostgreSQL enum (Prisma `enum`).
- Имена таблиц/колонок — `snake_case` (Prisma-модели — `PascalCase`/`camelCase` через `@@map`/`@map`).

## 2. Таблицы

| Домен | Таблица | Ключевые ограничения |
|---|---|---|
| Пользователи | `users` | `role` (USER/SUPPORT/ADMIN), `status` |
| | `telegram_accounts` | `telegram_id` BIGINT UNIQUE, `user_id` UNIQUE |
| | `user_consents` | история согласий (версии terms/privacy), не перезаписывается |
| Кошелёк | `wallet_accounts` | `user_id` UNIQUE (NULL для системных), `system_code` UNIQUE; CHECK согласованности kind/user/system_code; CHECK `cached_* ≥ 0` для USER |
| | `wallet_transactions` | `idempotency_key` UNIQUE; **append-only** |
| | `wallet_entries` | `amount > 0`; **append-only**; deferred-проверка Σ DEBIT = Σ CREDIT и ≥ 2 записей на транзакцию |
| | `wallet_holds` | `generation_id` UNIQUE; `amount > 0`; CHECK согласованности статуса и дат |
| Платежи | `topup_packages` | UNIQUE(`code`, `version`); CHECK сумм > 0 |
| | `payment_orders` | `invoice_payload` UNIQUE; `telegram_payment_charge_id` UNIQUE (nullable) |
| | `payment_events` | UNIQUE(`source`, `event_id`) — дедупликация апдейтов |
| | `refunds` | CHECK: указан `payment_order_id` или `generation_id` |
| Провайдеры | `providers` | UNIQUE(`vendor_name`, `gateway_name`) |
| | `provider_credentials` | только `secret_ref` (например `env:FAL_KEY`) |
| | `ai_models` | `model_id` UNIQUE; `pricing_version_id` → текущая версия |
| | `model_capabilities` | 1:1 с моделью; массивы + `input_schema` JSON |
| | `model_pricing_versions` | UNIQUE(`model_id`, `version`); **частичный UNIQUE(`model_id`) WHERE `active`** |
| Медиа | `assets` | `storage_key` UNIQUE; индекс (`status`, `retention_until`) для очистки |
| Генерации | `generation_quotes` | `price_credits > 0` |
| | `generation_requests` | `quote_id` UNIQUE (quote принимается один раз); UNIQUE(`user_id`, `idempotency_key`) |
| | `generation_inputs` | UNIQUE(`generation_id`, `input_role`, `sort_order`) |
| | `provider_jobs` | UNIQUE(`generation_id`, `attempt`); `provider_task_id` UNIQUE |
| | `provider_usage_events` | UNIQUE(`provider_id`, `request_id`) |
| | `generation_outputs` | |
| | `webhook_events` | UNIQUE(`provider`, `event_key`) — дедупликация callback |
| Поддержка | `support_tickets` | |
| Аудит | `admin_audit_logs` | **append-only** |

Отклонения от списка ТЗ §8.1 (осознанные):
- `wallet_accounts`: вместо «один счёт на пользователя» — счета `USER` + системные (`STARS_FUNDING`, `GENERATION_REVENUE`, `PROMO`, `ADJUSTMENT`), чтобы двойная запись была полной (ADR-0003). Для пользователя по-прежнему ровно один счёт (`user_id` UNIQUE) с полями `cached_available`/`cached_reserved`.
- `wallet_entries`: добавлено поле `bucket` (`AVAILABLE`/`RESERVED`) — холд = перенос между бакетами одного счёта.
- `wallet_transactions.status` — пока единственное значение `POSTED`: отмена делается компенсирующей транзакцией, а не сменой статуса.
- `payment_orders.credits_amount` — фиксирует количество кредитов на момент заказа (пакет может смениться).
- `generation_requests`: добавлены `idempotency_key`, `deadline_at`, `error_message`; стоимость — в micros.
- `users.role` — для Admin/поддержки; `users.updated_at`.

## 3. Ограничения уровня БД (SQL-миграция `…_ledger_constraints`)

Prisma не умеет выражать эти правила, поэтому они в отдельной SQL-миграции:

1. `wallet_entries`, `wallet_transactions`, `admin_audit_logs` — триггер `BEFORE UPDATE OR DELETE` → `RAISE EXCEPTION` (append-only).
2. `wallet_entries` — `CONSTRAINT TRIGGER … DEFERRABLE INITIALLY DEFERRED`: на коммите для каждой затронутой транзакции Σ DEBIT = Σ CREDIT и записей ≥ 2.
3. CHECK: `wallet_entries.amount > 0`, `wallet_holds.amount > 0`, `topup_packages.xtr_amount > 0 AND credits_amount > 0 AND bonus_credits >= 0`, `payment_orders.xtr_amount > 0`, `generation_quotes.price_credits > 0`, `generation_requests.reserved_credits >= 0 AND captured_credits >= 0 AND captured_credits <= reserved_credits`.
4. CHECK `wallet_accounts`: `(kind = 'USER' AND user_id IS NOT NULL AND system_code IS NULL AND cached_available >= 0 AND cached_reserved >= 0) OR (kind = 'SYSTEM' AND user_id IS NULL AND system_code IS NOT NULL)`.
5. CHECK `wallet_holds`: `ACTIVE` ⇒ `captured_at` и `released_at` NULL; `CAPTURED` ⇒ `captured_at` NOT NULL; `RELEASED` ⇒ `released_at` NOT NULL.
6. Частичный уникальный индекс `model_pricing_versions(model_id) WHERE active`.
7. Начальные системные счета (4 строки `wallet_accounts kind=SYSTEM`) — создаются миграцией, т.к. без них ledger не работает.

## 4. Индексы под основные запросы

| Запрос | Индекс |
|---|---|
| История генераций пользователя | `generation_requests(user_id, created_at DESC)` |
| Поиск «зависших» генераций | `generation_requests(status, updated_at)`, `provider_jobs(status, updated_at)` |
| Истечение холдов | `wallet_holds(status, expires_at)` |
| Ledger пользователя | `wallet_transactions(user_id, created_at DESC)` |
| Баланс по бакету (сверка) | `wallet_entries(account_id, bucket)` |
| Очистка медиа по retention | `assets(status, retention_until)` |

## 5. Миграции

- Создание: `pnpm db:migrate:dev --name <name>` (локально, против compose Postgres).
- Применение: `pnpm db:migrate:deploy` (CI/production, сервис `migrate` в Compose).
- Миграции не редактируются после попадания в `main`; исправления — новой миграцией.
