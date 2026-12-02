# AI Video Platform — полное техническое задание для Claude Opus

**Версия:** 2.1  
**Дата исследования:** 26 ноября 2026 г.  
**Язык продукта:** русский (ru-RU), с возможностью будущей локализации  
**Канал:** Telegram Bot + Telegram Mini App  
**Коммерческая модель:** внутренний Wallet / Platform Credits, списание за каждую генерацию  
**Основной сценарий MVP:** пользователь загружает фото, пишет идею для мемного ролика, оплачивает генерацию внутренними кредитами, получает готовое видео в Telegram.

> Документ предназначен для передачи Claude Opus как основного product/architecture/engineering brief. В нём разделены подтверждённые возможности API, текущие цены, проектные решения и пункты, требующие проверки до production.

---

## 0. Краткое решение и границы проекта

Нужно разработать самостоятельную русскоязычную AI Video Platform в Telegram. Это не копирование исходного кода, брендинга или закрытых механизмов стороннего продукта: использовать только собственный интерфейс, собственный backend и публично документированные API.

### Продуктовые решения

- Основной интерфейс — Telegram Mini App; Telegram Bot используется для запуска приложения, загрузки файлов в чат, уведомлений, оплаты и поддержки.
- Язык MVP — русский. Архитектура должна поддерживать локализацию.
- Пользователь пополняет внутренний Wallet через Telegram Stars (XTR), если prepaid-credit flow подтверждён как соответствующий правилам Telegram и применимому законодательству.
- Внутренний баланс называется **Platform Credits**. Это непередаваемые единицы учёта услуг платформы, а не Telegram Stars, деньги или криптовалюта.
- Каждая генерация имеет цену, рассчитанную до запуска. Средства сначала резервируются, затем списываются окончательно при успешном результате.
- Для MVP подключить один агрегирующий API gateway (рекомендуемый кандидат — fal.ai) и один video endpoint Kling. Второй provider/model подключить после тестирования экономики и качества.
- Архитектура предусматривает direct vendor adapters, чтобы в будущем подключить прямой Kling API, Google Veo, ByteDance Seedance и другие модели.
- Генерация выполняется на стороне внешнего API. GPU на собственном сервере для MVP не нужен.
- Не запускать платные production-запросы, не покупать API-кредиты и не создавать публичного бота без отдельного подтверждения владельца.

### Что входит в MVP

1. Telegram Bot и Telegram Mini App.
2. Авторизация Telegram с серверной проверкой `initData`.
3. Русский интерфейс и каталог видео-моделей.
4. Загрузка фото/референсов.
5. Text-to-video и image-to-video для выбранных моделей.
6. Prompt Enhancer как отдельная опциональная функция с явно указанной стоимостью, если он платный.
7. Wallet, пополнение Telegram Stars, ledger, резервы и возврат кредитов.
8. Generation Engine, очередь, webhook/polling, обработка ошибок.
9. Хранилище исходных фото и результатов.
10. История генераций и доставка видео в Telegram.
11. Минимальная Admin Panel: модели, цены, провайдеры, пользователи, платежи, задачи, возвраты и финансовая аналитика.
12. Логи, мониторинг, backup, Docker и deployment guide.

### Что не входит в MVP

Публичная лента, лайки, комментарии, полноценная социальная сеть, маркетплейс шаблонов, партнёрская система, подписки, NFT/криптовалюта, генерация изображений/аудио как отдельные продукты, мобильные приложения вне Telegram. Модели и сущности можно предусмотреть в архитектуре, но не реализовывать до подтверждения потребности.

---

# 1. Роли и основные пользовательские сценарии

## 1.1 Роли

- **Guest** — открыл Mini App, но не прошёл серверную проверку Telegram initData.
- **User** — авторизованный пользователь; может пополнять баланс, создавать генерации, просматривать историю и обращаться в поддержку.
- **Moderator** — просматривает жалобы и moderation queue, но не меняет финансовые данные.
- **Support** — видит статусы задач/платежей и помогает с проблемами; не может произвольно менять баланс.
- **Admin** — управляет тарифами, моделями, провайдерами и настройками.
- **Owner / Finance Admin** — имеет доступ к финансовым операциям, возвратам и журналу аудита.

Реализовать RBAC и обязательное журналирование административных действий.

## 1.2 Основные пользовательские сценарии

### Сценарий A: фото → мемное видео через Kling

1. Пользователь открывает бота и нажимает «Создать видео».
2. В Mini App выбирает «Видео из фото».
3. Загружает своё фото через Telegram Mini App upload или отправляет фото боту.
4. Backend проверяет размер, MIME type, расширение, доступность файла и базовые параметры изображения.
5. Пользователь выбирает модель Kling, длительность, разрешение/режим, звук (если endpoint поддерживает) и вводит идею: например, «сделай мем, будто я торжественно вхожу на сцену под драматичную музыку».
6. Пользователь видит preview параметров и итоговую цену в Platform Credits.
7. Backend создаёт quote с фиксированной ценой и сроком действия.
8. После подтверждения backend атомарно резервирует Credits в Wallet.
9. Worker отправляет image-to-video запрос в Kling endpoint через fal.ai либо прямой Kling API.
10. Провайдер возвращает `request_id`/`task_id`; задача переводится в `QUEUED`/`PROCESSING`.
11. Статус приходит webhook-ом или проверяется через polling.
12. После успеха backend скачивает mp4 из временного URL провайдера, проверяет его и сохраняет в своё object storage.
13. Backend фиксирует фактическую provider cost, завершает резервирование Credits и отправляет видео в Telegram.
14. Пользователь видит результат, цену, дату и кнопку «Создать ещё».
15. При технической ошибке резерв освобождается; если оплата/списание уже окончательно проведено — выполняется возврат Platform Credits по правилам продукта. Telegram Stars refund обрабатывается отдельно и не подменяется внутренним возвратом.

### Сценарий B: text-to-video

Пользователь выбирает модель, пишет промпт, параметры и проходит тот же quote → reserve → submit → callback → store → deliver lifecycle без исходного фото.

### Сценарий C: пополнение Wallet

1. Пользователь выбирает пакет Credits.
2. Backend создаёт уникальный payment order.
3. Бот отправляет invoice с валютой `XTR`.
4. Backend проверяет `pre_checkout_query`.
5. Только после `successful_payment` начисляет Credits.
6. Сохраняет `telegram_payment_charge_id`, сумму, валюту, пользователя, пакет и исходный invoice payload.
7. Повторное событие не начисляет средства повторно.

