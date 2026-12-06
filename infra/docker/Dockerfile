# syntax=docker/dockerfile:1
# One multi-stage Dockerfile for all services. Targets: api, worker, migrate, mini-app.
#   docker build -f infra/docker/Dockerfile --target api .

ARG NODE_IMAGE=node:22-alpine

# ── build: install all deps, compile every workspace package ─────────────────────────
FROM ${NODE_IMAGE} AS build
# openssl: required by Prisma's schema engine on Alpine (musl).
RUN apk add --no-cache openssl \
 && npm install -g pnpm@12.14.0 \
 && npm cache clean --force
ENV CHECKPOINT_DISABLE=1
WORKDIR /repo

# Dependency layer is cached until the lockfile changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN pnpm fetch

COPY . .
RUN pnpm install --frozen-lockfile --offline \
 && pnpm -r run build \
 && pnpm deploy --filter @avp/api --prod /out/api \
 && pnpm deploy --filter @avp/worker --prod /out/worker \
 && pnpm deploy --filter @avp/db --prod /out/db

# ── runtime base: minimal, non-root, tini as PID 1 for correct signal handling ────────
FROM ${NODE_IMAGE} AS runtime
RUN apk add --no-cache openssl tini
ENV NODE_ENV=production CHECKPOINT_DISABLE=1
WORKDIR /app
# Shared media directory (uploaded photos, generated videos). A named volume mounted here inherits
# this ownership, so the non-root user can write to it.
RUN mkdir -p /data/media && chown node:node /data/media
USER node
ENTRYPOINT ["/sbin/tini", "--"]

FROM runtime AS api
COPY --from=build --chown=node:node /out/api /app
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${API_PORT:-3000}/api/health >/dev/null || exit 1
CMD ["node", "dist/server.js"]

FROM runtime AS worker
COPY --from=build --chown=node:node /out/worker /app
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${WORKER_HEALTH_PORT:-3001}/health >/dev/null || exit 1
CMD ["node", "dist/main.js"]

# One-shot: applies pending migrations, then exits.
FROM runtime AS migrate
COPY --from=build --chown=node:node /out/db /app
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

# ── mini-app: static SPA served by Caddy (internal, behind the edge proxy) ───────────
FROM caddy:2-alpine AS mini-app
COPY infra/caddy/mini-app.Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/mini-app/dist /srv
EXPOSE 8080
