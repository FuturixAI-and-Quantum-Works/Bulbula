# syntax=docker/dockerfile:1
#
# Every Bulbula image, from one Dockerfile. Pick one with a build target:
#
#   docker build --target all-in-one                    -t bulbula        .
#   docker build --target web    --build-arg APP=web    -t bulbula-web    .
#   docker build --target engine --build-arg APP=engine -t bulbula-engine .
#   docker build --target worker --build-arg APP=worker -t bulbula-worker .
#
# Needs BuildKit (`docker buildx build`, the default builder in Docker Desktop and
# Docker 23+). The legacy builder runs every stage, including ones the target does
# not use, and fails on the APP argument they need.
#
# `all-in-one` runs the whole stack in one container, Postgres and storage included;
# see docker/all-in-one/start.sh. The other three are the services docker-compose.yml
# runs separately. The web image also runs migrations (drizzle-kit ships with
# @voxai/db) and the worker image also runs the scheduler.

ARG NODE_VERSION=24
ARG POSTGRES_IMAGE=pgvector/pgvector:pg17
ARG MINIO_IMAGE=pgsty/minio:RELEASE.2026-08-04T00-00-00Z
ARG MC_IMAGE=pgsty/mc:RELEASE.2026-09-16T00-00-00Z
ARG CADDY_IMAGE=caddy:2.10.2-alpine

FROM ${MINIO_IMAGE} AS minio
FROM ${MC_IMAGE} AS mc
FROM ${CADDY_IMAGE} AS caddy

FROM node:${NODE_VERSION}-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@11.20.0
WORKDIR /repo

# Reduce the monorepo to one app plus the workspace packages it imports, so a
# change to another app does not invalidate this image's install layer.
FROM base AS prune
ARG APP
RUN npm install --global turbo@2.10.12
COPY . .
RUN turbo prune "@voxai/${APP}" --docker

FROM base AS build
ARG APP
COPY --from=prune /repo/out/json/ .
RUN --mount=type=cache,id=voxai-pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile
COPY --from=prune /repo/out/full/ .
# turbo prune leaves out root files no package.json names.
COPY tsconfig.base.json ./
RUN pnpm exec turbo run build --filter="@voxai/${APP}"

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build --chown=node:node /repo /repo
# Not part of any package, so turbo prune leaves them out; see docker/env.sh.
COPY --chmod=755 docker/entrypoint.sh docker/env.sh docker/init-secrets.mjs docker/secrets.mjs docker/Caddyfile /repo/docker/
USER node
ENTRYPOINT ["/repo/docker/entrypoint.sh"]

FROM runtime AS web
WORKDIR /repo/apps/web
EXPOSE 3000
CMD ["sh", "-c", "exec node_modules/.bin/next start -p ${PORT:-3000}"]

FROM runtime AS engine
WORKDIR /repo/apps/engine
EXPOSE 3001
CMD ["node", "dist/index.js"]

FROM runtime AS worker
WORKDIR /repo/apps/worker
CMD ["node", "--import", "tsx", "dist/index.js"]

# ------------------------------------------------------------------ all-in-one

# All three apps in one install, which shares the dependencies they have in common
# rather than carrying three copies.
FROM base AS build-all
COPY . .
RUN --mount=type=cache,id=voxai-pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile
RUN pnpm exec turbo run build --filter=@voxai/web --filter=@voxai/engine --filter=@voxai/worker

# On the Postgres image, which carries Postgres and pgvector with every library they
# load, and brings in Node, MinIO, mc and Caddy as single binaries. Both images are
# Debian 12, so Node's glibc and libstdc++ are already here.
FROM ${POSTGRES_IMAGE} AS all-in-one
RUN apt-get update \
    && apt-get install --yes --no-install-recommends tini ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=base /usr/local/bin/node /usr/local/bin/node
COPY --from=minio /usr/bin/minio /usr/local/bin/minio
COPY --from=mc /usr/bin/mc /usr/local/bin/mc
COPY --from=caddy /usr/bin/caddy /usr/local/bin/caddy
RUN useradd --create-home --uid 1000 bulbula \
    && mkdir /data \
    && chown bulbula:bulbula /data
COPY --from=build-all --chown=bulbula:bulbula /repo /repo
COPY --chmod=755 docker/ /repo/docker/
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PATH=/usr/lib/postgresql/17/bin:$PATH \
    PUBLIC_URL=http://localhost:3000 \
    PORT=3000
USER bulbula
WORKDIR /repo
VOLUME /data
EXPOSE 3000
# The engine lets live calls finish for up to 210 seconds after a stop; give it
# that long with `docker stop --time 240` or `stop_grace_period`.
STOPSIGNAL SIGTERM
ENTRYPOINT ["tini", "--", "/repo/docker/all-in-one/start.sh"]
