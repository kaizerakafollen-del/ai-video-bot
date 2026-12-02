# SETUP — локальный запуск

Проверено 2026-12-02 на macOS arm64: Node 22.23, pnpm 12.14, Docker 29.4, Compose v5.1.

## Требования

- Node.js 22 (`.nvmrc`), pnpm 12 (`corepack enable` или `npm i -g pnpm@12`).
- Docker Desktop / Docker Engine с Compose v2+.

## 1. Конфигурация

```bash
cp .env.example .env
```

- Задайте `POSTGRES_PASSWORD` и тот же пароль в `DATABASE_URL`.
- Если на хосте уже заняты 5432/6379/80, поменяйте `POSTGRES_HOST_PORT`, `REDIS_HOST_PORT`, `HTTP_PORT` (и порт в `DATABASE_URL`).
- `PROVIDER_MODE=mock` по умолчанию. Платные вызовы fal.ai невозможны без `ALLOW_PAID_PROVIDER_CALLS=true` и `FAL_KEY`.

Конфиг валидируется при старте (`packages/config`). При ошибке процесс завершается, а в сообщении перечисляются имена переменных, значения не выводятся.

## 2. Весь стек в Docker

```bash
docker compose up -d --build
docker compose ps                       # migrate: Exited (0), остальные Up/healthy
curl http://localhost/api/health        # liveness
curl http://localhost/api/ready         # Postgres + Redis
open http://localhost/                  # mini-app
```

Сервисы:

- `postgres`, `redis` — порты только на 127.0.0.1.
- `migrate` — разовый `prisma migrate deploy`; api и worker стартуют после его успешного завершения.
- `api` (:3000).
- `worker` (health на :3001 внутри сети).
- `mini-app` (статический Caddy).
- `caddy` — edge proxy: `/api/*` → api, остальное → mini-app.

## 3. Разработка на хосте

```bash
pnpm install
docker compose up -d postgres redis
pnpm db:migrate:deploy
pnpm --filter @avp/db run seed           # пакеты пополнения, провайдеры, Kling 2.5 (DRAFT)
pnpm dev:api                             # http://localhost:3000/api/health
pnpm dev:worker
pnpm dev:mini-app                        # http://localhost:5173 (проксирует /api → :3000)
```

`prisma.config.ts` подхватывает корневой `.env`, если `DATABASE_URL` не задан в окружении.

## 4. Проверки

```bash
pnpm check            # lint + typecheck + test + build
pnpm format:check
pnpm db:migrate:status
```

## 5. Сброс

```bash
docker compose down -v   # удаляет тома (БД и Redis)
```

Ledger append-only: даже `TRUNCATE wallet_entries` запрещён триггером. Для dev-сброса используйте `down -v`.
