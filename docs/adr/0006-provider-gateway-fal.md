# ADR-0006: Провайдер MVP — fal.ai gateway; mock до разрешения на платные вызовы

- Статус: Принято
- Дата: 2026-12-02

## Контекст

`docs/PROVIDERS_RESEARCH.md`: fal.ai — оплата по факту, документированная подпись webhook, несколько вендоров через один API. Kling Direct — предоплата от ~$500 на 180 дней. ТЗ §16: без платных запросов без разрешения, mock provider и contract tests.

## Решение

- `VideoProviderAdapter` (`packages/providers`), реализации: `mock` (по умолчанию) и `fal` (Phase 5).
- Первая модель — Kling 2.5 Turbo Pro I2V (fal), затем Kling 3.0 Pro I2V.
- Двойной предохранитель: `PROVIDER_MODE=fal` **и** `ALLOW_PAID_PROVIDER_CALLS=true` — иначе адаптер fal отказывается выполнять submit.
- Данные вендора и шлюза хранятся раздельно (`providers.vendor_name`, `providers.gateway_name`).

## Последствия

- (+) Весь pipeline (очередь, webhook, ledger, доставка) тестируется без затрат.
- (−) Зависимость от fal как посредника (наценка/доступность). Пересмотр — при объёме, окупающем пакет Kling Direct.