---

# 2. Как именно фото попадает в Kling и возвращается видео

## 2.1 Требуемые аккаунты и ключи

Для запуска реальной генерации нужны аккаунты и API-доступы владельца платформы (не отдельные аккаунты каждого конечного пользователя):

1. **Telegram / BotFather** — создать bot, получить `TELEGRAM_BOT_TOKEN`, настроить Mini App URL и команды.
2. **fal.ai** — зарегистрировать аккаунт оператора, включить биллинг, получить `FAL_KEY`, пополнить баланс/настроить допустимую оплату по фактическому usage. Это наиболее простой путь для первого MVP с разными моделями через общий API.
3. **Kling AI Developer Platform** — альтернативный прямой путь: developer account, API credentials, покупка применимого API resource package. Обычная пользовательская подписка Kling не равна API access. Для MVP прямое подключение можно отложить.
4. **Cloudflare R2** — аккаунт и S3-compatible credentials для хранения исходников/видео. Создать bucket, `R2_ACCOUNT_ID`, access key, secret, bucket name, endpoint.
5. **VPS provider** — аккаунт хостинга и сервер.
6. **Домен и DNS** — домен для Mini App, API и webhook endpoint с HTTPS.
7. **Опционально Sentry / monitoring** — для ошибок и метрик.

Не хранить API keys в frontend, Mini App, Git, логах или переписке. Все секреты только на backend в Secret Manager или environment variables.

## 2.2 Вариант интеграции A — через fal.ai (рекомендуется для MVP)

У оператора один аккаунт fal.ai и один серверный `FAL_KEY`. Выбор конкретного endpoint идёт через backend adapter.

Пример endpoint image-to-video:

`fal-ai/kling-video/v2.5-turbo/pro/image-to-video`

На странице текущего endpoint указано: первые 5 секунд стоят $0.35, каждая дополнительная секунда — $0.07. Это стоимость inference через fal.ai на дату исследования, а не фиксированное навсегда предложение.

Для более сильной модели доступен endpoint:

`fal-ai/kling-video/v3/pro/image-to-video`

По текущей странице fal.ai: $0.112/сек без аудио, $0.168/сек с аудио, $0.196/сек с voice control; пример 5 секунд — $0.56 без аудио и $0.84 с аудио. Видео поддерживает 3–15 секунд; aspect ratio определяется стартовым изображением. Уточнять доступные параметры по актуальной схеме endpoint перед интеграцией.

### Как передать картинку

1. Mini App просит backend создать короткоживущий signed upload URL.
2. Клиент напрямую загружает исходное фото в приватный R2 bucket.
3. Backend сохраняет metadata: storage key, MIME, bytes, width, height, checksum, owner ID, consent flags.
4. Backend выдаёт короткоживущий signed GET URL, доступный API provider.
5. Worker отправляет этот URL в `start_image_url`/`image_url` с prompt и параметрами модели.
6. fal.ai ставит запрос в очередь и возвращает `request_id`, status/result/cancel URLs.
7. В запросе передаётся `fal_webhook` (или используется status polling).
8. После завершения worker забирает результат и незамедлительно копирует mp4 в R2: результатный URL fal имеет ограниченный срок хранения, не использовать его как постоянную ссылку для пользователя.

Пример формы вызова Kling 3 Pro через fal:

```ts
import { fal } from "@fal-ai/client";

const result = await fal.subscribe(
  "fal-ai/kling-video/v3/pro/image-to-video",
  {
    input: {
      start_image_url: signedImageUrl,
      prompt: "The person in the reference image performs a funny, exaggerated red-carpet entrance. Keep identity and facial features consistent. Comedic timing, smooth camera movement.",
      duration: "5",
      generate_audio: false
    }
  }
);

const providerVideoUrl = result.data.video.url;
```

Для production использовать queue submit + webhook, а не блокирующий `subscribe` на протяжении всей задачи. Схема полей и доступные значения должны читаться из актуального API reference соответствующей модели.

## 2.3 Вариант интеграции B — напрямую к Kling API

Kling Developer API image-to-video принимает prompt и стартовый кадр; документированный endpoint для Kling 3.0:

`POST /image-to-video/kling-3.0`

Авторизация: `Authorization: Bearer <KLING_API_KEY>`.

Изображение можно передать URL или Base64. Для описанной версии API указаны JPG/JPEG/PNG, максимум 50 MB, минимальная ширина и высота 300 px, aspect ratio между 1:2.5 и 2.5:1. В options доступен `callback_url`; затем задачу можно запросить по task ID/external task ID. Успешный результат содержит временный URL, который надо быстро скопировать в собственное хранилище. Точные ограничения и цену необходимо проверить для конкретной версии Kling/пакета.

Прямой API имеет смысл подключать, если:
- условия прямого доступа подходят оператору;
- unit pricing выгоднее gateway;
- есть нужные модели/возможности, которых нет у gateway;
- минимальная закупка ресурсов и условия оплаты приемлемы.

## 2.4 Как Telegram Bot получает фото

Два пути:

**Фото отправлено в чат бота:** Telegram Update содержит `file_id`. Backend вызывает `getFile`, скачивает оригинал/нужный размер и загружает в R2. У стандартного облачного Bot API `getFile` ограничен 20 MB на скачивание.

**Фото загружается в Mini App:** предпочтительный вариант для production. Backend выдаёт presigned URL; файл идёт напрямую в R2, минуя backend VPS. Это снижает нагрузку и не занимает RAM/CPU сервера.

Проверять формат по фактическим байтам, не только по расширению. Нужны лимиты upload size, pixel count, decompression bomb protection, virus/malware scanning where applicable, metadata stripping по политике приватности.

## 2.5 Как отправить готовое видео обратно в Telegram

1. Worker скачивает provider output по временному URL.
2. Проверяет HTTP status, MIME `video/mp4`, размер, duration и целостность.
3. Сохраняет mp4 в приватный R2 bucket.
4. Бот отправляет файл как `sendVideo` (или ссылку на скачивание).
5. Стандартный Telegram Bot API на текущей странице FAQ: скачивание ботом через `getFile` — до 20 MB; отправка файла ботом — до 50 MB. Для более крупных файлов можно дать безопасную signed download URL. Локальный Bot API Server повышает лимит upload до 2 GB, но усложняет эксплуатацию; не использовать в MVP, если нет необходимости.
6. Сохранять Telegram `file_id` после успешной отправки, чтобы повторно отправлять файл без новой загрузки, когда Telegram это позволяет.

