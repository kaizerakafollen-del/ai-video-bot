# ADR-0001: Backend — Fastify (модульный монолит), а не NestJS

- Статус: Принято
- Дата: 2026-12-02

## Контекст

ТЗ §6.1 допускает NestJS или Fastify и требует ADR. Требования: модульный монолит (§6.4), отдельный worker из того же monorepo, Zod-валидация, pino-логи с request ID, raw body для проверки подписей webhook (Telegram, fal ED25519), небольшая команда/агент, частые изменения.

## Варианты

| Критерий | NestJS (на Fastify-адаптере) | Fastify 5 + плагины |
|---|---|---|
| Модульность | Модули/DI из коробки | Плагины с инкапсуляцией (`fastify-plugin`), DI — явная передача зависимостей |
| Валидация | class-validator по умолчанию; Zod через сторонние пайпы | Нативно JSON Schema; Zod через `fastify-type-provider-zod` — один источник схем в `packages/contracts` |
| Логи | Свой Logger, pino через `nestjs-pino` | pino встроен, `genReqId`, request-scoped `req.log` |
| Raw body для подписей | Требует настройки `rawBody` | Content-type parser на уровне маршрута |
| Декораторы / reflect-metadata | Обязательны (`emitDecoratorMetadata`); хуже совместимость с современными TS/ESM/bundler-сборками | Не нужны |
| Worker | `createApplicationContext` (тянет весь DI-контейнер) | Обычный Node-процесс, импортирует те же `packages/*` |
| Порог входа / объём кода | Выше, много шаблонного кода | Ниже |
| Производительность | Близко (на Fastify-адаптере) | Максимальная |

## Решение

**Fastify 5 + TypeScript (ESM) + Zod.** Модули ТЗ §6.2 реализуются как Fastify-плагины в `apps/api/src/modules/<name>`; доменная логика — в `packages/*` (чистые функции/сервисы, не зависящие от HTTP), что позволяет worker'у использовать её без HTTP-фреймворка. Зависимости (prisma, redis, queues, config, logger) создаются в composition root (`apps/api/src/app.ts`) и передаются через `fastify.decorate`.

## Последствия

- (+) Меньше магии, проще тестировать (`app.inject()`), одни Zod-схемы для API и Mini App.
- (+) Worker не зависит от фреймворка.
- (−) Нет готового DI; дисциплина модулей — через линт-правила импорта и ревью.
- (−) Guards/interceptors пишутся как хуки (`onRequest`, `preHandler`).
- Пересмотр: если команда вырастет > 5 backend-разработчиков и понадобится строгая модульность — переход на NestJS с Fastify-адаптером возможен без смены HTTP-слоя.
