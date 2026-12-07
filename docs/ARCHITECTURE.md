# ARCHITECTURE — AI Video Platform

Статус: Phase 1 (утверждено для MVP). Связанные документы: `DATABASE_SCHEMA.md`, `ER_DIAGRAM.md`, `WALLET_SPECIFICATION.md`, `PROVIDER_ADAPTERS.md`, `PRICING_ENGINE.md`, `SECURITY.md`, `adr/`.

## 1. Продуктовые требования (сжатая версия ТЗ §0–1, §14)

- Пользователь в Telegram Mini App загружает фото, выбирает модель (Kling через fal.ai), видит **точную цену в Credits**, подтверждает, получает mp4 в чат бота.
- Пополнение Wallet — только Telegram Stars (`XTR`). 1 Credit = 1 XTR (MVP).
- Владелец видит фактическую стоимость провайдера и прибыль по каждой генерации/модели.
- Интерфейс — русский язык. Без реальных платных вызовов, пока владелец явно не разрешит.
- Нефункциональные: идемпотентность всех финансовых операций, отсутствие двойного списания, приватное хранилище, восстановление после сбоя worker/провайдера без потери денег пользователя.

## 2. Системный контекст

```mermaid
flowchart LR
  user([Пользователь Telegram])
  owner([Владелец / Admin])
  subgraph TG[Telegram]
    botapi[Bot API]
    webapp[Mini App WebView]
  end
  subgraph VPS[VPS · Docker Compose]
    caddy[Caddy · TLS]
    mini[mini-app · static Vue]
    api[api · Fastify\nREST + Telegram webhook\n+ provider webhooks]
    worker[worker · BullMQ]
    pg[(PostgreSQL)]
    redis[(Redis)]
  end
  fal[fal.ai Queue API\nKling / Veo]
  r2[(Cloudflare R2\nприватный bucket)]

  user --> webapp --> caddy
  user <--> botapi
  botapi -- updates webhook --> caddy
  caddy --> mini
  caddy --> api
  api --> pg
  api --> redis
  worker --> pg
  worker --> redis
  worker -- submit / poll --> fal
  fal -- webhook ED25519 --> caddy
  api --> r2
  worker --> r2
  worker -- sendVideo --> botapi
  owner --> webapp
```

## 3. Компоненты и процессы

Модульный монолит (ТЗ §6.4) с двумя процессами из одного monorepo:

| Процесс | Пакет | Ответственность |
|---|---|---|
| `api` | `apps/api` | HTTP API Mini App, Telegram webhook (grammY handlers из `apps/bot`), provider webhooks, health/ready. Только **принимает** события и ставит jobs; долгой работы не делает. |
| `worker` | `apps/worker` | BullMQ-обработчики: submit к провайдеру, polling, скачивание результата → R2, доставка в Telegram, capture/release, retention cleanup, сверки. |
| `mini-app` | `apps/mini-app` | Статический Vue 3 SPA; Admin — защищённые маршруты внутри того же SPA на MVP. |
| `bot` | `apps/bot` | Библиотека grammY-обработчиков, монтируется в `api` (один webhook endpoint). Отдельный процесс не нужен. |

Пакеты (`packages/*`) — переиспользуемые домены без зависимостей от HTTP:

| Пакет | Содержимое |
|---|---|
| `config` | Zod-схема переменных окружения, `loadConfig()` (fail-fast) |
| `observability` | pino-логгер, redaction, request/correlation ID |
| `db` | Prisma schema, миграции, клиент, seed |
| `queue` | Имена очередей, типы payload, фабрики BullMQ Queue/Worker, общие опции ретраев |
| `contracts` | Zod-схемы API (request/response), общие enum |
| `providers` | `VideoProviderAdapter` + реализации (`mock`, `fal-kling-*`), JWKS-проверка webhook |
| `pricing` | Quote engine (чистые функции, целочисленная арифметика) |
| `wallet` | Ledger posting rules, reserve/capture/release (Phase 4) |
| `telegram` | Проверка `initData`, Stars helpers (Phase 3–4) |

Логические модули ТЗ §6.2 отображаются на Fastify-плагины внутри `apps/api/src/modules/*` (auth, users, wallet, payments, pricing, models, generations, assets, moderation, notifications, admin, audit, support) — см. ADR-0001.

## 4. Основные потоки

### 4.1 Аутентификация Mini App

