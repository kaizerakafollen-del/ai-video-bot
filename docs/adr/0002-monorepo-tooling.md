# ADR-0002: Monorepo — pnpm workspaces + TypeScript, без Turborepo/Nx

- Статус: Принято
- Дата: 2026-12-02

## Контекст

ТЗ §6.1/§7 требует pnpm monorepo: `apps/*`, `packages/*`. Нужны быстрые локальные проверки и простой CI.

## Решение

- **pnpm workspaces** (`pnpm-workspace.yaml`), протокол `workspace:*` для внутренних пакетов.
- Внутренние пакеты — **ESM, TypeScript**, собираются `tsc -b` в `dist/` (композитные проекты, `tsconfig.base.json`). Экспорт через `exports` в `package.json`.
- Оркестрация задач — `pnpm -r --filter … run <task>` (топологический порядок встроен). Turborepo/Nx не используются, пока сборка < ~1 мин.
- Единые инструменты в корне: ESLint 10 (flat config) + typescript-eslint, Prettier, Vitest.
- Node 22 LTS (`engines`, `.nvmrc`), версия pnpm фиксируется в `packageManager`.
- TypeScript **6.0.x** (а не 7.x): typescript-eslint поддерживает `<6.1`.

## Последствия

- (+) Минимум инструментов; Docker-образы собираются через `pnpm deploy --filter <app> --prod`.
- (−) Нет удалённого кэша сборки. Пересмотр — при росте времени CI.
