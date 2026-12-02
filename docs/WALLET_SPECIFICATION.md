# WALLET_SPECIFICATION — кошелёк и ledger

Статус: Phase 1 (дизайн). Реализация — Phase 4. Связано: ADR-0003, `DATABASE_SCHEMA.md`.

## 1. Принципы (ТЗ §8.2)

1. **Источник истины — `wallet_entries`** (append-only). `wallet_accounts.cached_*` — кэш, сверяемый с ledger.
2. **Двойная запись:** каждая `wallet_transactions` содержит ≥ 2 `wallet_entries`, сумма дебетов = сумме кредитов. Проверяется DEFERRABLE constraint trigger в БД.
3. **Только целые числа:** валюта `PLATFORM_CREDIT`, `BIGINT`, 1 Credit = 1 единица. Стоимость провайдера — `BIGINT` USD micros (1 $ = 1 000 000).
4. **Неизменяемость:** UPDATE/DELETE на `wallet_entries` запрещены триггером. Ошибки исправляются компенсирующей транзакцией (`ADJUSTMENT`/`REVERSAL`).
5. **Идемпотентность:** `wallet_transactions.idempotency_key` UNIQUE. Повтор операции с тем же ключом возвращает существующую транзакцию.
6. **Никаких `UPDATE balance = …` вне `WalletService`** — изменение `cached_*` только в той же SQL-транзакции, что и запись entries.

## 2. Счета

| Счёт | `kind` | `system_code` | Может быть < 0 | Назначение |
|---|---|---|---|---|
| Кошелёк пользователя | `USER` | — | **нет** (CHECK) | Два бакета: `AVAILABLE`, `RESERVED` |
| Stars funding | `SYSTEM` | `STARS_FUNDING` | да | Источник кредитов при пополнении; приёмник при refund Stars |
| Выручка генераций | `SYSTEM` | `GENERATION_REVENUE` | да | Захваченные кредиты |
| Промо | `SYSTEM` | `PROMO` | да | Бонусные кредиты (выключено на MVP) |
| Корректировки | `SYSTEM` | `ADJUSTMENT` | да | Ручные операции Admin с аудитом |

Знаковая конвенция: баланс бакета = Σ`CREDIT` − Σ`DEBIT` по (account, bucket). Для пользователя CREDIT увеличивает баланс.

## 3. Проводки

| Тип (`wallet_transactions.type`) | DEBIT | CREDIT | Ключ идемпотентности |
|---|---|---|---|
| `TOPUP` | `STARS_FUNDING`/AVAILABLE | user/AVAILABLE | `topup:<telegram_payment_charge_id>` |
| `HOLD` | user/AVAILABLE | user/RESERVED | `hold:<generation_id>` |
| `CAPTURE` | user/RESERVED | `GENERATION_REVENUE`/AVAILABLE | `capture:<generation_id>` |
| `RELEASE` | user/RESERVED | user/AVAILABLE | `release:<generation_id>` |
| `REFUND_CREDITS` (возврат за готовую генерацию) | `GENERATION_REVENUE`/AVAILABLE | user/AVAILABLE | `refund-gen:<refund_id>` |
| `STARS_REFUND` (возврат платежа) | user/AVAILABLE | `STARS_FUNDING`/AVAILABLE | `stars-refund:<refund_id>` |
| `PROMO_GRANT` | `PROMO`/AVAILABLE | user/AVAILABLE | `promo:<campaign>:<user_id>` |
| `ADJUSTMENT` | по ситуации | по ситуации | `adj:<admin_audit_log_id>` |

Частичный capture (если фактическая цена < зарезервированной) — `CAPTURE` на фактическую сумму + `RELEASE` на остаток в одной SQL-транзакции. **Пользователь никогда не платит больше подтверждённого quote** (ТЗ §14.18).

## 4. Алгоритм reserve (HOLD)

```
BEGIN;
  -- 1. идемпотентность
  SELECT … FROM wallet_transactions WHERE idempotency_key = 'hold:<gid>';  → если есть: COMMIT, вернуть
  -- 2. блокировка счёта пользователя
  SELECT id, cached_available FROM wallet_accounts WHERE user_id = $u FOR UPDATE;
  -- 3. проверка
  IF cached_available < amount → ROLLBACK, ошибка INSUFFICIENT_FUNDS
  -- 4. запись
  INSERT wallet_transactions(type=HOLD, idempotency_key, reference=generation)
  INSERT wallet_entries ×2
  INSERT wallet_holds(generation_id UNIQUE, amount, status=ACTIVE, expires_at)
  UPDATE wallet_accounts SET cached_available -= amount, cached_reserved += amount, version += 1
  UPDATE generation_requests SET status='RESERVED', reserved_credits=amount WHERE id=$g AND status='AWAITING_CONFIRMATION'
COMMIT;   -- deferred trigger проверяет баланс проводки
```