```mermaid
sequenceDiagram
  participant MA as Mini App
  participant API as api
  participant DB as PostgreSQL
  MA->>API: POST /api/auth/telegram {initData (raw)}
  API->>API: HMAC-SHA256 проверка, auth_date ≤ 24 ч
  API->>DB: upsert users + telegram_accounts
  API-->>MA: короткоживущий session token (≤ 1 ч) + требуется ли consent
  MA->>API: Authorization: Bearer <token> на последующие запросы
```

### 4.2 Пополнение Stars

```mermaid
sequenceDiagram
  participant MA as Mini App
  participant API as api
  participant TG as Telegram Bot API
  participant DB as PostgreSQL
  MA->>API: POST /api/wallet/topups {packageId}
  API->>DB: payment_orders(CREATED, invoice_payload=uuid)
  API->>TG: createInvoiceLink(currency=XTR, provider_token="")
  API-->>MA: invoice link → WebApp.openInvoice
  TG->>API: update pre_checkout_query
  API->>DB: проверить order/пакет/пользователя (быстро)
  API->>TG: answerPreCheckoutQuery(ok) ≤ 10 c
  TG->>API: update message.successful_payment
  API->>DB: payment_events (unique update_id) — дубликат → 200 и выход
  API->>DB: TX: order PAID + charge_id (unique) + ledger TOPUP (idempotency_key=topup:<charge_id>)
  API-->>TG: 200
```

### 4.3 Генерация image-to-video

```mermaid
sequenceDiagram
  participant MA as Mini App
  participant API as api
  participant DB as PostgreSQL
  participant Q as BullMQ
  participant W as worker
  participant P as fal.ai
  participant R2 as R2
  participant TG as Telegram
  MA->>API: POST /api/assets/upload-url → presigned PUT
  MA->>R2: PUT фото
  MA->>API: POST /api/assets/complete (проверка MIME/размеров)
  MA->>API: POST /api/generations/quote {model, settings, assetId}
  API->>DB: generation_quotes (цена, pricing_version, expires_at)
  MA->>API: POST /api/generations {quoteId} + Idempotency-Key
  API->>DB: TX: generation_requests(RESERVED) + wallet_holds + ledger HOLD
  API->>Q: add generation.submit (jobId=generationId)
  Q->>W: generation.submit
  W->>R2: presigned GET для фото (короткий TTL)
  W->>P: POST queue.fal.run/{endpoint}?fal_webhook=...
  W->>DB: provider_jobs(SUBMITTED, request_id) ; generation SUBMITTED
  W->>Q: add generation.poll (delay, backoff)
  P-->>API: webhook (ED25519) → webhook_events (unique) → Q generation.finalize
  Q->>W: generation.finalize (или poll обнаружил COMPLETED)
  W->>P: скачать mp4 по video.url
  W->>R2: PUT outputs/…mp4
  W->>DB: TX: generation SUCCEEDED + ledger CAPTURE + provider_usage_events
  W->>TG: sendVideo (≤ 50 MB) или ссылка на signed URL
```

Ошибочный путь: `FAILED`/`TIMED_OUT` у провайдера → TX ledger RELEASE + generation `FAILED`/`TIMED_OUT` → уведомление пользователя. Неоднозначные случаи (провайдер вернул успех, но файл не скачать) → `REVIEW_REQUIRED`, hold остаётся до решения (см. `WALLET_SPECIFICATION.md` §6).

## 5. Машины состояний

### 5.1 `generation_requests.status` (пользовательский заказ)

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> QUOTED
  QUOTED --> AWAITING_CONFIRMATION
  AWAITING_CONFIRMATION --> RESERVED: hold создан
  AWAITING_CONFIRMATION --> CANCELLED
  RESERVED --> QUEUED
  RESERVED --> REVIEW_REQUIRED: модерация
  REVIEW_REQUIRED --> QUEUED: одобрено
  REVIEW_REQUIRED --> CANCELLED: отклонено (release)
  QUEUED --> SUBMITTED
  SUBMITTED --> PROCESSING
  PROCESSING --> SUCCEEDED: capture
  SUBMITTED --> FAILED
  PROCESSING --> FAILED: release
  PROCESSING --> TIMED_OUT: release
  SUCCEEDED --> REFUND_PENDING: жалоба/поддержка
  REFUND_PENDING --> REFUNDED
  QUEUED --> CANCELLED
