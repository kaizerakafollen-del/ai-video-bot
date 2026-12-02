# PROVIDERS_RESEARCH — AI-провайдеры видео (Phase 0)

**Дата проверки:** 2026-12-02. **Исходный снимок ТЗ:** 2026-11-26 (`docs/TZ.md`, раздел 3).
Платных запросов не выполнялось, аккаунтов не создавалось. Всё ниже получено чтением публичных страниц.

## Легенда статусов

| Статус | Значение |
|---|---|
| ✅ **VERIFIED** | Прочитано напрямую с официальной страницы 2026-12-02 |
| 🟡 **SNIPPET** | Текст официальной страницы виден только через поисковый сниппет (страница рендерится JS или недоступна для прямого чтения) |
| 🔴 **UNVERIFIED** | Не подтверждено официальным источником; не использовать в расчётах без перепроверки |

> fal.ai публикует машиночитаемые карточки моделей `https://fal.ai/models/<endpoint-id>/llms.txt` с ценой и схемой input/output — именно их читали напрямую. Перед интеграцией (Phase 5) повторно сверить с OpenAPI: `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=<endpoint-id>`.

---

## 1. fal.ai — эндпоинты Kling / Veo / Seedance

### 1.1 Kling 2.5 Turbo Pro image-to-video — ✅ VERIFIED

- Endpoint ID: `fal-ai/kling-video/v2.5-turbo/pro/image-to-video`
- Источник: https://fal.ai/models/fal-ai/kling-video/v2.5-turbo/pro/image-to-video/llms.txt
- **Цена:** $0.35 за 5 с; каждая дополнительная секунда $0.07. Совпадает с ТЗ.
- **Input:**

| Поле | Тип | Обяз. | По умолчанию / значения |
|---|---|---|---|
| `prompt` | string | да | — |
| `image_url` | string | да | URL стартового кадра |
| `duration` | enum string | нет | `"5"` (по умолч.), `"10"` — **только 5 или 10 с** |
| `negative_prompt` | string | нет | `"blur, distort, and low quality"` |
| `cfg_scale` | float | нет | `0.5`, диапазон 0–1 |
| `tail_image_url` | string | нет | конечный кадр |
| `enable_safety_checker` | boolean | нет | `true`; отключение требует авторизации аккаунта |

- **Output:** `{ "video": { "url": "..." } }` (в примере только `url`).
- Вывод: допустимые цены — 5 с = $0.35, 10 с = $0.70. Других длительностей нет.

### 1.2 Kling 3.0 Pro image-to-video — ✅ VERIFIED

- Endpoint ID: `fal-ai/kling-video/v3/pro/image-to-video`
- Источник: https://fal.ai/models/fal-ai/kling-video/v3/pro/image-to-video/llms.txt
- **Цена за секунду:** $0.112 (audio off), $0.168 (audio on), $0.196 (audio + voice control). Пример: 5 с с аудио и voice control = $0.98. Совпадает с ТЗ.
- **Input:**

| Поле | Тип | Обяз. | По умолчанию / значения |
|---|---|---|---|
| `start_image_url` | string | **да** | стартовый кадр |
| `prompt` | string | нет* | *либо `prompt`, либо `multi_prompt`, не оба |
| `multi_prompt` | list<KlingV3MultiPromptElement> | нет | мульти-шот |
| `duration` | enum string | нет | `"5"`; варианты `"3"`…`"15"` |
| `generate_audio` | boolean | нет | **`true` (по умолчанию!)** |
| `end_image_url` | string | нет | конечный кадр |
| `elements` | list<KlingV3ComboElementInput> | нет | персонажи/объекты |
| `shot_type` | enum | нет | `"customize"` (по умолч.), `"intelligent"` |
| `negative_prompt` | string | нет | `"blur, distort, and low quality"` |
| `cfg_scale` | float | нет | `0.5`, 0–1 |
| `enable_safety_checker` | boolean | нет | `true` |