## 2.6 Кто за что платит

Есть два независимых кошелька:

- **Кошелёк конечного пользователя:** Platform Credits в нашей БД. С него списывается цена генерации.
- **Provider balance:** средства владельца платформы на fal.ai или Kling API. Именно с них провайдер списывает реальную стоимость inference.

Например: пользователь оплачивает 45 внутренних Credits за генерацию; backend отправляет запрос в fal.ai; fal.ai списывает с аккаунта оператора $0.35 за 5-секундный Kling 2.5 Turbo Pro. Эти 45 Credits сами по себе не пополняют fal.ai. Оператор заранее поддерживает на provider account достаточный баланс/разрешённый billing limit.

Нельзя запускать генерацию, если у provider account нет допустимого лимита/баланса. Нужно контролировать provider usage, баланс, лимиты, rate limit и alert thresholds.

---

# 3. Провайдеры и цены для стартового исследования

Цены меняются. Все стоимости ниже — исследовательский snapshot на 26.11.2026; перед production Claude должен повторно проверить официальные страницы, endpoint schema, доступность и коммерческие условия.

| Модель / endpoint | Сценарий | Текущий ориентир API cost | Ссылка |
|---|---|---:|---|
| Kling 2.5 Turbo Pro Image-to-Video через fal | 5 sec | $0.35 первые 5 sec; $0.07 за дополнительную секунду | https://fal.ai/models/fal-ai/kling-video/v2.5-turbo/pro/image-to-video |
| Kling 3.0 Pro Image-to-Video через fal | 5 sec, audio off | $0.56 | https://fal.ai/models/fal-ai/kling-video/v3/pro/image-to-video |
| Kling 3.0 Pro Image-to-Video через fal | 5 sec, audio on | $0.84 | тот же endpoint |
| Kling 3.0 Pro voice control через fal | 5 sec | $0.98 | тот же endpoint |
| Kling 4.0 Image-to-Video через fal | 5 sec, 720p | $0.785 | https://fal.ai/models/kling/v4/image-to-video |
| Kling 4.0 Image-to-Video через fal | 5 sec, 1080p | $1.175 | тот же endpoint |
| Veo 3.1 через fal | 5 sec, 720/1080p no audio | $1.00 | https://fal.ai/models/fal-ai/veo3.1 |
| Veo 3.1 через fal | 5 sec, 720/1080p with audio | $2.00 | тот же endpoint |
| Seedance 2.5 US через fal | тарификация по параметрам/токенам | перепроверить endpoint pricing и реальные usage invoice | https://fal.ai/seedance-2.0 |

**Рекомендация MVP:** начать с Kling 2.5 Turbo Pro image-to-video как более дешёвого smoke-test endpoint и Kling 3.0 Pro как основной функции после теста качества. Сразу включить только 1–2 модели. Veo/Seedance добавлять после unit economics, региональной проверки и проверки коммерческой лицензии.

Не считайте fal.ai и Kling двумя независимыми генераторами, если один endpoint fal работает на модели Kling. В каталоге хранить отдельно `model_vendor` и `api_gateway`.

---

# 4. Экономика и Pricing Engine

## 4.1 Три разных валюты/стоимости

1. `XTR` — Telegram Stars, фактически уплаченные пользователем боту.
2. `PLATFORM_CREDIT` — внутренние единицы, которые пользователь тратит в нашем сервисе.
3. `USD_PROVIDER_COST` — реальная стоимость inference, выставленная провайдером платформе.

Не применять фиксированное равенство `1 Star = 1 Credit = $0.01`.

По текущим Telegram Bot Platform Developer Terms указан ориентир вознаграждения разработчика $0.013 за Star. Telegram отмечает, что размер reward определяется Telegram, может меняться и не связан напрямую с тем, сколько пользователь заплатил за Star в своей стране. Средства могут быть недоступны для rewards/ads до 21 дня. Доступность получения reward через Fragment зависит от пользователя/страны и требований. Перед запуском проверить соответствие оператора и юрисдикции.

## 4.2 Формула минимальной цены

Пусть:

- `C_api` — фактическая себестоимость генерации в USD;
- `C_storage` — storage/egress/operations, распределённые на один ролик;
- `C_infra` — доля VPS, базы и мониторинга;
- `C_mod` — затраты на moderation;
- `C_failure` — резерв на ошибки/неуспешные биллинговые задачи;
- `C_support` — доля поддержки;
- `R_star` — текущая опубликованная ставка reward на Star, с проверкой доступности для оператора;
- `M` — целевая валовая маржа.

`C_total = C_api + C_storage + C_infra + C_mod + C_failure + C_support`

`Required_XTR_equivalent = ceil(C_total / (R_star * (1 - M)))`

Это расчётный нижний ориентир, а не юридически/финансово гарантированная выручка. Исключить налоги и платежные/операционные расходы из формулы нельзя — добавить их как параметры, если они применимы.

## 4.3 Пример при целевой марже 40%

Только для иллюстрации, при `R_star = $0.013` и без инфраструктурных/налоговых затрат:

| API cost | Минимальный XTR-equivalent при 40% margin | Reward-equivalent | Валовая прибыль до прочих расходов |
|---:|---:|---:|---:|
| $0.35 | 45 XTR | $0.585 | $0.235 |
| $0.56 | 72 XTR | $0.936 | $0.376 |
| $0.84 | 108 XTR | $1.404 | $0.564 |
| $0.785 | 101 XTR | $1.313 | $0.528 |
| $1.175 | 151 XTR | $1.963 | $0.788 |
| $2.00 | 257 XTR | $3.341 | $1.341 |

`XTR-equivalent` здесь — аналитический эквивалент вознаграждения разработчика, а не утверждение о фактической розничной цене Stars для клиента. Для внутреннего Credits-пакета необходимо дополнительно учитывать коэффициент `XTR paid / Credits granted` и бонусные кредиты: бонусы уменьшают effective revenue per Credit.

**Запрет на бонусы до подтверждения экономики.** На старте не предлагать бесплатные дополнительные Credits, пока не будет расчёта стоимости каждой генерации и фактической выручки.

## 4.4 Wallet pricing rules

