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

## 5. Telegram (Phase 3a)

Бот создаётся в [@BotFather](https://t.me/BotFather): `/newbot` → имя → username (оканчивается на `bot`) → токен. Для разработки заведите **отдельного приватного тестового бота**; боевой бот и его токен позже. Пошаговый план запуска: [LAUNCH_GUIDE.md](LAUNCH_GUIDE.md).

Токен и секрет webhook — только в `.env` (в Git не попадают, ни в чат, ни в логи):

```bash
TELEGRAM_BOT_TOKEN=<токен от BotFather>
TELEGRAM_WEBHOOK_SECRET=<случайная строка 32+ символов, например: openssl rand -hex 32>
```

Без этих переменных `api` запускается, но `/api/auth/telegram`, `/api/consent` и `/api/telegram/webhook` отвечают 503 (в логе при старте будет предупреждение).

### Что работает (Phase 3a)

- `POST /api/telegram/webhook`: проверка заголовка `X-Telegram-Bot-Api-Secret-Token`, дедупликация по `update_id` в `webhook_events`, передача апдейта обработчику (дальше апдейт передаётся боту; без `TELEGRAM_BOT_TOKEN` апдейты только записываются). Ответ всегда 200 для принятого апдейта.
- `POST /api/auth/telegram`: заголовок `Authorization: tma <initData>`, проверка HMAC и `auth_date` (24 часа), регистрация пользователя, USER-кошелька, ответ с признаком «нужно согласие».
- `POST /api/consent`: запись согласия с условиями (`user_consents`), только для актуальных версий документов (`CURRENT_TERMS_VERSION`, `CURRENT_PRIVACY_VERSION` в `packages/contracts`, пока заглушки).

### Бот и Mini App (Phase 3b)

Telegram принимает только публичный **HTTPS**-адрес. Локально поднимите туннель на порт Caddy (80), например `cloudflared tunnel --url http://localhost:80`, и впишите выданный адрес в `.env`:

```bash
PUBLIC_BASE_URL=https://<адрес-туннеля>
```

Перезапустите `api` (`docker compose up -d api`), затем один раз настройте бота на стороне Telegram (webhook с секретом, команды, кнопка меню):

```bash
set -a; source .env; set +a
pnpm --filter @avp/bot run telegram:setup
```

Команду можно повторять, токен она не печатает. После этого отправьте боту `/start`: придёт приветствие с кнопкой «Открыть приложение». В Mini App при первом входе показывается экран согласия; после принятия — баланс и пакеты пополнения. Если адрес туннеля сменился, повторите `PUBLIC_BASE_URL` и `telegram:setup`.

### Проверка webhook вручную

```bash
curl -i -X POST http://localhost/api/telegram/webhook \
  -H 'content-type: application/json' \
  -H "x-telegram-bot-api-secret-token: $TELEGRAM_WEBHOOK_SECRET" \
  -d '{"update_id": 1, "message": {"text": "/start"}}'
# 200 {"ok":true}; повтор того же update_id → {"ok":true,"duplicate":true}; без заголовка → 401
```

### Регистрация webhook у Telegram

Нужен публичный HTTPS-адрес. Для локальной разработки используйте туннель (например, `cloudflared tunnel --url http://localhost:80`) или тестовый домен с `CADDY_SITE_ADDRESS`. Затем один раз:

```bash
curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  --data-urlencode "url=https://<ваш-адрес>/api/telegram/webhook" \
  --data-urlencode "secret_token=$TELEGRAM_WEBHOOK_SECRET" \
  --data-urlencode 'allowed_updates=["message","callback_query","pre_checkout_query"]'
curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getWebhookInfo"   # last_error_message должно быть пустым
```

Не вставляйте токен в историю shell на общих машинах и не публикуйте вывод `getWebhookInfo` с URL туннеля.

## 6. Сброс

```bash
docker compose down -v   # удаляет тома (БД и Redis)
```

Ledger append-only: даже `TRUNCATE wallet_entries` запрещён триггером. Для dev-сброса используйте `down -v`.

### Пополнение Stars (Phase 4)

1. Пересоберите и перезапустите `api` (`docker compose up -d --build`), затем **заново** выполните `telegram:setup`: список разрешённых апдейтов теперь содержит `pre_checkout_query`.
2. В Mini App выберите пакет и оплатите. Stars — это реальная валюта Telegram: платите минимальным пакетом и проверьте, что баланс вырос. Тестовое окружение Telegram (отдельные тестовые серверы) позволяет пробовать платежи без реальных денег, но требует отдельного тестового бота и входа в тестовую среду.
3. Если кредиты не пришли: `docker compose logs api --tail 100` и таблица `payment_events` (`status`, `error`).
4. Дважды оплатить один и тот же счёт нельзя: повторная попытка отклоняется на `pre_checkout_query`.


### Платёж получен, а кредиты не пришли

Пользователь видит сообщение «зачисление задерживается» с ID платежа. Telegram повторно такой платёж не пришлёт, поэтому зачисление делается вручную тем же кодом, что и в webhook (повторный запуск ничего не удваивает):

```bash
# 1. найти заказ пользователя, у которого прошла проверка платежа
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select id, status, xtr_amount, created_at from payment_orders order by created_at desc limit 5;"'

# 2. зачислить (ID платежа берётся из сообщения бота)
set -a; source .env; set +a
pnpm --filter @avp/api run payments:recover -- --order <id заказа> --charge-id <ID платежа>
```

Ожидаемый результат: `{"status":"credited",…}`; `duplicate` значит, что платёж уже зачислен.

### Создание видео (Phase 5, mock-провайдер)

По умолчанию `PROVIDER_MODE=mock`: сети и расходов нет, «видео» — тестовый ролик.

1. `git pull`, затем `set -a; source .env; set +a`, `pnpm db:migrate:deploy` и **заново** `pnpm --filter @avp/db run seed` (seed добавляет модель `mock-i2v-v1` и цену: 100 кредитов за 5 с, 200 за 10 с).
2. `docker compose up -d --build`. Фото и видео лежат в томе `media` (`/data/media`), общем для `api` и `worker`.
3. В Mini App: выберите фото, длительность, нажмите «Создать». Кредиты резервируются сразу, готовое видео приходит в чат с ботом, кредиты списываются.
4. Проверка возврата: добавьте в описание `[fail]` — задача завершится ошибкой, кредиты вернутся на баланс, бот пришлёт сообщение.
5. Логи: `docker compose logs worker --tail 100`.

Реальный fal.ai: адаптера пока нет. Когда он появится, ключ кладётся **только** в локальный `.env` (`FAL_KEY=...`, `PROVIDER_MODE=fal`, `ALLOW_PAID_PROVIDER_CALLS=true`) и никогда не отправляется в чат или в git.

### Витрина и «Мой референс» (Phase 7)

1. После `git pull`: `pnpm install`, `pnpm db:generate`, `pnpm db:migrate:deploy` (таблица `user_references`, колонка `trending`), **заново** `pnpm --filter @avp/db run seed` (новые пакеты пополнения, тренды), затем `docker compose up -d --build`.
2. Старые пакеты 100/250/1000 выключаются сидом, вместо них 250/500/1000/2500 звёзд с бонусом.
3. Превью шаблонов: вертикальные кадры 3:4 в `apps/mini-app/public/previews/<slug>.jpg`.

### Каталог шаблонов (Phase 6)

1. После `git pull`: `pnpm db:migrate:deploy` (новая таблица `video_templates`) и **заново** `pnpm --filter @avp/db run seed` (20 шаблонов и модель `mock-effects-v1`), затем `docker compose up -d --build`.
2. В Mini App появится каталог с категориями. Выберите шаблон, загрузите фото: цена 215 кредитов (около 390 ₽) за 5 с, 430 за 10 с. Пока работает mock, результат — тестовый ролик.
3. Выключить шаблон: `update video_templates set enabled = false where slug = '...';`. Изменить цену: `pricing_formula` (`by_duration_credits`) активной версии цены модели `mock-effects-v1`; для реальной `kling-effects-v1.6-pro` — той же формулы неактивной версии (применится при включении).
4. Реальные платные вызовы выключены: модель `kling-effects-v1.6-pro` в статусе `DRAFT`, адаптера fal ещё нет (ADR-0013).