```

Переходы проверяются в одном месте (`packages/contracts` → `GENERATION_TRANSITIONS`), запись — через `UPDATE … WHERE status = <ожидаемый>` (оптимистичная блокировка), чтобы гонки webhook/polling не приводили к двойной финализации.

### 5.2 `provider_jobs.status` (отдельно, ТЗ §9)

`PENDING → SUBMITTED → IN_QUEUE → IN_PROGRESS → COMPLETED | FAILED | CANCELLED | EXPIRED`; `provider_status` хранит сырой статус провайдера (`IN_QUEUE`, `IN_PROGRESS`, `COMPLETED`, `OK`, `ERROR`).

### 5.3 `payment_orders.status`

`CREATED → INVOICE_SENT → PRE_CHECKOUT_OK → PAID → (REFUND_PENDING → REFUNDED)`; `EXPIRED`, `FAILED`.

## 6. Очереди (BullMQ)

| Очередь | Job | Идемпотентность | Ретраи |
|---|---|---|---|
| `generation` | `submit`, `poll`, `finalize` | `jobId = <type>:<generationId>[:attempt]`; состояние в БД — источник истины | exponential, 5 попыток; poll — до дедлайна генерации (по умолч. 20 мин) |
| `delivery` | `telegram.sendVideo`, `telegram.notify` | `jobId = deliver:<generationId>` | 5 попыток, учитывать `retry_after` от Telegram |
| `maintenance` | `retention.cleanup`, `wallet.reconcile`, `holds.expire` | repeatable jobs | — |

Redis: `maxmemory-policy noeviction` (обязательно для BullMQ), AOF включён.

## 7. Конфигурация и наблюдаемость

- Конфиг — только из env, валидируется Zod при старте; приложение падает при невалидном конфиге (`packages/config`).
- Логи — pino JSON в stdout; `x-request-id` принимается/генерируется и прокидывается в jobs (`correlationId`); redaction: `authorization`, `initData`, `*.token`, `*key*`, `prompt` (по умолчанию урезается).
- `GET /api/health` — liveness (процесс жив). `GET /api/ready` — readiness (Postgres `SELECT 1`, Redis `PING`), 503 при недоступности.
- Worker отдаёт собственный `/health` и `/ready` на внутреннем порту (для Docker healthcheck).
- Метрики/алерты ТЗ §12.3 — Phase 7–8 (Sentry, uptime monitor).

## 8. Развёртывание

Docker Compose (ADR-0005): `caddy` (единственный публичный, 80/443) → `mini-app` (статика) и `api`; `worker`, `postgres`, `redis` — только во внутренней сети. Миграции — отдельный one-shot сервис `migrate` (`prisma migrate deploy`) перед стартом `api`/`worker`.

## 9. Решения (ADR)

| ADR | Решение |
|---|---|
| [0001](adr/0001-backend-framework.md) | Fastify + Zod, модульный монолит на плагинах (не NestJS) |
| [0002](adr/0002-monorepo-tooling.md) | pnpm workspaces + TypeScript project references, без Turborepo |
| [0003](adr/0003-ledger-double-entry.md) | Append-only двойная запись, холды, целые числа |
| [0004](adr/0004-queue-webhook-polling.md) | BullMQ; webhook + polling fallback; БД — источник истины |
| [0005](adr/0005-reverse-proxy-caddy.md) | Caddy вместо Nginx |
| [0006](adr/0006-provider-gateway-fal.md) | fal.ai как gateway MVP; mock-провайдер до разрешения на платные вызовы |
| [0007](adr/0007-prisma-raw-sql-constraints.md) | Prisma + raw SQL для триггеров/частичных индексов/CHECK |
| [0008](adr/0008-system-account-hot-rows.md) | Предложено: без `cached_*` на SYSTEM-счетах (горячая строка) |
| [0009](adr/0009-telegram-webhook-contract.md) | Предложено: контракт Telegram webhook (sync/async, идемпотентность) |
| [0010](adr/0010-bot-api-client-without-grammy.md) | Клиент Bot API на `fetch` без grammY (отклонение от ADR-0001) |
| [0011](adr/0011-stars-topup-flow.md) | Пополнение через Stars: счёт, pre-checkout, идемпотентное зачисление |
| [0012](adr/0012-generation-lifecycle.md) | Жизненный цикл генерации: hold → provider → capture/release, mock-провайдер, локальное хранилище |
| [0013](adr/0013-template-catalogue.md) | Каталог шаблонов на эффектах Kling: цена от модели `effects`, создание по `templateSlug` |
| [0014](adr/0014-storefront-references-packs.md) | Витрина Mini App, «Мой референс» (до 3 фото), пакеты 250/500/1000/2500 |
