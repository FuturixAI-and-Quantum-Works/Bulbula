# syntax=docker/dockerfile:1
#
# One Dockerfile for the three Bulbula services. Pick one with a build target and
# the matching APP argument, as docker-compose.yml does:
#
#   docker build --target web    --build-arg APP=web    -t voxai-web .
#   docker build --target engine --build-arg APP=engine -t voxai-engine .
#   docker build --target worker --build-arg APP=worker -t voxai-worker .
#
# The web image also runs migrations (drizzle-kit ships with @voxai/db) and the
# worker image also runs the scheduler.

ARG NODE_VERSION=24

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
USER node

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