Защита от гонок — три уровня: `FOR UPDATE` на строке счёта, UNIQUE `idempotency_key`, UNIQUE `wallet_holds.generation_id`. CHECK `cached_available >= 0` — последний рубеж.

## 5. Capture / Release

- **Capture:** только из `wallet_holds.status = ACTIVE` → `CAPTURED`; `UPDATE wallet_holds … WHERE status='ACTIVE'` + проверка числа затронутых строк. Повторный webhook даёт 0 строк → операция уже выполнена (ТЗ §14.11).
- **Release:** `ACTIVE → RELEASED`. Выполняется при `FAILED`, `TIMED_OUT`, `CANCELLED`, отказе модерации, истечении hold.
- **Истечение hold:** `holds.expire` job освобождает холды старше `expires_at` (по умолчанию 2 ч), если `provider_jobs` не в `COMPLETED`; если у провайдера статус неизвестен → `REVIEW_REQUIRED`, не release (иначе возможна бесплатная генерация).

## 6. Политика при ошибках

| Ситуация | Действие с кредитами | Статус генерации |
|---|---|---|
| Провайдер вернул ERROR / safety reject до генерации | RELEASE полностью | `FAILED` |
| Таймаут, провайдер подтвердил отмену/неудачу | RELEASE | `TIMED_OUT` |
| Таймаут, статус провайдера неизвестен | hold сохраняется | `REVIEW_REQUIRED` |
| Видео сгенерировано, скачивание/загрузка в R2 не удалась после ретраев | hold сохраняется, алерт | `REVIEW_REQUIRED` |
| Видео в R2, доставка в Telegram не удалась | CAPTURE (видео доступно в истории по ссылке) | `SUCCEEDED` |
| Жалоба пользователя одобрена поддержкой | `REFUND_CREDITS` | `REFUND_PENDING → REFUNDED` |

## 7. Возврат Stars (refund платежа)

1. Admin/поддержка инициирует `refunds` (status `REQUESTED`).
2. Если `user.AVAILABLE ≥ credits_amount` пакета → TX `STARS_REFUND` (списать кредиты) → `refundStarPayment` → `refunds.COMPLETED`, `payment_orders.REFUNDED`.
3. Если кредиты частично потрачены → по умолчанию **отказ в автоматическом refund**, ручное решение (частичный возврат Stars API не поддерживает — только полный по `telegram_payment_charge_id`; 🔴 проверить).
4. Порядок «сначала списать кредиты, потом вызвать Telegram» исключает окно, в котором пользователь тратит уже возвращённые кредиты. При ошибке API Telegram — компенсирующая проводка `ADJUSTMENT` с аудитом.
5. Спор/возврат, инициированный вне бота (если появится в API), — счёт блокируется (`wallet_accounts.status = FROZEN`), баланс может стать отрицательным только через `ADJUSTMENT` админом.

## 8. Сверка (reconciliation)

Ежедневно (`wallet.reconcile`) и по требованию:
1. Для каждого счёта: `cached_available == Σ(AVAILABLE)` и `cached_reserved == Σ(RESERVED)` по entries.
2. Σ всех entries по всем счетам = 0 (двойная запись).
3. `cached_reserved == Σ wallet_holds.amount WHERE status='ACTIVE'`.
4. Σ `TOPUP` = Σ `payment_orders.credits_amount WHERE status IN (PAID, REFUNDED…)` − возвраты.
5. Расхождение → алерт + запись в `admin_audit_logs`; автоматически не исправляется.

## 9. Тесты (Phase 4, обязательные)

- Параллельные 20 reserve на баланс, хватающий на 1 → ровно 1 успех.
- Двойной `successful_payment` → одно начисление.
- Двойной webhook провайдера / webhook + polling одновременно → один capture.
- Сумма entries каждой транзакции = 0 (property-based).
- Попытка UPDATE/DELETE `wallet_entries` → ошибка БД.
