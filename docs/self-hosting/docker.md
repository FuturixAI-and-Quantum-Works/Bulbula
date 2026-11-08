# Running Bulbula with Docker

Bulbula runs from one published image, `ghcr.io/futurixai-and-quantum-works/bulbula`, in one of
two ways. Both start with no setup step and no `.env`:
the first start generates the secrets and keeps them, and every later start reuses them.

|                   | All-in-one image                       | Docker Compose                                         |
| ----------------- | -------------------------------------- | ------------------------------------------------------ |
| Command           | `docker run`                           | `docker compose up -d`                                 |
| Containers        | one                                    | one per service                                        |
| Good for          | trying Bulbula, small installs, one VM | production, scaling the engine or worker apart         |
| Postgres, storage | bundled, or point it at your own       | bundled containers, or point it at your own            |
| Data              | the `/data` volume                     | the `postgres-data`, `storage-data`, `secrets` volumes |

Both serve the dashboard and the engine on one port: a small proxy sends carrier webhooks, call
audio, browser test calls and `/health` to the engine, and everything else to the dashboard.

## All-in-one

```sh
docker run -d --name bulbula \
  -p 3000:3000 \
  -v bulbula:/data \
  --stop-timeout 240 \
  ghcr.io/futurixai-and-quantum-works/bulbula
```

Open <http://localhost:3000>, sign up, and create a workspace. The container runs Postgres with
pgvector, MinIO for call recordings, the migrations, the dashboard, the engine, the worker,
the scheduler and the proxy. Everything it keeps is in `/data`:

| Path                | What                                                       |
| ------------------- | ---------------------------------------------------------- |
| `/data/secrets.env` | the generated secrets; back up `CREDENTIAL_ENCRYPTION_KEY` |
| `/data/postgres`    | the database                                               |
| `/data/storage`     | call recordings                                            |

`--stop-timeout 240` gives live calls time to finish when you stop or update the container. If any
service inside exits, the container exits, so add `--restart unless-stopped` to have Docker bring
the whole set back.

Configure it with `-e` or `--env-file`, using the settings below. On a port other than 3000, set
`PUBLIC_URL` to match, for example `-p 8080:3000 -e PUBLIC_URL=http://localhost:8080`.

To use your own Postgres, set `DATABASE_URL`, and the bundled one is not started. The database
needs the pgvector extension available. To use your own S3 bucket, set `S3_ENDPOINT`, `S3_BUCKET`,
`S3_REGION`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`, and the bundled MinIO is not started.
For AWS S3, the endpoint is `https://s3.<region>.amazonaws.com`.

Updating is pulling the new image and starting a new container on the same volume; migrations run
on every start:

```sh
docker pull ghcr.io/futurixai-and-quantum-works/bulbula
docker stop bulbula && docker rm bulbula
docker run -d --name bulbula -p 3000:3000 -v bulbula:/data --stop-timeout 240 ghcr.io/futurixai-and-quantum-works/bulbula
```

## Docker Compose

```sh
curl -O https://raw.githubusercontent.com/FuturixAI-and-Quantum-Works/Bulbula/main/docker-compose.yml
docker compose up -d
```

Or clone the repository and run `docker compose up -d` in it. Open <http://localhost:3000>.
Needs Compose 2.24 or later.

Compose runs one container per service. The Bulbula services all run the same image, each with
its own command:

| Service             | What it does                                                       |
| ------------------- | ------------------------------------------------------------------ |
| `init`              | generates missing secrets into the `secrets` volume, then exits    |
| `postgres`          | Postgres 17 with pgvector                                          |
| `storage`           | MinIO, for call recordings                                         |
| `storage-bootstrap` | creates the bucket, then exits                                     |
| `migrate`           | applies database migrations, then exits; the apps wait for it      |
| `web`               | the dashboard                                                      |
| `engine`            | the voice engine                                                   |
| `worker`            | runs background jobs: campaigns, call analysis, knowledge indexing |
| `scheduler`         | enqueues due work every five minutes                               |
| `proxy`             | the one published port                                             |

Configure it with a `.env` file next to `docker-compose.yml`. Settings there go to every Bulbula
container and win over generated ones. After editing it, run `docker compose up -d` to apply.

To see or back up the generated secrets:

```sh
docker compose run --rm --no-deps --entrypoint cat init /run/bulbula/secrets.env
```

To build the image from a checkout instead of pulling it, run `docker compose up -d --build`.

### Customising the compose stack

Put changes in `docker-compose.override.yml` beside the main file, which Compose loads on top of
it. Some common ones:

Run more workers:

```sh
docker compose up -d --scale worker=3
```