- Пользователь покупает один из конфигурируемых пакетов XTR → Platform Credits.
- Каждый пакет содержит `xtr_amount`, `credits_amount`, `bonus_credits`, `effective_rate`, `active_from`, `active_to`, `enabled`.
- Quote фиксирует модель, длительность, разрешение, аудио, цену в Credits, provider cost estimate, effective pricing version, expiry time.
- Если цена модели изменилась после quote, подтверждённый quote не пересчитывается.
- Wallet credits reserve выполняется в одной DB transaction.
- Списание при успехе — capture. При provider failure согласно политике — release или refund.
- Учитывать стоимость API даже для задач, которые в итоге не дали валидный файл, если провайдер всё же выставил счёт. Создать failure reserve и анализировать реальные invoices.

## 4.5 Контроль экономики

Admin Dashboard:
- топ-апы XTR и их charge IDs;
- ожидаемое Star reward и funds pending availability;
- купленные, бонусные, зарезервированные, потраченные и возвращённые Credits;
- количество и процент успешных/неуспешных задач;
- provider actual cost, estimated cost, разница estimate/fact;
- gross revenue estimate, gross profit, margin;
- прибыль по модели, endpoint, resolution, duration;
- расходы на storage, VPS, monitoring;
- refund rate, repeat purchase rate, ARPPU.

Не показывать `gross profit` как чистую прибыль. Не считать reward доступной денежной выручкой до подтверждения права и доступности вывода.

---

# 5. Аналитика инфраструктуры: что покупать и что НЕ покупать

## 5.1 Главный вывод

**Не покупать GPU VPS для MVP.** Kling/Veo/Seedance генерируют видео в инфраструктуре API-провайдера. Собственный сервер не рендерит видео: он занимается авторизацией, Telegram webhook, Mini App API, Wallet, PostgreSQL, очередью, оповещениями, загрузкой/скачиванием и копированием файлов в object storage.

GPU понадобится только если позже решим запускать собственные open-source video models, локальные moderation models или тяжёлую post-processing pipeline. Это отдельный проект и другой бюджет.

## 5.2 Текущие ориентиры VPS (проверить наличие/финальную цену при заказе)

| Провайдер / план | Конфигурация | Цена на дату проверки | Что учитывать |
|---|---|---:|---|
| Hetzner CX33 | 4 shared x86 vCPU, 8 GB RAM, 80 GB disk | около $9.99/mo + $0.60 IPv4, VAT отдельно; зависит от DC/доступности | Хороший price/performance для MVP; проверь stock, VAT, transfer и actual product availability |
| Hetzner CX23 | 2 shared x86 vCPU, 4 GB RAM, 40 GB disk | около $5.49/mo + $0.60 IPv4, VAT отдельно | Минимальный pilot; мало места/запаса при росте |
| Hetzner CAX11 | 2 shared ARM vCPU, 4 GB RAM, 40 GB disk | около $6.99/mo + $0.60 IPv4, VAT отдельно | ARM64; проверить Docker images, Node native deps, FFmpeg packages |
| Contabo Cloud VPS 4 | 4 vCPU, 8 GB RAM, 100 GB SSD, 200 Mbps | на странице цены рекламный план от ~$5.28/mo на долгом контракте; monthly renewal/term надо проверить | Низкая цена; проверить срок контракта, renewal, CPU contention, backup terms и SLA |
| Contabo Cloud VPS Plus 4 | 4 AMD EPYC vCPU, 8 GB RAM, 150 GB NVMe, 500 Mbps | около $13/mo (регион/валюта/налог/срок влияют) | Более интересный вариант по заявленным NVMe/CPU, проверить финальную checkout price |
| DigitalOcean Basic | 2 vCPU, 4 GiB, 80 GB SSD | $24/mo | Дороже, но простая инфраструктура и понятная платформа; текущая таблица тарифа |
| Scaleway DEV1-M | 3 vCPU, 4 GB, 300 Mbps | около €14.74/mo без налогов | Альтернатива европейского хостинга; по цене выше минимума |

Официальные/первичные страницы и live pricing приведены в разделе источников. Текущие specs CX23/CX33 сверены с live product metadata (сторонний монитор, а не официальный прайс-лист); цену брать только с официальной страницы Hetzner. Стандартные публичные цены не являются офертой; checkout может добавить VAT, IPv4, резервное копирование, snapshots, storage или налоги. Долгосрочные promotional prices не сравнивать напрямую с month-to-month renewal.

## 5.3 Рекомендованная покупка для MVP

**Предпочтительный стартовый сервер:** x86 VPS с 4 vCPU / 8 GB RAM / 80–150 GB SSD/NVMe.

Кандидаты:

1. **Самый дешёвый вариант при согласии на долгий контракт:** Contabo Cloud VPS 4 — 4 vCPU / 8 GB / 100 GB SSD; промо-цена на странице может требовать длительного срока (в сравнительных листингах указывается 24 месяца), месячный renewal может быть выше. Не покупать, пока checkout не покажет полную цену, срок и renewal.
2. **Лучший бюджетный баланс, если есть stock:** Hetzner CX33 — 4 shared x86 vCPU / 8 GB / 80 GB, ориентир $9.99 + $0.60 IPv4 без VAT. В наблюдаемой доступности на дату проверки CX33 был ограничен/распродан в части DC; наличие часто меняется.
3. **Более производительный диск/порт:** Contabo Cloud VPS Plus 4 — 4 AMD EPYC vCPU / 8 GB / 150 GB NVMe / 500 Mbps, около $13/mo по текущей странице региона.
4. **Удобство вместо минимальной цены:** DigitalOcean 4 GiB — $24/mo.

Не заказывать самый маленький 1 GB VPS для production. На нём не стоит одновременно размещать Mini App, API, worker, PostgreSQL и Redis.

## 5.4 Минимальная инфраструктура и ориентировочный ежемесячный бюджет

MVP, один регион, один VPS:

- VPS 4 vCPU / 8 GB: ориентир $10–13/mo (перед покупкой сверить цену и налог).
- Cloudflare R2: первые 10 GB-month standard storage включены; далее $0.015/GB-month; egress в публичной таблице — бесплатно. Class A/B operations оплачиваются сверх free allowance.
- PostgreSQL: self-host на VPS + ежедневный encrypted backup в R2; на staging можно использовать Neon Free.
- Redis: self-host на том же VPS на первом этапе; альтернативно Upstash Free или PAYG, но не добавлять платный managed Redis без необходимости.
- Domain: отдельная годовая стоимость, зависит от TLD/registrar.
- Monitoring: начать с бесплатных лимитов Sentry/аналога или self-host logs; проверять фактические планы.
- Provider API: отдельный переменный бюджет fal/Kling; он почти наверняка будет значительно больше стоимости VPS при росте генераций.

