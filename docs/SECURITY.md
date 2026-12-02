# SECURITY — модель угроз и меры

Статус: Phase 1. Методика — STRIDE по основным границам доверия. Реализация мер — по фазам, указанным в таблицах.

## 1. Активы

| Актив | Ценность |
|---|---|
| Баланс Credits / ledger | Прямые деньги; двойное начисление или списание = финансовый ущерб |
| `FAL_KEY` и ключи провайдеров | Неограниченные расходы за наш счёт |
| `TELEGRAM_BOT_TOKEN` | Полный контроль бота, подделка `initData`, выплаты refund |
| Фото пользователей (часто лица) | Персональные данные, риск deepfake-злоупотреблений |
| Сгенерированные видео | Персональные данные, контент-риски |
| R2 / БД credentials, бэкапы | Полный доступ к данным |

## 2. Границы доверия

```mermaid
flowchart LR
  subgraph Untrusted
    U[Mini App / клиент]
    TGU[Telegram updates]
    PW[Provider webhooks]
  end
  subgraph Edge
    C[Caddy TLS]
  end
  subgraph Trusted[Внутренняя сеть Docker]
    API
    W[worker]
    PG[(Postgres)]
    R[(Redis)]
  end
  U --> C --> API
  TGU --> C
  PW --> C
  API --> PG & R
  W --> PG & R
```

## 3. STRIDE

| # | Угроза | Вектор | Мера | Фаза |
|---|---|---|---|---|
| S1 | Подмена пользователя | Поддельный/чужой `initData`, `initDataUnsafe` | HMAC-проверка raw `initData` на сервере, `auth_date` ≤ 24 ч, constant-time сравнение; короткая сессия (≤ 1 ч, подписанный токен) | 3 |
| S2 | Поддельный Telegram webhook | Прямой POST на `/api/webhooks/telegram` | `secret_token` в `setWebhook` + проверка заголовка `X-Telegram-Bot-Api-Secret-Token` (constant-time); неизвестный путь | 3 |
| S3 | Поддельный provider webhook → бесплатный capture/результат | POST на `/api/webhooks/providers/fal` | ED25519 по JWKS, ±300 с, `user_id` нашего аккаунта, дедупликация `webhook_events`; результат всё равно перечитывается через API провайдера (`getResult`) | 5 |
| T1 | Изменение баланса в обход ledger | Баг/SQL-инъекция/ручной UPDATE | Append-only триггеры, deferred-проверка двойной записи, CHECK ≥ 0; доступ к БД только из внутренней сети; Prisma параметризует запросы | 2 (БД), 4 |
| T2 | Изменение цены между quote и reserve | Клиент шлёт свою цену | Цена берётся только из `generation_quotes` по id + владелец + срок; параметры генерации — из quote | 4 |
| T3 | Подмена загруженного файла | Перезапись по presigned URL | Ключ объекта = `uploads/<userId>/<uuid>`, presigned PUT на конкретный ключ с `Content-Type` и `Content-Length`, TTL 5 мин; checksum на `complete` | 5 |
| R1 | Отказ от операции | «Я не пополнял / не тратил» | Ledger + `payment_events` + `admin_audit_logs` (append-only), хранение `telegram_payment_charge_id` | 4, 7 |
| I1 | Утечка фото/видео | Публичный bucket, долгие ссылки, логи | Приватный R2, signed URL ≤ 15 мин, retention-очистка, не логировать URL/prompt/initData (pino redact) | 2 (логи), 5 |
| I2 | Утечка секретов | Git, логи, образы, фронтенд | Только `.env` (в Git — `.env.example`), `.dockerignore`, redact; ключи не уходят в `mini-app` (только `VITE_*` публичные) | 2 |
| I3 | IDOR | Чужой `generationId`/`assetId` | Все запросы фильтруются по `user_id` из сессии; UUID v4 | 3–5 |
| D1 | Исчерпание бюджета провайдера | Массовые генерации, ботофермы | Rate limit (user/IP/model), дневной лимит трат, минимальный баланс, алерт по расходу, `ALLOW_PAID_PROVIDER_CALLS` | 4–5, 7 |
| D2 | DoS API / загрузками | Большие файлы, decompression bomb | Лимиты размера на presign, проверка размеров/пикселей (≤ 40 MP) до передачи провайдеру, body limit Fastify, таймауты | 2, 5 |
| D3 | Переполнение очереди / Redis | Поток jobs | Лимит активных генераций на пользователя, `noeviction` + мониторинг памяти, ретраи с лимитом | 2, 5 |
| E1 | Повышение привилегий до Admin | Подмена роли в токене / клиенте | Роль только из БД; admin-маршруты проверяют `users.role` на сервере; аудит всех admin-действий | 7 |
| E2 | SSRF через URL от клиента | Передать произвольный URL провайдеру/скачиванию | Клиент никогда не передаёт URL — только `assetId`; скачивание результата только с allowlist-хостов провайдера (`*.fal.media`, `v3.fal.media` 🟡 уточнить) | 5 |
| E3 | Prompt-инъекция / запрещённый контент | Промпт и фото | Стоп-лист, safety checker провайдера, `REVIEW_REQUIRED`, блокировка пользователей | 5, 9 |

## 4. Финансовые инварианты (проверяются тестами Phase 4 и сверкой)

1. Одно `successful_payment` → ровно одно начисление.
2. Один `generation_id` → не более одного `HOLD`, не более одного `CAPTURE` или `RELEASE`.
3. `cached_available ≥ 0`, `cached_reserved ≥ 0` для пользователей.
4. Σ всех entries = 0.
5. Провайдер не вызывается без `ACTIVE` hold.

## 5. Операционная безопасность

- Docker: публикуется только Caddy (80/443); Postgres/Redis без портов наружу (в dev — только `127.0.0.1`).
- Контейнеры приложений — non-root пользователь, read-only где возможно.
- SSH: только ключи, отключить пароль, fail2ban/ufw (Phase 11).
- 2FA на аккаунтах Telegram (владелец бота), fal.ai, Cloudflare, хостинга.
- Ротация ключей: `FAL_KEY`, bot token (через BotFather `/revoke`) — процедура в `OPERATIONS.md` (Phase 11).
- Бэкапы шифруются (age/gpg) до загрузки в R2.

## 6. Реагирование на инциденты

1. Утечка ключа провайдера → отозвать ключ в панели fal, `PROVIDER_MODE=mock`/выключить модели, проверить расходы.
2. Утечка bot token → `/revoke` в BotFather, новый `secret_token` webhook.
3. Утечка персональных данных → оценка, уведомление пользователей и Telegram (Bot Developer Terms §4), запись в журнал инцидентов.
4. Расхождение ledger → заморозка затронутых счетов (`FROZEN`), без автоисправлений, разбор по `admin_audit_logs`.
