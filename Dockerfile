# syntax=docker/dockerfile:1
# BibleZ web app: build with Node, serve the static files with nginx.
# Used by docker-compose.yml (Portainer "Repository" stacks rebuild it on every new commit).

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

# 3. the app
COPY packages/core packages/core
COPY apps/client apps/client
RUN pnpm --filter @biblez/client build

# ---------------------------------------------------------------- serve
FROM nginx:1.27-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/client/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