Ориентир инфраструктурных фиксированных расходов без AI usage: примерно $12–25/mo для небольшого MVP при дешёвом VPS, небольшом объёме R2 и собственном PostgreSQL/Redis. Это бюджетный план, а не гарантия полного production SLA; backups, налог, домен и резервные мощности могут увеличить сумму.

## 5.5 Эволюция серверов

- **Dev / demo:** 2 vCPU / 4 GB — приложение, mock provider, небольшая тестовая БД.
- **MVP production:** 4 vCPU / 8 GB — один VPS: reverse proxy, API, bot, worker, PostgreSQL, Redis; R2 отдельно.
- **Рост:** 8 vCPU / 16 GB или несколько instances; вынести PostgreSQL в managed database; отдельный worker pool; Redis отдельно; добавить monitoring/alerts; масштабировать concurrency ограничениями provider API.
- **Высокий трафик:** autoscaling workers и несколько зон, managed Postgres с PITR, отдельные очереди по provider/model, CDN/download strategy.

Число параллельных генераций ограничивается в первую очередь provider account limits, бюджетом и rate limits, а не CPU VPS. На сервере нужен rate limiter/semaphore per provider/model.

## 5.6 База данных и очередь

- **PostgreSQL** хранит users, wallets, ledger, payments, quotes, generations, jobs, provider usage, audit.
- На старте можно self-host PostgreSQL на том же VPS, но делать регулярные encrypted backups и проверять restore.
- Neon Free (для dev/staging, не финансы production без оценки SLA): текущий free allowance включает 100 CU-hours/project/month, до 2 CU, 1 GB storage/project, 5 GB network transfer и scale-to-zero после 5 минут inactivity.
- **Redis + BullMQ** — очередь задач, retry, delayed jobs, rate limiting. На первом этапе Redis можно разместить на том же VPS. Upstash Free предлагает 250 MB, 500K commands/month, 10 GB monthly bandwidth; Pay-as-you-go — $0.20/100K commands, детали тарифов перепроверить.

## 5.7 Object storage

**Cloudflare R2 — рекомендуемый кандидат.**

Текущая стандартная цена: $0.015 per GB-month; бесплатное использование — 10 GB-month, 1M Class A operations и 10M Class B operations; egress из R2 — без платы за трафик на опубликованной pricing page.

Использовать приватный bucket и short-lived presigned URLs. Не хранить постоянные публичные URL исходных фотографий. Настроить lifecycle policy и удаление файлов.

## 5.8 Почему не нужен собственный GPU

Не запускать Kling/Veo/Seedance на своём VPS. Это коммерческие внешние модели; вызов идёт по API. GPU VPS нужен лишь для собственной модели inference. В MVP покупка GPU увеличит фиксированные затраты и операционную сложность без необходимости.

---

# 6. Техническая архитектура

## 6.1 Рекомендуемый стек

Monorepo, pnpm workspaces:

- Frontend Mini App: Vue 3, TypeScript, Vite, Pinia, Vue Router, Telegram Mini Apps SDK.
- Backend: Node.js + TypeScript; NestJS или Fastify (выбрать после короткого ADR; модульный монолит).
- Telegram Bot: grammY.
- ORM: Prisma.
- DB: PostgreSQL.
- Queue: Redis + BullMQ.
- Storage: Cloudflare R2 (S3 API).
- Validation: Zod/class-validator.
- Logging: pino, correlation/request IDs.
- Monitoring: Sentry + health endpoints + uptime monitor.
- Deployment: Docker Compose для MVP; reverse proxy Nginx/Caddy; TLS; CI/CD.

## 6.2 Логические модули

- AuthModule (Telegram WebApp authentication).
- UsersModule.
- WalletModule.
- PaymentsModule.
- PricingModule.
- ModelsCatalogModule.
- ProvidersModule.
- GenerationModule.
- MediaAssetsModule.
- ModerationModule.
- NotificationsModule.
- AdminModule.
- AuditModule.
- SupportModule.

## 6.3 Архитектурный поток

```mermaid
flowchart TD
  U[Telegram User] --> T[Telegram Bot / Mini App]
  T --> API[Backend API]
  API --> AUTH[Validate Telegram initData]
  AUTH --> Q[Quote and Price Engine]
  Q --> W[Wallet: reserve Credits]
  W --> DB[(PostgreSQL Ledger)]
  API --> R2[(Private Object Storage R2)]
  API --> QUEUE[Redis / BullMQ]
  QUEUE --> WORKER[Generation Worker]
  WORKER --> ROUTER[Provider Router]
  ROUTER --> FAL[fal.ai Gateway]
  ROUTER --> KLING[Kling Direct API]
  ROUTER --> VEO[Veo / Other Providers]
  FAL --> CALLBACK[Webhook / Polling]
  KLING --> CALLBACK
  VEO --> CALLBACK
  CALLBACK --> WORKER
  WORKER --> R2
  WORKER --> W2[Wallet Capture or Release]
  W2 --> DB
  WORKER --> BOT[Telegram sendVideo / Download Link]
  BOT --> U
```

## 6.4 Не использовать микросервисы на старте

Начать с модульного монолита + отдельный worker process из того же monorepo. Разделение сервисов разрешается позже при появлении конкретных нагрузочных причин.

---

# 7. Структура репозитория

```text
apps/
  mini-app/              # Vue 3 Telegram Mini App
  api/                   # Backend REST API + Telegram webhook
  bot/                   # grammY bot commands, invoices, notifications
  worker/                # BullMQ workers, provider callbacks and jobs
  admin/                 # Admin UI (можно как route внутри mini-app на MVP)
packages/
  db/                    # Prisma schema, migrations, seed
  contracts/             # Zod schemas and shared types
  providers/              # Kling/Fal/Veo adapters
  pricing/                # Quote and price calculation
  wallet/                 # Ledger and wallet domain
  telegram/               # Telegram Bot/Mini App helpers
  config/                 # Environment config
  observability/          # Logger/metrics
infra/
  docker/
  nginx/
  scripts/
  backup/
docs/
  REFERENCE_AUDIT.md
  PROVIDERS_RESEARCH.md
  PROVIDER_PRICING.md
  UNIT_ECONOMICS.md
  SERVER_COST_ANALYSIS.md
  IMAGE_TO_VIDEO_FLOW.md
  ARCHITECTURE.md
  DATABASE_SCHEMA.md
  ER_DIAGRAM.md
  SECURITY.md
  TELEGRAM_STARS_COMPLIANCE.md
  SETUP.md
  DEPLOYMENT.md
  OPERATIONS.md
```

