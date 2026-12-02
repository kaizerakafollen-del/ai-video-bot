# ADR-0003: Ledger — append-only двойная запись с холдами, целые числа

- Статус: Принято
- Дата: 2026-12-02

## Контекст

ТЗ §8.2: неизменяемый журнал — источник истины; `cached_available` — только кэш; атомарный резерв; идемпотентность; без float.

## Решение

- Двойная запись: `wallet_transactions` (заголовок, `idempotency_key` UNIQUE) + `wallet_entries` (DEBIT/CREDIT, `amount > 0`, бакет `AVAILABLE`/`RESERVED`). Системные счета (`STARS_FUNDING`, `GENERATION_REVENUE`, `PROMO`, `ADJUSTMENT`) делают каждую проводку сбалансированной.
- Холд = перенос `AVAILABLE → RESERVED` на счёте пользователя + строка `wallet_holds` (UNIQUE `generation_id`); capture = `RESERVED → GENERATION_REVENUE`; release = `RESERVED → AVAILABLE`.
- Инварианты — **в БД**, а не только в коде: append-only триггеры, deferred constraint trigger баланса проводки, CHECK `cached_* ≥ 0`.
- Конкурентность: `SELECT … FOR UPDATE` строки `wallet_accounts` в транзакции READ COMMITTED + UNIQUE-ключи. SERIALIZABLE не используется (ретраи усложнят код без выигрыша при блокировке одной строки).
- Суммы — `BIGINT` (Credits); стоимость провайдера — `BIGINT` USD micros; в коде — `bigint`.

Подробно — `docs/WALLET_SPECIFICATION.md`.

## Альтернативы

- Одна колонка `balance` + журнал операций без двойной записи — проще, но не ловит рассинхрон и потерянные суммы.
- Event sourcing с проекциями — избыточно для MVP.

## Последствия

- (+) Двойное начисление/списание невозможно даже при баге приложения (БД отвергнет).
- (−) Исправление ошибок — только компенсирующими проводками; нужен инструмент Admin `ADJUSTMENT` с аудитом.