- **Output:** `{ "video": { "content_type": "video/mp4", "url", "file_name", "file_size" } }`
- ⚠️ **Расхождение с примером в ТЗ:** `generate_audio` по умолчанию `true`. Если адаптер не передаст `false` явно, стоимость вырастет на 50% (с $0.56 до $0.84 за 5 с). Адаптер **обязан** всегда передавать `generate_audio` явно, а quote — учитывать флаг.
- Голосовое управление (voice control) в текущей схеме не видно отдельным полем — цена $0.196/с упомянута, но механизм активации **🔴 UNVERIFIED** (вероятно через `elements`/голосовые референсы). В MVP не поддерживать.

### 1.3 Kling 4.0 image-to-video — ✅ VERIFIED

- Endpoint ID: `kling/v4/image-to-video` (обратите внимание: без префикса `fal-ai/`)
- Источник: https://fal.ai/models/kling/v4/image-to-video/llms.txt
- **Цена за секунду:** $0.157 (720p), $0.235 (1080p), $0.549 (4K). HDR: +$0.047/с (1080p), +$0.078/с (4K).
  5 с 720p = $0.785, 5 с 1080p = $1.175 — совпадает с ТЗ. **Новое:** 4K и HDR.
- **Input:** `start_image_url` (обяз.; ≤30 MB, ≥300×300 px, aspect 0.40–2.50, таймаут загрузки 20 с), `prompt`, `middle_image_urls` (≤8), `end_image_url`, `multi_prompt`, `duration` (integer 3–30, по умолч. 5), `resolution` (`720p`/`1080p`/`4k`, **по умолчанию `1080p`**), `hdr` (bool, по умолч. false).
- ⚠️ Тип `duration` здесь integer, а у v2.5/v3 — строковый enum. Адаптер должен сериализовать по схеме конкретного endpoint.

### 1.4 Veo 3.1 (text-to-video) — ✅ VERIFIED