---

# 8. База данных — обязательные сущности

Использовать PostgreSQL, UUID primary keys, UTC timestamps, explicit enums, FK constraints, indexes and unique idempotency keys.

## 8.1 Основные таблицы

- `users`: id, status, locale, created_at, deleted_at.
- `telegram_accounts`: user_id, telegram_id (unique), username, first_name, last_name, language_code, is_premium.
- `user_consents`: user_id, terms_version, privacy_version, media_processing_consent, consented_at, source.
- `wallet_accounts`: user_id (unique), status, cached_available, cached_reserved, updated_at.
- `wallet_transactions`: id, user_id, type, status, reference_type, reference_id, idempotency_key (unique), created_at.
- `wallet_entries`: transaction_id, account_id, amount, currency (`PLATFORM_CREDIT`), debit/credit direction. Ledger entries append-only.
- `wallet_holds`: generation_id, user_id, amount, status, created_at, captured_at, released_at.
- `topup_packages`: name, xtr_amount, credits_amount, bonus_credits, active_from, active_to, enabled, version.
- `payment_orders`: id, user_id, package_id, xtr_amount, currency (`XTR`), status, invoice_payload (unique), telegram_payment_charge_id (unique nullable), provider_payment_charge_id, created_at.
- `payment_events`: source, update_id/event_id unique, payload_hash, processed_at, status.
- `refunds`: payment_order_id, generation_id nullable, xtr_amount nullable, credits_amount nullable, reason, status, telegram_refund_id, created_at.
- `providers`: id, vendor_name, gateway_name, account_ref, status, region, created_at.
- `provider_credentials`: secret reference only, never plaintext API key in DB; preferably external secret manager/env.
- `ai_models`: id, provider_id, vendor, model_id, display_name_ru, description_ru, status, endpoint, pricing_version_id.
- `model_capabilities`: model_id, modes, durations, resolutions, aspect_ratios, audio support, reference limits, other JSON schema.
- `model_pricing_versions`: model_id, valid_from, valid_until, pricing_formula, provider_price_snapshot, target_margin, active.
- `assets`: id, user_id, storage_key, media_type, mime_type, size_bytes, checksum, width, height, status, retention_until, consent_id.
- `generation_quotes`: id, user_id, model_id, settings_json, price_credits, provider_cost_estimate_usd, pricing_version_id, expires_at, accepted_at.
- `generation_requests`: id, user_id, quote_id, model_id, provider_id, prompt_original, prompt_final, status, reserved_credits, captured_credits, provider_cost_estimate, provider_cost_actual, error_code, created_at, completed_at.
- `generation_inputs`: generation_id, asset_id, input_role, sort_order.
- `provider_jobs`: generation_id, provider_task_id, gateway_request_id, status_url, result_url (temporary, restricted), webhook_secret_ref, attempt, provider_status, submitted_at, completed_at.
- `provider_usage_events`: generation_id, provider_id, request_id, usage_json, amount_usd, currency, invoice_ref, observed_at.
- `generation_outputs`: generation_id, asset_id, storage_key, mime_type, size_bytes, duration_seconds, width, height, telegram_file_id, created_at.
- `webhook_events`: provider, event_id/idempotency key, signature_verified, payload_hash, processed_at, status.
- `support_tickets`: user_id, payment_order_id nullable, generation_id nullable, status, category, created_at.
- `admin_audit_logs`: admin_id, action, target_type, target_id, before_json, after_json, created_at.

## 8.2 Ledger rules

- Запрещено менять финансовый баланс простым SQL UPDATE без ledger transaction.
- Все financial operations выполняются транзакционно.
- Неизменяемый журнал — источник истины.
- `cached_available` — только cache; сверять с ledger.
- `wallet_holds` резервирует Credits атомарно под lock / serializable strategy.
- Двойной submit и двойной webhook должны приводить к одному результату.
- Суммы хранить в целочисленных минимальных единицах; избегать floating point для денег.
- Provider costs хранить decimal или micros с currency code и snapshot rate source.

---

# 9. Backend API и статусы

Минимальные routes:

- `POST /api/auth/telegram` — проверить initData и создать/обновить сессию.
- `GET /api/me` — профиль и wallet summary.
- `GET /api/models` — каталог enabled models and capabilities.
- `POST /api/assets/upload-url` — signed upload URL.
- `POST /api/assets/complete` — подтвердить загрузку и проверить metadata.
- `POST /api/generations/quote` — рассчитать цену.
- `POST /api/generations` — принять quote, резервировать Credits, создать job.
- `GET /api/generations/:id` — статус/результат.
- `GET /api/generations` — история с pagination.
- `POST /api/wallet/topups` — создать Stars invoice/order.
- `GET /api/wallet/ledger` — история кредитов.
- `POST /api/webhooks/telegram` — Telegram bot updates.
- `POST /api/webhooks/providers/:provider` — provider callback; signature/auth check.
- `GET /api/health` и `/api/ready`.

Generation statuses:

`DRAFT → QUOTED → AWAITING_CONFIRMATION → RESERVED → QUEUED → SUBMITTED → PROCESSING → SUCCEEDED`

Ошибочные/альтернативные состояния:

`FAILED`, `CANCELLED`, `TIMED_OUT`, `REFUND_PENDING`, `REFUNDED`, `REVIEW_REQUIRED`.

У provider job — отдельный статус, не смешивать со статусом пользовательского заказа.

---

# 10. Безопасность, приватность и модерация

- Проверять Telegram Mini App `initData` на сервере криптографически; не доверять `initDataUnsafe`.
- Проверять подлинность Telegram webhook и provider callbacks.
- Для каждого webhook — signature verification, timestamp tolerance, idempotency, replay protection.
- API keys только в secret storage.
- R2 bucket private by default; доступ по коротким signed URLs.
- Не логировать prompt с чувствительными данными, личные фото, API keys и полные webhook payloads без редактирования.
- Rate limiting по user, IP, provider и модели.
- Max file size, MIME sniffing, dimensions, decompression-bomb protection, optional malware scanning.
- Удаление исходных фото по умолчанию через разумный короткий retention window (например, 24 часа после финализации), если user не сохраняет input. Срок должен отображаться в Privacy Policy и быть настраиваемым.
- Результаты хранить ограниченный срок (например, 30 дней), если не включено сохранение в библиотеку пользователя.
- Предусмотреть удаление пользователя/данных, экспорт данных и поддержку запросов на удаление.
- Проверить коммерческие условия AI-провайдеров, обработку/retention input images и запрет использования пользовательских файлов для обучения, если такие настройки доступны.
- Пользователь подтверждает, что имеет право загружать фото и разрешение на использование изображения человека, если применимо.
- Запретить сексуальные изображения несовершеннолетних, несанкционированные интимные deepfake, эксплуатацию, harassment и прочий запрещённый контент.
- Для мемов с чужой фотографией требовать право/согласие или использовать публично допустимый контент; отдельно модерировать политические, медицинские и иные чувствительные deepfakes.
- Реализовать report flow и moderation hold до provider submission при сомнительных случаях.

