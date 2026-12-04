# AI Video Platform

Telegram Bot + Mini App для генерации видео из фото (Kling через fal.ai). Оплата — внутренние кредиты, которые пополняются через Telegram Stars.

> Статус: **Phase 0–2 (фундамент)**. Бота, платежей и реальных генераций пока нет. Подробности — в [CURRENT_STATE.md](CURRENT_STATE.md).

## Быстрый старт

```bash
cp .env.example .env              # задайте POSTGRES_PASSWORD
pnpm install
docker compose up -d --build      # postgres, redis, migrate, api, worker, mini-app, caddy
curl http://localhost/api/ready   # {"status":"ready",...}
```

Полная инструкция, включая локальную разработку без Docker: [docs/SETUP.md](docs/SETUP.md).

## Структура

| Путь | Назначение |
|---|---|
| `apps/api` | Fastify REST API: `/api/health`, `/api/ready` |
| `apps/worker` | BullMQ workers: generation, delivery, maintenance |
| `apps/mini-app` | Vue 3 + Vite Telegram Mini App (пока заготовка) |
| `apps/bot`, `apps/admin` | Заготовки (Phase 3+) |
| `packages/db` | Prisma schema, миграции (+ SQL-ограничения ledger), seed |
| `packages/config` | Валидация env (Zod), fail-fast |
| `packages/observability` | pino logger, redaction, request-id |
| `packages/contracts` | Zod-схемы, state machine генерации |
| `packages/queue` | Очереди BullMQ, job IDs, опции |
| `packages/pricing` | Целочисленный расчёт цены в кредитах |
| `packages/providers`, `wallet`, `telegram` | Типы и константы (реализация — Phase 3+) |
| `infra/` | Dockerfile, Caddy |
| `docs/` | ТЗ, исследования, архитектура, ADR |

## Команды

```bash
pnpm check              # lint + typecheck + test + build
pnpm test:integration   # ограничения ledger против реального Postgres (нужен DATABASE_URL)
pnpm db:migrate:deploy  # применить миграции
pnpm --filter @avp/db run seed
pnpm dev:api | dev:worker | dev:mini-app
```

## Документация

- ТЗ: [docs/TZ.md](docs/TZ.md)
- Архитектура: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), решения — [docs/adr/](docs/adr/)
- Кошелёк и ledger: [docs/WALLET_SPECIFICATION.md](docs/WALLET_SPECIFICATION.md)
- Схема БД: [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md), [docs/ER_DIAGRAM.md](docs/ER_DIAGRAM.md)
- Провайдеры и цены: [docs/PROVIDERS_RESEARCH.md](docs/PROVIDERS_RESEARCH.md), [docs/UNIT_ECONOMICS.md](docs/UNIT_ECONOMICS.md)
- Безопасность: [docs/SECURITY.md](docs/SECURITY.md); compliance — [docs/COMPLIANCE_CHECKLIST.md](docs/COMPLIANCE_CHECKLIST.md)
- Запуск для пользователей (BotFather, webhook, Stars, провайдер): [docs/LAUNCH_GUIDE.md](docs/LAUNCH_GUIDE.md)
- Для AI-агентов: [AGENTS.md](AGENTS.md)
