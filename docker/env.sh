# Fills in a Bulbula container's environment. Sourced, not run: POSIX sh, so the
# Postgres and MinIO images can use it too.
#
# 1. Loads the generated secrets file, setting only what the environment has not.
#    Anything you set yourself, in .env or with -e, always wins.
# 2. Derives the three public addresses from PUBLIC_URL, when they are not set:
#    the dashboard (APP_URL), the origin browser test calls come from
#    (WEB_APP_ORIGIN), and where carriers reach the engine (PUBLIC_ENGINE_URL).
#    One address serves all three because the bundled proxy routes the engine's
#    paths to the engine and everything else to the dashboard.
# 3. Gives MinIO the S3 credentials the apps use, under MinIO's own names.

bulbula_secrets_file="${BULBULA_SECRETS_FILE:-/run/bulbula/secrets.env}"
if [ -f "$bulbula_secrets_file" ]; then
  while IFS= read -r bulbula_line || [ -n "$bulbula_line" ]; do
    case "$bulbula_line" in
      "" | "#"*) continue ;;
    esac
    bulbula_key="${bulbula_line%%=*}"
    bulbula_value="${bulbula_line#*=}"
    # Only plain variable names, so a malformed line cannot become code below.
    case "$bulbula_key" in
      *[!A-Z0-9_]* | [0-9]*) continue ;;
    esac
    eval "bulbula_current=\${$bulbula_key:-}"
    if [ -z "$bulbula_current" ]; then
      export "$bulbula_key=$bulbula_value"
    fi
  done <"$bulbula_secrets_file"
fi

if [ -n "${PUBLIC_URL:-}" ]; then
  PUBLIC_URL="${PUBLIC_URL%/}"
  : "${APP_URL:=$PUBLIC_URL}"
  : "${WEB_APP_ORIGIN:=$PUBLIC_URL}"
  : "${PUBLIC_ENGINE_URL:=$PUBLIC_URL}"
  export PUBLIC_URL APP_URL WEB_APP_ORIGIN PUBLIC_ENGINE_URL
fi

if [ -n "${S3_ACCESS_KEY_ID:-}" ]; then
  : "${MINIO_ROOT_USER:=$S3_ACCESS_KEY_ID}"
  export MINIO_ROOT_USER
fi
if [ -n "${S3_SECRET_ACCESS_KEY:-}" ]; then
  : "${MINIO_ROOT_PASSWORD:=$S3_SECRET_ACCESS_KEY}"
  export MINIO_ROOT_PASSWORD
fi

unset bulbula_secrets_file bulbula_line bulbula_key bulbula_value bulbula_current
