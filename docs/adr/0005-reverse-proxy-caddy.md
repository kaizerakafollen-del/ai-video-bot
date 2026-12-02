# ADR-0005: Reverse proxy — Caddy (вместо Nginx)

- Статус: Принято
- Дата: 2026-12-02

## Контекст

ТЗ §6.1/§12.1 допускает Nginx или Caddy. Нужен TLS для Mini App и webhook (Telegram требует HTTPS), один VPS.

## Решение

**Caddy 2** в Compose: автоматический TLS (ACME) с автообновлением, конфиг из ~20 строк, HTTP/2/3, security headers. Каталог — `infra/caddy/` (вместо `infra/nginx/` из ТЗ §7). Локально — `http://localhost` без TLS (`CADDY_SITE_ADDRESS=:80`).

Маршрутизация: `/api/*` → `api:3000`; остальное → `mini-app:80` (статический Caddy file_server со SPA fallback).

## Последствия

- (+) Нет certbot/cron, меньше конфигурации.
- (−) Тонкая настройка rate limiting слабее, чем в Nginx (плагины). Rate limit делаем в приложении (`@fastify/rate-limit`, Phase 3+).
