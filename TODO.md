# TODO

Порядок — по §13 ТЗ. Отмечайте выполненное и переносите итоги в `CURRENT_STATE.md`.

## Phase 3 — Telegram (следующая)

- [ ] Документация по настройке BotFather (`docs/SETUP.md` / `DEPLOYMENT.md`); тестовый бот — только приватный.
- [ ] `apps/bot` на grammY: `/start`, `/help`, webhook через api (секрет в заголовке).
- [ ] Валидация `initData` (HMAC, `auth_date` TTL) в `packages/telegram` с тестами.
- [ ] Регистрация пользователя, создание USER wallet account, согласие с условиями (`user_consents`).
- [ ] Mini-app: Telegram WebApp SDK, тема, авторизация через `initData`.

## Phase 4 — Wallet и Stars

- [ ] Wallet-сервис в `packages/wallet`: posting транзакций, hold/capture/release, обновление `cached_*` в одной транзакции.
- [ ] Интеграционные тесты против реального Postgres (testcontainers или compose), включая триггеры ledger.
- [ ] Инвойсы Stars, `pre_checkout_query`, `successful_payment`, идемпотентность по `telegram_payment_charge_id`.
- [ ] Хранение quotes (`generation_quotes`) и цены из `pricing`.

## Phase 5+ — генерации

- [ ] Mock provider + contract tests; затем fal adapter (только с разрешения владельца на платные вызовы).
- [ ] Processors в worker вместо `notImplementedProcessor`.
- [ ] R2-хранилище, доставка mp4 в Telegram.

## Документы из §15 ТЗ, которых ещё нет

- [ ] `PROJECT_OVERVIEW.md`, `PRODUCT_SPEC.md`, `PROVIDER_PRICING.md`, `IMAGE_TO_VIDEO_FLOW.md`
- [ ] `TELEGRAM_STARS_COMPLIANCE.md` (частично покрыт `COMPLIANCE_CHECKLIST.md`), `PRIVACY_AND_RETENTION.md`
- [ ] `DEPLOYMENT.md`, `OPERATIONS.md`, `REFERENCE_AUDIT.md`
- [ ] `infra/scripts`, `infra/backup` (бэкапы Postgres)

## Техдолг

- [ ] Метрики (Prometheus / OpenTelemetry) в `packages/observability`.
- [ ] CI (GitHub Actions): `pnpm check`, сборка образов, `prisma migrate diff` на дрейф схемы.
- [ ] Проверка HTTPS-конфигурации Caddy на staging-домене.