---

# 11. Telegram Bot / Mini App UX

## Bot commands

- `/start`
- `/help`
- `/profile`
- `/history`
- `/paysupport`
- `/terms`
- `/privacy`

Main menu:
- Создать видео
- Мои генерации
- Кошелёк
- Пополнить баланс
- Шаблоны (после MVP)
- Поддержка

## Mini App screens

1. Home.
2. Model catalog.
3. Generation editor.
4. Photo/reference upload.
5. Prompt editor / enhancer.
6. Quote/confirmation.
7. Generation progress.
8. Result preview.
9. History.
10. Wallet / top-up packages.
11. Ledger history.
12. Profile / privacy / terms.
13. Support.

Показывать реальные параметры конкретной модели. Не отображать fake progress percentage; показывать статусы и позицию в очереди, если provider её возвращает.

---

# 12. DevOps и production deployment

## 12.1 Docker Compose services

- `nginx` / `caddy`.
- `mini-app` static frontend or web server.
- `api`.
- `bot` or bot module inside API.
- `worker`.
- `postgres`.
- `redis`.
- optional `prometheus/grafana` or external monitoring.

В MVP можно использовать один VPS и Docker Compose, но БД и Redis должны иметь persistent volumes. R2 — внешнее object storage.

## 12.2 Backup

- Daily encrypted PostgreSQL backup to separate object storage bucket/prefix.
- Keep a minimum rolling retention, e.g. 7 daily + 4 weekly (final policy configurable).
- Test restore at least monthly before production scale.
- R2 bucket versioning/object lifecycle depending cost.
- Store infra configs and database migrations in Git.
- Never store secrets in backups unless encrypted.

## 12.3 Observability

Track:
- API latency / error rate.
- Mini App errors.
- bot update lag.
- queue length / wait time.
- generation duration by provider/model.
- provider errors and failed billable requests.
- wallet reserve/release mismatches.
- duplicate payment events.
- provider balance / spending alerts.
- database size and connection pool.
- R2 storage usage.

Alert on:
- provider balance low;
- queue stuck;
- generation provider failure spike;
- webhook signature failures;
- wallet ledger reconciliation mismatch;
- backup failure;
- unusually high cost per user.

---

# 13. План реализации Claude Opus

Работай в следующем порядке. Не пытайся сделать весь production продукт одним огромным commit.

### Phase 0 — Research / Validate

1. Повторно проверить цены и API schema каждого выбранного endpoint.
2. Составить provider comparison.
3. Проверить, доступен ли аккаунт провайдера и коммерческое использование оператору.
4. Проверить Telegram Stars wallet top-up compliance.
5. Проверить страну оператора, страну пользователей, personal-data/localization requirements.
6. Составить список непроверенных предположений.

Deliverables: `docs/PROVIDERS_RESEARCH.md`, `docs/UNIT_ECONOMICS.md`, `docs/SERVER_COST_ANALYSIS.md`, `docs/COMPLIANCE_CHECKLIST.md`.

### Phase 1 — Architecture

- Product requirements.
- System context and sequence diagrams.
- Database ERD.
- Wallet and ledger design.
- Provider adapters.
- Price engine.
- Security threat model.
- ADR decisions.

### Phase 2 — Foundation

- Monorepo.
- Docker Compose.
- Postgres/Prisma migrations.
- Redis/BullMQ.
- Config validation.
- Logging and health checks.

### Phase 3 — Telegram

- BotFather setup documentation.
- Bot commands and webhook.
- Mini App shell.
- `initData` validation.
- User registration and consent.

### Phase 4 — Wallet and Stars

- Top-up packages.
- Stars invoice flow.
- successful_payment verification.
- Ledger and idempotency.
- Quote/reserve/capture/release.
- Support and refund flows.
- Automated financial tests.

### Phase 5 — Image upload and first Kling endpoint

- Signed R2 uploads.
- Asset metadata and validation.
- fal.ai account configuration using `FAL_KEY`.
- Kling 2.5 Turbo Pro or Kling 3.0 Pro image-to-video adapter.
- Queue submission and webhook.
- Download result to R2.
- Telegram delivery.
- Failure path and refund credits.

### Phase 6 — Multi-model catalog

- Add second model (e.g. Kling 4.0 or Veo Fast) after cost/quality check.
- Dynamic capabilities.
- Dynamic pricing.
- Provider routing.

### Phase 7 — Admin and operations

- Admin panel.
- Pricing editor.
- Provider balance/cost view.
- Financial analytics.
- User support/admin audit.

### Phase 8 — QA / security / launch

- Unit/integration/E2E tests.
- Payment duplicate webhook tests.
- Concurrent wallet spending tests.
- Provider timeout/retry tests.
- Large input/output file tests.
- Abuse and moderation tests.
- Backup restore.
- Production deployment with explicit approval.

---

# 14. Acceptance criteria MVP

MVP не считается готовым, пока не проходят все проверки:

1. Новый Telegram user открывает Mini App.
2. Сервер валидирует raw initData и не доверяет initDataUnsafe.
3. Пользователь принимает актуальную версию Terms/Privacy.
4. Пользователь загружает изображение; backend проверяет файл и сохраняет приватно.
5. Пользователь видит каталог только реально доступных моделей.
6. Quote возвращает цену и срок действия.
7. Wallet reserve выполняется атомарно.
8. Повторный запрос не резервирует Credits дважды.
9. Generation job отправляется провайдеру только после проверки резерва.
10. Provider callback signature проверяется.
11. Повторный callback не создаёт повторный capture.
12. Успешный video output сохраняется в собственное хранилище до истечения provider URL.
13. Бот отправляет видео до Telegram upload limit либо выдаёт signed download link.
14. При технической ошибке резерв освобождается по policy.
15. Provider actual cost записывается отдельно от пользовательской цены.
16. История показывает модель, prompt (в пределах privacy policy), статус, дату и Credits spent.
17. Admin видит стоимость и прибыль по модели.
18. Изменение прайса не меняет уже подтверждённый quote.
19. Повторный Stars webhook не начисляет Credits повторно.
20. Баланс после каждой финансовой операции сверяется с ledger.
21. Удаление исходного фото по retention policy работает автоматически.
22. Все основные сценарии интерфейса работают на русском языке.

