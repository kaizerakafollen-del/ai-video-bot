# PRICING_ENGINE — расчёт цены (quote)

Статус: Phase 1 (дизайн). Реализация — `packages/pricing` (Phase 4–6). Экономика — `UNIT_ECONOMICS.md`.

## 1. Три величины (ТЗ §4.1)

| Величина | Единица | Хранение |
|---|---|---|
| Стоимость провайдера | USD micros | `BIGINT` + `currency='USD'` |
| Цена пользователю | Credits | `BIGINT` |
| Платёж | XTR (Stars) | `BIGINT` |

## 2. Версионированные правила

`model_pricing_versions` (одна активная на модель в момент времени):

```jsonc
{
  "pricing_formula": {
    "kind": "per_second",                  // или "fixed_table"
    "base_seconds": 5,
    "base_usd_micros": 350000,             // Kling 2.5: $0.35 / 5 c
    "per_extra_second_usd_micros": 70000,
    "modifiers": { "generate_audio": { "per_second_usd_micros": 56000 } }
  },
  "provider_price_snapshot": { "source_url": "https://fal.ai/models/…/llms.txt", "checked_at": "2026-12-02" },
  "target_margin_bp": 4000,                // 40.00% в базисных пунктах
  "overhead_usd_micros": 25000,            // C_storage + C_infra + C_support
  "failure_reserve_bp": 500,               // 5% от C_provider
  "star_usd_micros": 13000,                // R_star = $0.013
  "credits_per_xtr": 1,
  "min_price_credits": 10,
  "rounding_step_credits": 1
}
```

## 3. Алгоритм (целочисленный)

```
C_provider = formula(settings)                                    // micros
C_total    = C_provider + overhead + ceil(C_provider × failure_bp / 10000)
denom      = star_usd_micros × (10000 − margin_bp)                // micros × bp
XTR        = ceilDiv(C_total × 10000, denom)
credits    = max(min_price, roundUp(XTR × credits_per_xtr, step))
```

- Деление только `ceilDiv(a, b) = (a + b − 1) / b` на `bigint`. Никаких `number` для денег.
- Проверка в тестах: Kling 2.5 5 c, без overhead, M = 40% → **45** XTR (пример ТЗ §4.3).

## 4. Quote lifecycle

1. `POST /api/generations/quote` → валидация capabilities → расчёт → `generation_quotes` (`price_credits`, `provider_cost_estimate_usd`, `pricing_version_id`, `settings_json`, `expires_at = now + 10 мин`).
2. `POST /api/generations {quoteId}` → quote не истёк, не принят (`accepted_at IS NULL`, UNIQUE на `generation_requests.quote_id`), принадлежит пользователю → reserve ровно `price_credits`.
3. Смена прайса **не влияет** на выданные quote (ТЗ §14.18).

## 5. Защита экономики (ТЗ §4.5)

- Admin при сохранении новой версии видит: себестоимость, цену, маржу; сохранение с маржой < `MIN_MARGIN_BP` (по умолчанию 20%) запрещено.
- После генерации: `provider_cost_actual` (из usage/invoice) vs `estimate` → алерт при расхождении > 10%.
- Ограничение cost per user/day (`DAILY_SPEND_LIMIT_CREDITS`) — анти-абуз.
