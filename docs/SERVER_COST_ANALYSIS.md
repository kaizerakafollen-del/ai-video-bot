# SERVER_COST_ANALYSIS — инфраструктура MVP (Phase 0)

**Дата проверки:** 2026-12-02. Цены без НДС, если не указано иное. Статусы: ✅ VERIFIED (прочитано с официальной страницы), 🟡 SNIPPET (официальная страница рендерится JS, цифры из поискового сниппета), 🔴 UNVERIFIED.

## 1. Профиль нагрузки MVP

Сервер **не рендерит видео** — генерация у провайдера. Нагрузка: API (Node.js), worker (BullMQ, в основном I/O: скачать mp4 у fal → загрузить в R2 → отправить в Telegram), PostgreSQL, Redis, Caddy, статический Mini App.

Оценка памяти: Postgres ~300–500 MB, Redis ~50–100 MB, API ~150 MB, worker ~150–250 MB (буферизация файлов до 50 MB — использовать стримы), Caddy ~30 MB, ОС ~300 MB → **~1.5 GB рабочего набора, рекомендуемый минимум 4 GB RAM**, 2 vCPU, 40+ GB SSD.

## 2. VPS-кандидаты

| Провайдер | План | vCPU / RAM / диск | Цена/мес | Источник | Статус |
|---|---|---|---|---|---|
| Hetzner | CX23 (x86, shared) | 2 / 4 GB / 40 GB | ~€5.49 (DE/FI) | https://www.hetzner.com/cloud/ | 🟡 после корректировки цен 15.06.2026; таблица на странице рендерится JS |
| Hetzner | CAX11 (ARM) | 2 / 4 GB / 40 GB | ~€5.99 | https://www.hetzner.com/cloud/ | 🟡 |
| Hetzner | CX33 | 4 / 8 GB / 80 GB | ~€8.49 | сторонний источник | 🔴 |
| Hetzner | Primary IPv4 | — | €0.50 ($0.60) | https://docs.hetzner.com/cloud/servers/primary-ips/overview/ | ✅ |
| Contabo | Cloud VPS 4 | 4 / 8 GB / 100 GB SSD | €4.40 | https://contabo.com/en-us/pricing/ | ✅ цифра на странице; условие (срок контракта, setup fee) 🔴 |
| Contabo | Cloud VPS 6 | 6 / 12 GB / 200 GB SSD | €6.00 | https://contabo.com/en-us/pricing/ | ✅ (то же замечание) |
| DigitalOcean | Basic Regular | 2 / 4 GiB / 80 GiB, 4 TB трафика | $24.00 | https://www.digitalocean.com/pricing/droplets | ✅ |
| Scaleway | DEV1-M | 3 / 4 GB | €0.0202/ч ≈ €14.74 | https://www.scaleway.com/en/pricing/virtual-instances/ | ✅ |

**Рекомендация MVP:** Hetzner CX23 (или CAX11 — образы мультиарх, см. ADR-0006) в регионе DE/FI. Альтернатива по цене/ресурсам — Contabo Cloud VPS 4 (хуже репутация по стабильности дисков/сети, длинные контракты для минимальной цены). DigitalOcean — в 4× дороже при тех же ресурсах.

⚠️ Перед покупкой сервера (Phase 11) открыть калькулятор Hetzner вручную и обновить таблицу — текущие цифры 🟡.

## 3. Управляемые сервисы (альтернатива self-hosted)

| Сервис | Условия | Источник | Статус | Решение MVP |
|---|---|---|---|---|
| Cloudflare R2 Standard | $0.015/GB-мес; Class A $4.50/млн; Class B $0.36/млн; egress $0; free: 10 GB-мес, 1 млн A, 10 млн B | https://developers.cloudflare.com/r2/pricing/ | ✅ | **Использовать** для видео и бэкапов |
| Cloudflare R2 IA | $0.01/GB-мес; retrieval $0.01/GB; min 30 дней | там же | ✅ | Для бэкапов > 30 дней (позже) |
| Upstash Redis | free 250 MB / 500K команд; PAYG $0.20/100K команд | https://upstash.com/pricing/redis | 🟡 | **Не использовать**: BullMQ генерирует постоянный поток команд (polling блокирующих операций) → PAYG дорого. Self-hosted Redis. |
| Neon Postgres | free 100 CU-ч, 1 GB, scale-to-zero | https://neon.com/pricing | 🟡 | Не нужен на MVP; рассмотреть для staging |

## 4. Оценка ежемесячных расходов MVP

| Статья | Оценка/мес |
|---|---|
| VPS Hetzner CX23 | ~€5.49 🟡 |
| Primary IPv4 | €0.50 ✅ |
| Hetzner Backups (+20% к цене сервера) | ~€1.10 🔴 |
| R2: 1 000 видео × 12 MB = 12 GB (−10 GB free) | ~$0.03 ✅ |
| R2: pg_dump бэкапы (ежедневно, 14 дней × ~50 MB) | в пределах free tier |
| Домен | ~$1 (амортизация) |
| Мониторинг (UptimeRobot/Healthchecks free) | $0 |
| **Итого инфраструктура** | **≈ €8–10 (~$10–12)**, с запасом закладываем $15–20 |

Расходы провайдера AI (fal) — переменные, см. `UNIT_ECONOMICS.md`.

## 5. Масштабирование

1. **До ~5 000 генераций/мес:** один VPS 4 GB; worker concurrency 5–10 (ограничено rate limit fal, 🔴 не опубликован).
2. **Вертикально:** CX33 (8 GB) — когда Postgres + worker упрутся в память.
3. **Горизонтально:** вынести worker на отдельный VPS (тот же образ, другой `command`); Postgres — managed или отдельный сервер с репликой; Redis остаётся single-node с AOF.
4. **CDN:** R2 + presigned URL / custom domain; Telegram отдаёт видео из своих серверов после первой отправки (`file_id` кэшируется).

## 6. Риски

- Изменение цен Hetzner (уже было 15.06.2026) — бюджет с запасом ×2.
- Санкционные/платёжные ограничения при оплате VPS из страны оператора (🔴 не проверено).
- Нет HA: один VPS = единая точка отказа. Компенсация — ежедневные бэкапы в R2 + документированное восстановление (Phase 11).