---

# 15. Обязательные документы в репозитории

- `README.md`
- `AGENTS.md`
- `PROJECT_OVERVIEW.md`
- `PRODUCT_SPEC.md`
- `ARCHITECTURE.md`
- `DATABASE_SCHEMA.md`
- `ER_DIAGRAM.md`
- `PROVIDERS_RESEARCH.md`
- `PROVIDER_PRICING.md`
- `UNIT_ECONOMICS.md`
- `SERVER_COST_ANALYSIS.md`
- `IMAGE_TO_VIDEO_FLOW.md`
- `WALLET_SPECIFICATION.md`
- `TELEGRAM_STARS_COMPLIANCE.md`
- `SECURITY.md`
- `PRIVACY_AND_RETENTION.md`
- `SETUP.md`
- `DEPLOYMENT.md`
- `OPERATIONS.md`
- `CURRENT_STATE.md`
- `TODO.md`

# 16. Правила работы Claude Opus

- Сначала прочитай всю существующую структуру проекта и текущий Git status.
- Не удаляй файлы без необходимости.
- Не заменяй текущий стек без ADR и обоснования.
- Не создавай фиктивные API responses и не выдумывай endpoint parameters.
- Для любой текущей цены указывай дату проверки и source URL.
- Если документация provider противоречит цене на pricing page, остановись и зафиксируй расхождение.
- Не запускай платные API requests без явного разрешения владельца.
- Пока API keys отсутствуют, реализуй mock provider и contract tests.
- После каждой фазы запускай tests, lint, typecheck и build.
- Обновляй `CURRENT_STATE.md`, `TODO.md` и `AGENTS.md`.
- Используй реальные async queues и idempotency, а не `setTimeout` для имитации обработки.
- Не делай production deploy, не покупай сервер и не оплачивай сервисы без отдельного подтверждения владельца.
- В конце каждого этапа показывай созданные/изменённые файлы, тесты, риски и следующий шаг.

**Итоговая цель:** рабочий Telegram Mini App на русском языке, в котором пользователь загружает фото, выбирает Kling (и затем другие модели), видит точную стоимость, оплачивает Credits из Wallet, получает готовый mp4 обратно в Telegram, а владелец платформы видит реальные расходы API, финансовый ledger и прибыльность каждой модели.

---

# Приложение A. Список аккаунтов и ключей для запуска

| Сервис | Что создать | Что получить | Для чего |
|---|---|---|---|
| Telegram / BotFather | Bot и Mini App | `TELEGRAM_BOT_TOKEN`, bot username, app URL settings | Telegram интерфейс, webhooks, invoices |
| fal.ai | Operator account, billing | `FAL_KEY` | Запросы Kling/Veo/Seedance через gateway |
| Kling Developer (optional) | Developer account, API resource package | `KLING_API_KEY` | Прямые запросы к Kling API |
| Cloudflare | R2 bucket and API token | account ID, access key, secret, endpoint | Хранение изображений и видео |
| VPS provider | Cloud account/server | SSH key, server IP | Backend/DB/Redis/worker |
| Domain/DNS | Domain | DNS access | HTTPS Mini App/API/webhooks |
| Monitoring (optional) | Sentry or equivalent | DSN | Error reporting |

API keys принадлежат оператору платформы. Пользователь Telegram не должен вводить ключи Kling/fal и не должен иметь аккаунт у AI-провайдера.

# Приложение B. Официальные и проверенные источники

Дата проверки: 26 ноября 2026 г. Цены/доступность могут изменяться; перед покупкой/production повторно проверить.

## Kling AI

- Developer platform: https://kling.ai/dev
- Image-to-video API reference (Kling 3.0): https://kling.ai/document-api/apiReference/model/imageToVideo
- Kling API quick start: https://kling.ai/document-api/quickStart/userManual
- Kling API updates: https://kling.ai/document-api/updates/api

## fal.ai

- Image-to-video model catalog: https://fal.ai/explore/image-to-video-apis
- Kling 2.5 Turbo Pro image-to-video pricing: https://fal.ai/models/fal-ai/kling-video/v2.5-turbo/pro/image-to-video
- Kling 3.0 Pro image-to-video pricing/schema: https://fal.ai/models/fal-ai/kling-video/v3/pro/image-to-video
- Kling 4.0 image-to-video: https://fal.ai/models/kling/v4/image-to-video
- Veo 3.1: https://fal.ai/models/fal-ai/veo3.1
- Queue API submit: https://fal.ai/docs/api-reference/inference-api/queue/submit
- Queue API result: https://fal.ai/docs/api-reference/inference-api/queue/result
- Pricing: https://fal.ai/pricing

## Hosting / storage / database

- Hetzner price changes and cloud server prices: https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/
- Hetzner primary IPv4 pricing: https://docs.hetzner.com/cloud/servers/primary-ips/overview/
- Hetzner CX23 specs/observed stock (third-party live monitor): https://hetzner.thegoated.dev/servers/cx23
- Hetzner CX33 specs/observed stock (third-party live monitor): https://hetzner.thegoated.dev/servers/cx33
- Contabo pricing: https://contabo.com/en-us/pricing/
- DigitalOcean Droplet pricing: https://www.digitalocean.com/pricing/droplets
- Scaleway virtual instances pricing: https://www.scaleway.com/en/pricing/virtual-instances/
- Cloudflare R2 pricing: https://developers.cloudflare.com/r2/pricing/
- Upstash Redis pricing: https://upstash.com/pricing/redis
- Neon free plan quota: https://neon.com/pricing (and current quota details: https://github.com/neondatabase/website/blob/main/content/faqs/free-plan-limits-and-quotas.md)

## Telegram

- Bot Payments API for digital goods and services / Stars: https://core.telegram.org/bots/payments-stars
- Bot Developer Terms: https://telegram.org/tos/bot-developers
- Telegram Stars Terms: https://telegram.org/tos/stars
- Bot API: https://core.telegram.org/bots/api
- Bot FAQ / file size limits: https://core.telegram.org/bots/faq
- Mini Apps and initData: https://core.telegram.org/bots/webapps

