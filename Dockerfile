# syntax=docker/dockerfile:1
#
# The one Bulbula image:
#
#   docker build -t bulbula .
#
# Run on its own, it starts the whole stack in one container, Postgres and storage
# included; see docker/all-in-one/start.sh. docker-compose.yml runs the same image
# once per service instead, with a command that starts just that service.
#
# Needs BuildKit (`docker buildx build`, the default builder in Docker Desktop and
# Docker 23+).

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

# All three apps in one install, which shares the dependencies they have in common
# rather than carrying three copies.
FROM base AS build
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
COPY --from=build --chown=bulbula:bulbula /repo /repo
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
