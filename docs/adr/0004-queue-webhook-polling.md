# ADR-0004: Асинхронная обработка — BullMQ, webhook + polling, БД — источник истины

- Статус: Принято
- Дата: 2026-12-02

## Контекст

Генерация длится минуты. fal.ai доставляет webhook до ~1 ч (результаты ≥ 10 KB — ~6 мин), 3xx = отказ. ТЗ §16 запрещает имитацию через `setTimeout`.

## Решение

- **Redis 7 + BullMQ** (`packages/queue`): очереди `generation`, `delivery`, `maintenance`. `maxmemory-policy noeviction`, AOF.
- Webhook-обработчик в `api` только проверяет подпись, пишет `webhook_events` (UNIQUE) и ставит `generation.finalize`. Ответ 200 за миллисекунды.
- **Polling fallback** всегда планируется после submit (delayed job), т.к. webhook может не прийти.
- Состояние генерации хранится **в Postgres**; jobs несут только `generationId` + `correlationId`. Повторная обработка job идемпотентна: переходы статусов — `UPDATE … WHERE status = expected`.
- Детерминированные `jobId` предотвращают дубли в очереди.
- Transactional outbox не вводится на MVP: job ставится после коммита; если постановка упала — `maintenance` job подбирает генерации в `RESERVED`/`QUEUED` старше N минут без активного job (reconciler).

## Последствия

- (+) Потеря Redis не теряет деньги/состояние — reconciler восстановит очередь из БД.
- (−) Нужен reconciler и мониторинг «зависших» статусов (Phase 5).
