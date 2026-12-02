# AGENTS.md — правила для AI-агентов и контрибьюторов

Перед работой прочитайте [docs/TZ.md](docs/TZ.md) (особенно §16), [CURRENT_STATE.md](CURRENT_STATE.md) и [TODO.md](TODO.md). После завершения этапа обновите все три файла (§16 ТЗ).

## Жёсткие правила

- **Никаких платных запросов.** `PROVIDER_MODE=fal` требует `ALLOW_PAID_PROVIDER_CALLS=true` и `FAL_KEY`, иначе конфиг не загрузится. Включать только с явного разрешения владельца.
- **Секреты только в `.env`.** В Git коммитится только `.env.example`. В БД хранятся ссылки на секреты (`env:FAL_KEY`), а не сами ключи.
- **Деньги — только целые числа** (`BigInt` / `bigint`, кредиты и микродоллары), без float.
- **Ledger append-only.** `wallet_entries`, `wallet_transactions` и `admin_audit_logs` защищены триггерами. Исправления делаются компенсирующими транзакциями. Каждая транзакция должна быть сбалансирована (Σ DEBIT = Σ CREDIT, ≥ 2 записей), это проверяется на COMMIT.
- **Цены провайдеров** указываются с датой проверки и source URL. Не выдумывайте параметры API. Если документация и pricing page расходятся, остановитесь и зафиксируйте расхождение.
- Стек меняется только через ADR в `docs/adr/`.
- Асинхронная работа идёт через BullMQ с идемпотентными job ID, без `setTimeout`.

## Устройство репозитория

- pnpm workspaces, Node 22, TypeScript (strict, NodeNext, ESM). Пакеты называются `@avp/*`.
- Пакеты экспортируют условие `@avp/source` → `src/index.ts`, поэтому typecheck, тесты и `tsx` работают по исходникам без сборки. `tsconfig.build.json` собирает `dist` (условие выключено).
- Prisma 7 (`prisma-client` generator + `@prisma/adapter-pg`). Клиент генерируется в `packages/db/src/generated` (в `.gitignore`).
- Ограничения, которые Prisma не выражает, лежат в hand-written SQL-миграции `packages/db/prisma/migrations/*_ledger_constraints`. Меняете эти таблицы — синхронизируйте SQL.
- Новая миграция: `pnpm db:migrate:dev --name <имя>` (нужен Postgres). Если БД нет, используйте `prisma migrate diff --from-migrations ... --to-schema ... --script`.

## Проверки перед коммитом

```bash
pnpm check          # lint + typecheck + test + build
pnpm format:check
```

Коммиты — осмысленные, по фазам или темам. В коммиты не попадают `.env`, `dist`, generated.

## Известные особенности

- pnpm 12 блокирует слишком свежие версии пакетов (`minimumReleaseAge`). Не отключайте защиту, выбирайте предыдущий релиз.
- Build-скрипты зависимостей разрешаются в `pnpm-workspace.yaml` → `allowBuilds`.
- `CHECKPOINT_DISABLE=1` отключает телеметрию и уведомления Prisma.
