# syntax=docker/dockerfile:1
# BibleZ: two images from one Dockerfile (docker-compose.yml builds both).
#   default target  – web app: static files served by nginx, forwards /api and /admin to the server
#   target "server" – account server (Node + SQLite) with the admin dashboard
# Portainer "Repository" stacks rebuild them on every new commit.

# ---------------------------------------------------------------- build
FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
# Node's fetch honours HTTP(S)_PROXY only with this (no effect without a proxy)
ENV NODE_USE_ENV_PROXY=1

# 1. dependencies (cached until package.json / lockfile change)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/client/package.json apps/client/
COPY apps/server/package.json apps/server/
COPY apps/admin/package.json apps/admin/
# Optional: extra CA certificate for builds behind a TLS-inspecting proxy
# (docker build --secret id=ca,src=ca.pem). Not needed normally.
RUN --mount=type=secret,id=ca,required=false \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    pnpm install --frozen-lockfile

# 2. Bible texts (cached until the importer changes; downloads kept in a build cache)
COPY packages/core/tsconfig.json packages/core/
COPY packages/core/scripts/build-bibles.ts packages/core/scripts/
COPY packages/core/src/bible packages/core/src/bible
COPY packages/core/src/text/parse.ts packages/core/src/text/
RUN --mount=type=secret,id=ca,required=false \
    --mount=type=cache,target=/app/.cache/bibles \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    pnpm bibles

# 3. the app (its vite config uses the start screen from tools/ with the icon from design/)
COPY tools/vite-splash.mjs tools/vite-splash.d.mts tools/
COPY design/icon/favicon.svg design/icon/
COPY packages/core packages/core
COPY apps/client apps/client
RUN pnpm --filter @biblez/client build

# ---------------------------------------------------------------- account server
FROM node:22-alpine AS server-build
WORKDIR /app
RUN corepack enable
ENV NODE_USE_ENV_PROXY=1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/client/package.json apps/client/
COPY apps/server/package.json apps/server/
COPY apps/admin/package.json apps/admin/
RUN --mount=type=secret,id=ca,required=false \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    pnpm install --frozen-lockfile --filter @biblez/server --filter @biblez/admin
COPY tools/vite-splash.mjs tools/vite-splash.d.mts tools/
COPY design/icon/favicon.svg design/icon/
COPY apps/server apps/server
COPY apps/admin apps/admin
RUN pnpm --filter @biblez/admin build && pnpm --filter @biblez/server build

FROM node:22-alpine AS server
WORKDIR /app
# one bundled file per entry point (no node_modules); SQLite is built into Node (node:sqlite)
COPY --from=server-build /app/apps/server/dist/ ./
COPY --from=server-build /app/apps/admin/dist/ ./admin/
ENV NODE_ENV=production PORT=3000 BIBLEZ_DB=/data/biblez.db NODE_OPTIONS=--disable-warning=ExperimentalWarning
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "main.js"]

# ---------------------------------------------------------------- web (default target, keep last)
FROM nginx:1.27-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/client/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
