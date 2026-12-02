# PROVIDER_ADAPTERS — адаптеры AI-провайдеров

Статус: Phase 1 (дизайн). Реализация: mock — Phase 2–5, fal Kling — Phase 5 (только после явного разрешения владельца на платные вызовы).

## 1. Интерфейс

```ts
interface VideoProviderAdapter {
  readonly key: string;              // 'mock' | 'fal'
  readonly vendor: string;           // 'kling' | 'google' | 'mock'

  /** Проверка настроек против capabilities модели (без сети). */
  validate(model: ModelRef, settings: GenerationSettings): ValidationResult;

  /** Оценка стоимости в USD micros по опубликованному прайсу (без сети). */
  estimateCostMicros(model: ModelRef, settings: GenerationSettings): bigint;

  /** Постановка задачи. Идемпотентность — на нашей стороне (provider_jobs). */
  submit(input: SubmitInput): Promise<SubmitResult>;          // { requestId, gatewayRequestId?, statusUrl? }

  /** Polling-статус. */
  getStatus(job: ProviderJobRef): Promise<ProviderStatus>;    // IN_QUEUE | IN_PROGRESS | COMPLETED | FAILED

  /** Результат после COMPLETED. */
  getResult(job: ProviderJobRef): Promise<ProviderResult>;    // { videoUrl, contentType?, fileSize?, raw }

  /** Проверка и разбор входящего webhook. Бросает при невалидной подписи. */
  verifyWebhook(req: RawWebhookRequest): Promise<WebhookEvent>; // { requestId, status, payload, eventKey }

  /** Отмена (если поддерживается). */
  cancel?(job: ProviderJobRef): Promise<void>;
}
```

Правила:
- Адаптер **не трогает БД и кошелёк** — только сеть провайдера и маппинг схем. Вся оркестрация — в worker.
- Payload к провайдеру строится **из сохранённого quote** (`generation_quotes.settings_json`), а не из текущего запроса, чтобы цена и параметры совпадали.
- Все поля, влияющие на стоимость, передаются **явно** (например, `generate_audio` у Kling 3.0 по умолчанию `true`).
- Сырые ответы провайдера сохраняются урезанно (без URL с подписями) в `provider_jobs`/`provider_usage_events`.

## 2. Реестр моделей

`ai_models` (БД) → `endpoint` (например `fal-ai/kling-video/v2.5-turbo/pro/image-to-video`), `provider_id` → `providers.gateway_name = 'fal'`. `ProviderRouter.resolve(modelId)` возвращает адаптер по `gateway_name`. Включение модели — только через Admin с указанием `pricing_version`.

## 3. fal.ai adapter (Phase 5)

| Операция | HTTP |
|---|---|
| submit | `POST https://queue.fal.run/{endpoint}?fal_webhook={PUBLIC_BASE_URL}/api/webhooks/providers/fal` + `Authorization: Key $FAL_KEY`, заголовки `X-Fal-Store-IO: 0`, `X-Fal-Object-Lifecycle-Preference` (🟡 перепроверить) |
| status | `GET` URL статуса из ответа submit (`…/requests/{request_id}/status`) |
| result | `GET …/requests/{request_id}` |
| cancel | `PUT …/requests/{request_id}/cancel` |

Маппинг для MVP:

| Модель | Поле картинки | duration | Прочее |
|---|---|---|---|
| Kling 2.5 Turbo Pro I2V | `image_url` | `"5"` \| `"10"` (string) | `negative_prompt`, `cfg_scale` |
| Kling 3.0 Pro I2V | `start_image_url` | `"3"`…`"15"` (string) | `generate_audio` **всегда явно** |
| Kling 4.0 I2V | `start_image_url` | 3–30 (integer) | `resolution` **всегда явно** (default 1080p) |

Картинка передаётся как **presigned GET URL R2** с TTL 15 мин (fal скачивает сам). URL не логируется.

### Webhook fal (ED25519)

1. Прочитать raw body (Fastify `addContentTypeParser` с `parseAs: 'buffer'` для этого маршрута).
2. Заголовки `X-Fal-Webhook-Request-Id`, `-User-Id`, `-Timestamp`, `-Signature`; |now − timestamp| ≤ 300 с.
3. Сообщение `request_id\nuser_id\ntimestamp\nsha256hex(body)`; проверить hex-подпись любым ключом из JWKS `https://rest.fal.ai/.well-known/jwks.json` (кэш ≤ 24 ч, обновление при неудаче проверки не чаще 1/мин).
4. Дополнительно: `user_id` совпадает с нашим аккаунтом fal (`FAL_WEBHOOK_USER_ID`).
5. `webhook_events` UNIQUE(`provider`, `event_key = request_id + status`) → дубликат = 200 без обработки.
6. Ответить 200 быстро; обработку — в очередь `generation.finalize`. Никогда не отвечать 3xx.

## 4. Mock adapter (Phase 2+)

- Детерминированный, без сети: `submit` возвращает `mock-<uuid>`; статус меняется по времени (`MOCK_PROVIDER_LATENCY_MS`), результат — ссылка на тестовый mp4 из локального fixture/R2-эмулятора.
- Сценарии через настройки/промпт-маркеры: `[mock:fail]`, `[mock:timeout]`, `[mock:safety]`, `[mock:slow]` — для тестов refund/timeout.
- Webhook mock подписывается тестовой ED25519-парой — тот же код проверки, что и для fal (contract tests).
- `PROVIDER_MODE=mock` по умолчанию; переключение на `fal` требует `FAL_KEY` **и** `ALLOW_PAID_PROVIDER_CALLS=true` (двойная защита от случайных платных вызовов).

## 5. Ретраи и таймауты

| Ошибка | Действие |
|---|---|
| Сеть / 5xx при submit | Повтор с backoff; перед повтором проверить, не создан ли уже `request_id` (сохраняется до ответа как `PENDING` + ключ) |
| 4xx (валидация) | Без повтора → `FAILED`, release |
| 429 | Повтор после `Retry-After` |
| Нет webhook | Polling: 15 с, 30 с, 60 с, далее каждые 60 с до дедлайна модели |
| Дедлайн | `cancel` (если поддерживается) → `getStatus` → `TIMED_OUT` или `REVIEW_REQUIRED` |

⚠️ fal сам ретраит сбои раннеров (до 10 раз) — мы не должны пересабмитить задачу при `IN_PROGRESS`, иначе двойная оплата.

## 6. Contract tests

- Snapshot payload для каждой модели (из зафиксированной схемы `llms.txt`/OpenAPI на дату проверки).
- Проверка подписи webhook на тестовом векторе.
- Mock-сервер HTTP (msw/nock) для fal, без реальных запросов.
