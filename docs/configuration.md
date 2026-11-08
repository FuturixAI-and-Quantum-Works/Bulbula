# Configuration

Bulbula is configured with environment variables. With Docker, none is required: the first
start generates the secrets, and `PUBLIC_URL` sets every public address at once. Copy
[`.env.example`](../.env.example) to `.env` only to change something.

Provider keys (Deepgram, OpenAI, Twilio and the rest) are **not** environment variables. Each
workspace adds its own on the **Connections** page, and they are stored encrypted under
`CREDENTIAL_ENCRYPTION_KEY`.

## Docker

| Variable               | Default                                       | What it does                                                                                                                                                    |
| ---------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUBLIC_URL`           | `http://localhost:3000`                       | The one address people and carriers reach Bulbula at. Sets `APP_URL`, `WEB_APP_ORIGIN` and `PUBLIC_ENGINE_URL` unless you set them. Carriers need public HTTPS. |
| `BULBULA_PORT`         | `3000`                                        | Compose: the published port. `127.0.0.1:3110` binds it to loopback.                                                                                             |
| `BULBULA_VERSION`      | `latest`                                      | Compose: the image tag to run, such as `1.2`.                                                                                                                   |
| `BULBULA_IMAGE`        | `ghcr.io/futurixai-and-quantum-works/bulbula` | Compose: the image to run, or the name to build it under.                                                                                                       |
| `BULBULA_DATABASE_URL` | the bundled Postgres                          | Compose: use your own Postgres. It needs the pgvector extension.                                                                                                |
| `BULBULA_S3_ENDPOINT`  | the bundled MinIO                             | Compose: use your own S3-compatible bucket, with the `S3_*` settings below.                                                                                     |
| `POSTGRES_PASSWORD`    | generated                                     | The bundled database's password. Set once, when its volume is created.                                                                                          |

In Compose, `DATABASE_URL`, `S3_ENDPOINT` and `ENGINE_INTERNAL_URL` are set to the in-network
addresses, so change the database or bucket through the `BULBULA_*` variables above. The
all-in-one image reads `DATABASE_URL` and `S3_ENDPOINT` directly: set either and the bundled
one is not started.

## Secrets

All are generated on the first Docker start, or by `pnpm run setup` for development. Set one
yourself and the generated value is ignored.

| Variable                    | Read by             | What it does                                                                                                       |
| --------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `CREDENTIAL_ENCRYPTION_KEY` | web, engine, worker | Base64 of 32 random bytes. Encrypts every stored provider key. **Losing it makes them unreadable**, so back it up. |
| `BETTER_AUTH_SECRET`        | web                 | Signs session cookies. At least 32 characters. Changing it signs everyone out.                                     |
| `ENGINE_INTERNAL_TOKEN`     | web, engine, worker | Bearer token for the engine's internal API, which places calls. Required in production.                            |
| `WEBHOOK_SIGNING_SECRET`    | worker              | Reserved for signing outbound webhooks, which are not configurable yet. At least 32 characters.                    |
| `S3_SECRET_ACCESS_KEY`      | worker, web         | The bucket's secret key, and the bundled MinIO's password.                                                         |

## Addresses

| Variable              | Read by     | Default                   | What it does                                                                        |
| --------------------- | ----------- | ------------------------- | ----------------------------------------------------------------------------------- |
| `APP_URL`             | web         | `http://localhost:3000`   | The dashboard's public origin. Must match the browser's address bar for sign-in.    |
| `PUBLIC_ENGINE_URL`   | engine, web | none (engine requires it) | The engine's public origin, which carriers call. Signatures are checked against it. |
| `WEB_APP_ORIGIN`      | engine      | unset                     | The dashboard's origin. Browser test calls are refused while it is unset.           |
| `ENGINE_INTERNAL_URL` | web, worker | `http://localhost:3001`   | Where the dashboard and worker reach the engine privately.                          |
| `PORT`                | web, engine | 3000 web, 3001 engine     | The listening port.                                                                 |

## Database and storage

| Variable                                     | Read by             | Default | What it does                                                               |
| -------------------------------------------- | ------------------- | ------- | -------------------------------------------------------------------------- |
| `DATABASE_URL`                               | web, engine, worker | none    | Postgres with pgvector. It also holds the job queue, so there is no Redis. |
| `DATABASE_POOL_MAX`                          | web, engine, worker | `5`     | Connections per process. Keep it small behind a transaction-mode pooler.   |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID` | worker, web         | unset   | The bucket for call recordings.                                            |
| `S3_ENDPOINT`                                | worker              | AWS     | Set for Cloudflare R2, MinIO or any other S3-compatible service.           |

## Calls and jobs

| Variable                          | Read by             | Default | What it does                                                                                                                                                      |
| --------------------------------- | ------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MAX_CONCURRENT_CALLS`            | engine              | `200`   | Calls one engine accepts at once. Run another engine past a few hundred.                                                                                          |
| `MAX_WEB_CALLS_PER_WORKSPACE`     | engine              | `2`     | Browser test calls one workspace may run at once.                                                                                                                 |
| `DRAIN_TIMEOUT_SEC`               | engine              | `210`   | How long live calls may continue after a shutdown signal. Maximum 230.                                                                                            |
| `WORKER_CONCURRENCY`              | worker              | `4`     | Jobs one worker process runs at once. Each holds a database connection.                                                                                           |
| `OUTBOUND_ALLOW_PRIVATE_NETWORKS` | web, engine, worker | unset   | `1` lets HTTP tools, MCP servers, knowledge sources and recording downloads reach private addresses. Leave it unset unless those targets are on your own network. |
| `ENGINE_STUB_PROVIDERS`           | engine              | unset   | `1` runs every call on keyless stub providers. Refused in production.                                                                                             |

## Sign-in and integrations

| Variable                                                     | Read by | What it does                                                                                                        |
| ------------------------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                   | web     | Shows **Sign in with Google**. Set both.                                                                            |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`                   | web     | Shows **Sign in with GitHub**. Set both.                                                                            |
| `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` | web     | Lets workspaces connect Google Calendar for bookings. The redirect URI is `<APP_URL>/api/calendar/google/callback`. |

## Logging

| Variable    | Read by             | Default | What it does                                                     |
| ----------- | ------------------- | ------- | ---------------------------------------------------------------- |
| `LOG_LEVEL` | web, engine, worker | `info`  | `debug`, `info`, `warn` or `error`. Logs never contain a secret. |

## Development and tests

| Variable                                                           | What it does                                                                    |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `TEST_DATABASE_URL`                                                | A disposable database for the job queue tests. Never point it at your real one. |
| `POSTGRES_HOST_PORT`, `MINIO_HOST_PORT`, `MINIO_CONSOLE_HOST_PORT` | Host ports `docker/compose.dev.yml` publishes on loopback.                      |

`RESEND_API_KEY` and `EMAIL_FROM` are accepted but do nothing yet: Bulbula sends no email.