Reach Postgres from the host, for a database client:

```yaml
services:
  postgres:
    ports:
      - "127.0.0.1:5432:5432"
```

Use your own Postgres or S3 bucket by setting these in `.env`. The bundled containers still start,
but nothing uses them:

```sh
BULBULA_DATABASE_URL=postgresql://user:password@db.example.com:5432/bulbula
BULBULA_S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com
S3_BUCKET=bulbula
S3_REGION=auto
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
```

The database needs the pgvector extension available. For AWS S3, set `BULBULA_S3_ENDPOINT` to
`https://s3.<region>.amazonaws.com`.

## Settings

Every setting is optional. The full list, with what each does, is in
[Configuration](../configuration.md) and [`.env.example`](../../.env.example).

| Setting                                | Default                                       | What it does                                                                  |
| -------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------- |
| `PUBLIC_URL`                           | `http://localhost:3000`                       | The address people and carriers reach Bulbula at. Carriers need public https. |
| `BULBULA_PORT`                         | `3000`                                        | Compose only: the published port. `127.0.0.1:3110` binds it to loopback.      |
| `BULBULA_VERSION`                      | `latest`                                      | Compose only: which image tag to run, such as `1.2`.                          |
| `BULBULA_IMAGE`                        | `ghcr.io/futurixai-and-quantum-works/bulbula` | Compose only: which image to run, or the name to build it under.              |
| `LOG_LEVEL`                            | `info`                                        | `debug`, `info`, `warn` or `error`.                                           |
| `GOOGLE_CLIENT_ID` and secret          | unset                                         | Shows "Sign in with Google".                                                  |
| `GITHUB_CLIENT_ID` and secret          | unset                                         | Shows "Sign in with GitHub".                                                  |
| `GOOGLE_CALENDAR_CLIENT_ID` and secret | unset                                         | Lets workspaces connect Google Calendar for bookings.                         |
| `MAX_CONCURRENT_CALLS`                 | `200`                                         | Calls one engine accepts at once.                                             |
| `WORKER_CONCURRENCY`                   | `4`                                           | Jobs one worker runs at once.                                                 |
| `ENGINE_STUB_PROVIDERS`                | unset                                         | `1` runs calls on stub providers that need no keys. Not in production.        |

Provider keys (Deepgram, OpenAI, ElevenLabs, Twilio and the rest) are not settings: each workspace
adds its own on the **Connections** page, encrypted with `CREDENTIAL_ENCRYPTION_KEY`.

### Generated secrets

| Secret                      | Used for                                                        |
| --------------------------- | --------------------------------------------------------------- |
| `CREDENTIAL_ENCRYPTION_KEY` | Encrypts stored provider keys. Losing it makes them unreadable. |
| `BETTER_AUTH_SECRET`        | Signs session cookies. Changing it signs everyone out.          |
| `ENGINE_INTERNAL_TOKEN`     | Authenticates the dashboard and worker to the engine.           |
| `WEBHOOK_SIGNING_SECRET`    | Reserved for signing outbound webhooks, not configurable yet.   |
| `S3_SECRET_ACCESS_KEY`      | The bundled MinIO's password.                                   |
| `POSTGRES_PASSWORD`         | All-in-one only: the bundled database's password.               |

Set any of them yourself and the generated one is ignored. A secret is never regenerated once it
exists, so back up `CREDENTIAL_ENCRYPTION_KEY` and keep it with your database backups.

## Reaching carriers

A carrier connects to the engine from the internet, so calls need `PUBLIC_URL` to be a public https
address that reaches the published port. On a laptop, run a tunnel to port 3000; on a server, put
a TLS-terminating proxy or a tunnel in front of it. See [Exposing the engine to
carriers](./tunnels.md).

## Upgrading from an earlier compose setup

Earlier versions published the dashboard on 3000 and the engine on 3001, and needed a setup step.
Your existing `.env` keeps working, and its secrets keep winning over generated ones. Three things
change:

- The engine is no longer published on 3001. Everything goes through port 3000, so set
  `PUBLIC_URL` to your public address and remove `APP_URL`, `WEB_APP_ORIGIN` and
  `PUBLIC_ENGINE_URL` from `.env`, or set all three to that same address.
- The image is pulled from `ghcr.io` by default. To keep building it from your checkout under a
  local name, set `BULBULA_IMAGE` to that name and run `docker compose up -d --build`.
- Compose used to run three images, `bulbula-web`, `bulbula-engine` and `bulbula-worker`. It now
  runs the one `bulbula` image for every service, and the three are no longer published.
  `BULBULA_IMAGE_PREFIX` is replaced by `BULBULA_IMAGE`.
