#!/usr/bin/env bash
# The all-in-one image: Postgres, object storage, migrations, the dashboard, the
# engine, the worker, the scheduler and the proxy, in one container.
#
#   docker run -d -p 3000:3000 -v bulbula:/data ghcr.io/futurixai-and-quantum-works/bulbula
#
# Everything Bulbula keeps lives in /data: the database, recordings and uploads,
# and the generated secrets. Point DATABASE_URL at your own Postgres, or S3_ENDPOINT
# (with S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY) at your own bucket, and the
# bundled one is not started.
#
# If any service exits, the rest are stopped and the container exits, so Docker's
# restart policy brings the whole set back rather than leaving it half running.
set -euo pipefail

DATA="${BULBULA_DATA:-/data}"
mkdir -p "$DATA"

log() { printf '[bulbula] %s\n' "$*"; }

# Bundled datastores unless the environment names other ones. Decided before the
# secrets are loaded, so only what you set yourself counts.
embedded_postgres=1
[ -n "${DATABASE_URL:-}" ] && embedded_postgres=0
embedded_storage=1
[ -n "${S3_ENDPOINT:-}" ] && embedded_storage=0

secrets_flags=()
[ "$embedded_postgres" = 1 ] && secrets_flags+=(--postgres)
node /repo/docker/init-secrets.mjs "$DATA/secrets.env" "${secrets_flags[@]}"
export BULBULA_SECRETS_FILE="$DATA/secrets.env"
# shellcheck source=../env.sh
. /repo/docker/env.sh

pids=()
names=()
start() {
  local name="$1"
  shift
  "$@" &
  pids+=("$!")
  names+=("$name")
}

stop_all() {
  log "stopping"
  # Newest first, so the proxy stops taking requests before the apps go, and the
  # apps before the datastores they write to.
  for ((i = ${#pids[@]} - 1; i >= 0; i--)); do
    kill -TERM "${pids[$i]}" 2>/dev/null || true
  done
  wait || true
}
trap 'stop_all; exit 0' TERM INT

# ------------------------------------------------------------------- Postgres
if [ "$embedded_postgres" = 1 ]; then
  export PGDATA="$DATA/postgres"
  if [ ! -s "$PGDATA/PG_VERSION" ]; then
    log "creating the database"
    mkdir -p "$PGDATA"
    initdb --username=voxai --auth=scram-sha-256 --encoding=UTF8 \
      --pwfile=<(printf '%s\n' "$POSTGRES_PASSWORD") >/dev/null
  fi
  mkdir -p "$DATA/run"
  start postgres postgres -c listen_addresses=127.0.0.1 -c unix_socket_directories="$DATA/run"
  until pg_isready -q -h 127.0.0.1 -U voxai; do sleep 0.5; done
  export PGPASSWORD="$POSTGRES_PASSWORD"
  if ! psql -h 127.0.0.1 -U voxai -d postgres -tAc "select 1 from pg_database where datname = 'voxai'" | grep -q 1; then
    createdb -h 127.0.0.1 -U voxai voxai
  fi
  unset PGPASSWORD
  export DATABASE_URL="postgresql://voxai:${POSTGRES_PASSWORD}@127.0.0.1:5432/voxai?sslmode=disable"
fi

# ------------------------------------------------------------- object storage
if [ "$embedded_storage" = 1 ]; then
  : "${S3_BUCKET:=voxai}"
  : "${S3_REGION:=us-east-1}"
  : "${S3_ACCESS_KEY_ID:=voxai}"
  export S3_BUCKET S3_REGION S3_ACCESS_KEY_ID
  export S3_ENDPOINT="http://127.0.0.1:9000"
  export MINIO_ROOT_USER="$S3_ACCESS_KEY_ID" MINIO_ROOT_PASSWORD="$S3_SECRET_ACCESS_KEY"
  export MINIO_BROWSER=off
  mkdir -p "$DATA/storage"
  start storage minio server "$DATA/storage" --address 127.0.0.1:9000 --quiet
  until mc alias set bulbula "$S3_ENDPOINT" "$S3_ACCESS_KEY_ID" "$S3_SECRET_ACCESS_KEY" >/dev/null 2>&1; do
    sleep 0.5
  done
  mc mb --ignore-existing "bulbula/$S3_BUCKET" >/dev/null
fi

# ---------------------------------------------------------------- migrations
log "applying database migrations"
(cd /repo/packages/db && node_modules/.bin/drizzle-kit migrate)

# ---------------------------------------------------------------------- apps
export NODE_ENV=production
export ENGINE_INTERNAL_URL="http://127.0.0.1:3001"
start engine env PORT=3001 sh -c 'cd /repo/apps/engine && exec node dist/index.js'
start web env PORT=3002 sh -c 'cd /repo/apps/web && exec node_modules/.bin/next start -H 127.0.0.1 -p 3002'
start worker sh -c 'cd /repo/apps/worker && exec node --import tsx dist/index.js'
# One scheduler tick every five minutes, as the Render cron job runs it.
start scheduler sh -c 'cd /repo/apps/worker && while true; do node --import tsx dist/scheduler.js; sleep 300; done'
start proxy env BULBULA_LISTEN_PORT="${PORT:-3000}" WEB_UPSTREAM=127.0.0.1:3002 ENGINE_UPSTREAM=127.0.0.1:3001 \
  caddy run --config /repo/docker/Caddyfile --adapter caddyfile

log "starting on port ${PORT:-3000}; open ${APP_URL:-http://localhost:${PORT:-3000}}"

# Any one exiting takes the container down with it.
set +e
wait -n "${pids[@]}"
status=$?
for i in "${!pids[@]}"; do
  if ! kill -0 "${pids[$i]}" 2>/dev/null; then
    log "${names[$i]} exited with status $status"
  fi
done
stop_all
exit 1
