# CURRENT_STATE

_Обновлено: 2026-12-02. Завершены Phase 0, 1 и 2._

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