- Endpoint ID: `fal-ai/veo3.1`
- Источник: https://fal.ai/models/fal-ai/veo3.1/llms.txt
- **Цена за секунду:** 720p/1080p — $0.20 без аудио, $0.40 с аудио; 4K — $0.40 / $0.60. Пример: 5 с 1080p с аудио = $2.00.
- **Input:** `prompt` (обяз.), `aspect_ratio` (`16:9`/`9:16`), `duration` (**`"4s"`, `"6s"`, `"8s"`**, по умолч. `"8s"`), `resolution` (по умолч. `720p`), `generate_audio` (по умолч. `true`), `negative_prompt`, `seed`, `auto_fix` (по умолч. `true`), `safety_tolerance` (`"1"`–`"6"`, по умолч. `"4"`).
- ⚠️ **Расхождение с ТЗ:** ТЗ приводит «5 sec — $1.00 / $2.00». Длительность 5 с у этого endpoint **недоступна**: реальные варианты 4/6/8 с → без аудио $0.80/$1.20/$1.60, с аудио $1.60/$2.40/$3.20. Пример «5 s» на странице fal — иллюстрация ставки, а не реальный вариант. Для unit economics использовать 4/6/8 с.
- Есть также «Fast»-тариф (🟡 SNIPPET, https://fal.ai/models/fal-ai/veo3.1 — $0.10/с без аудио, $0.15/с с аудио для 720p/1080p). Перепроверить перед Phase 6.

### 1.5 Seedance 2.0 — 🟡 SNIPPET

- Источники: https://fal.ai/models/bytedance/seedance-2.0/text-to-video/llms.txt, https://fal.ai/models/bytedance/seedance-2.0/reference-to-video/llms.txt
- Тарификация по токенам: ~$0.014 за 1 000 токенов (480p–1080p), ~$0.008 за 1 000 токенов (4K); токены = h × w × (длительность входа + выхода) × 24 / 1024. Ориентир 720p ≈ $0.30/с, 1080p ≈ $0.68/с.
- Страница `https://fal.ai/seedance-2.0` из ТЗ напрямую не читалась. Вне MVP; проверить коммерческую лицензию и региональные ограничения перед Phase 6.

### 1.6 fal.ai Queue API — ✅ VERIFIED

Источник: https://fal.ai/docs/documentation/model-apis/inference/queue (ссылки ТЗ `/docs/api-reference/inference-api/queue/submit|result` — это HTTP-reference, основная страница переехала сюда).

- Submit: `POST https://queue.fal.run/{endpoint_id}`; заголовок `Authorization: Key $FAL_KEY`; webhook — query-параметр `?fal_webhook=<url>` (в SDK — `webhookUrl`/`webhook_url`).
- Ответ submit: `request_id`, `gateway_request_id` (может отличаться при внутреннем ретрае), а также URL статуса/результата/отмены.
- Статусы очереди: `IN_QUEUE` → `IN_PROGRESS` → `COMPLETED`. Webhook несёт отдельное поле `status`: `OK` | `ERROR` (+ `error`, `payload`, `payload_error`).
- Запросы в очереди не теряются; при сбое раннера (503/504/обрыв) fal сам ретраит до 10 раз.

### 1.7 fal.ai Webhooks и подпись — ✅ VERIFIED

Источник: https://fal.ai/docs/documentation/model-apis/inference/webhooks

- Подпись **ED25519**. JWKS: `https://rest.fal.ai/.well-known/jwks.json` (поле `x` — base64url-ключ). Кэш JWKS не дольше 24 ч.
- Заголовки: `X-Fal-Webhook-Request-Id`, `X-Fal-Webhook-User-Id`, `X-Fal-Webhook-Timestamp` (unix sec), `X-Fal-Webhook-Signature` (hex).
- Сообщение: `request_id \n user_id \n timestamp \n hex(sha256(raw_body))`, UTF-8. Допуск по времени ±300 с.
- Доставка: первая попытка с таймаутом 15 с, ретраи 120 с, до 31 ретрая с backoff, пока хранится результат (~1 ч после завершения, ~6 мин для результатов ≥10 KB). **3xx = окончательный отказ** (редиректы не следуют). URL на private/loopback IP отбрасываются.
- IP-диапазоны отправителей: `GET https://api.fal.ai/v1/meta` → `webhook_ip_ranges` (меняются).
- Вывод для архитектуры: webhook-обработчик обязан быть идемпотентным, отвечать 2xx быстро (≤15 с) и ставить работу в очередь; polling-fallback обязателен, т.к. окно доставки короткое.

### 1.8 Хранение файлов результата на fal — 🟡 SNIPPET

Источники: https://fal.ai/docs/documentation/model-apis/media-expiration, https://fal.ai/docs/documentation/model-apis/common-parameters

- Сгенерированные файлы лежат в CDN fal; срок по умолчанию зависит от настроек аккаунта (сниппет: «forever and publicly readable if not configured»). Управляется заголовком `X-Fal-Object-Lifecycle-Preference: {"expiration_duration_seconds": N}`.
- Payload запросов хранится 90 дней по умолчанию; `X-Fal-Store-IO: 0` — отключение.
- Решение: передавать короткий lifecycle и `X-Fal-Store-IO: 0` (приватность фото пользователей), **сразу копировать mp4 в R2**. Перепроверить напрямую в Phase 5.

---

## 2. Kling Direct API — 🟡 SNIPPET (страницы рендерятся JS)

| Факт | Значение | Источник | Статус |
|---|---|---|---|
| Авторизация | `Authorization: Bearer <API Key>`, ключ из консоли https://kling.ai/dev/api-key, показывается один раз | https://kling.ai/document-api/guides/get-started/quick-start | 🟡 |
| Старая схема AK/SK + JWT | Не найдено упоминаний; поддержка неясна | — | 🔴 |
| Ограничения изображения (3.0 I2V) | JPG/JPEG/PNG, ≤50 MB, ≥300 px, aspect 1:2.5–2.5:1, Base64 без префикса `data:` | https://kling.ai/document-api/api/video/3-0-turbo/image-to-video | 🟡 (совпадает с ТЗ) |
| Лимиты по endpoint | Avatar — ≤10 MB; лимиты различаются по эндпоинтам | https://kling.ai/document-api/api/video/avatar | 🟡 |
| `callback_url` | Не подтверждено | https://kling.ai/document-api/apiReference/model/imageToVideo | 🔴 |
| Цены | Только предоплаченные пакеты: $500 → 3 250 units, $2 000 → 13 135 units, $8 000 → 53 640 units; срок 180 дней, без переноса; concurrency 20 | https://kling.ai/dev/pricing | 🟡 |
| Стоимость генерации в units | Не найдено | — | 🔴 |

**Вывод:** прямой Kling API требует минимальной предоплаты ≈$500 с «сгоранием» через 180 дней. Для MVP — **не подключать**; использовать fal.ai (оплата по факту). Пересмотреть при объёме > ~3 000 генераций/полгода, когда пакет окупается.

---

## 3. Сравнение провайдеров (MVP)

| Критерий | fal.ai (gateway) | Kling Direct |
|---|---|---|
| Модель оплаты | Pay-as-you-go, по секундам выхода | Предоплата пакетов от ~$500, 180 дней |
| Модели | Kling 2.5/3.0/4.0, Veo 3.1, Seedance и др. | Только Kling |
| Асинхронность | Queue + webhook (ED25519) + polling | Task + callback (🔴 не подтверждено) + polling |
| Подпись webhook | Документирована (JWKS) | 🔴 не найдено |
| Хранение результата | CDN fal, настраиваемый lifecycle | Временный URL |
| Порог входа | Низкий | Высокий |
| Рекомендация | **MVP** | Phase 6+ после анализа объёмов |

**Рекомендуемые модели MVP:**
1. `fal-ai/kling-video/v2.5-turbo/pro/image-to-video` — smoke-test и самый дешёвый вариант (5/10 с).
2. `fal-ai/kling-video/v3/pro/image-to-video` — основная модель после теста качества; аудио — отдельная опция с явной ценой.

`model_vendor = kling`, `api_gateway = fal` хранятся раздельно (таблицы `providers` + `ai_models.vendor`).

---

## 4. Telegram (кратко; подробно в `COMPLIANCE_CHECKLIST.md`)

- Stars flow, `XTR`, пустой `provider_token`, `answerPreCheckoutQuery` ≤10 с, хранение `telegram_payment_charge_id` — ✅ https://core.telegram.org/bots/payments-stars
- Вознаграждение $0.013/Star, задержка до 21 дня, `/paysupport` обязателен — ✅ https://telegram.org/tos/bot-developers (§6.2.1, §6.2.4)
- Проверка `initData`: HMAC-SHA256, ключ = HMAC_SHA256(bot_token, "WebAppData"); проверка `auth_date`; Ed25519-подпись для третьих сторон (prod-ключ `e7bf03a2…242d`) — ✅ https://core.telegram.org/bots/webapps
- Лимиты файлов: `getFile` ≤20 MB, отправка ботом ≤50 MB — 🟡 https://core.telegram.org/bots/faq

---

## 5. Расхождения (TZ ↔ официальные источники)

1. **Veo 3.1:** 5-секундной генерации нет (только 4/6/8 с). Цены «5 sec $1.00/$2.00» в ТЗ — иллюстрация ставки.
2. **Kling 3.0 Pro:** `generate_audio` по умолчанию `true` → пример из ТЗ корректен только при явном `false`.
3. **Kling 4.0:** `resolution` по умолчанию `1080p` (дороже), `duration` — integer, есть 4K/HDR.
4. **fal docs:** URL очереди в ТЗ устарели как основной раздел; актуально `/docs/documentation/model-apis/inference/queue`.
5. **fal webhooks:** сторонний источник (falfast.com) указывает «10 ретраев за 2 ч»; официально — до 31 ретрая в пределах ~1 ч / ~6 мин. Принимаем официальную версию.
6. **Hetzner:** цены ТЗ, вероятно, устарели после корректировки 15.06.2026 (см. `SERVER_COST_ANALYSIS.md`).

## 6. Непроверенные предположения (блокируют production, не блокируют Phase 0–2)

- [ ] Механизм voice control в Kling 3.0 Pro (fal).
- [ ] Точный срок хранения результатов fal по умолчанию для нашего аккаунта; работает ли `X-Fal-Store-IO: 0` для этих эндпоинтов.
- [ ] Выставляет ли fal счёт за неуспешные/заблокированные safety-checker запросы (влияет на `C_failure`). Проверить по реальным invoice после первых тестов.
- [ ] Rate limits / concurrency аккаунта fal (не опубликованы для этих эндпоинтов).
- [ ] Коммерческая лицензия выходов Kling/Veo через fal для оператора и его юрисдикции; политика обучения на входных данных.
- [ ] Kling Direct: `callback_url`, подпись callback, стоимость в units.
- [ ] Доступность fal.ai (регистрация, биллинг) из страны оператора.
