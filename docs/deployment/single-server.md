# Deploying to a single server

This guide runs the whole Bulbula stack with Docker Compose on one Linux server and serves it from
one hostname through a Cloudflare tunnel. The examples use `voice.example.com`; replace it with your
own hostname. For what each setting does, see [Running Bulbula with Docker](../self-hosting/docker.md).

The compose file's proxy serves the dashboard and the engine from one port, so one hostname and
one tunnel route cover everything:

| Path                                                | Goes to |
| --------------------------------------------------- | ------- |
| `/webhook/*`, `/media/*`, `/telephony/*`, `/health` | engine  |
| everything else                                     | web     |

## Requirements

- Docker with Compose 2.24 or later.
- `cloudflared` with a named tunnel in your Cloudflare account.

## First deployment

### 1. Get the compose file

```sh
git clone https://github.com/FuturixAI-and-Quantum-Works/Bulbula.git ~/bulbula
cd ~/bulbula
```

Only `docker-compose.yml` is needed to run the published images. The checkout also lets you build
them yourself with `--build`.

### 2. Configure

Create `.env` with the hostname, and bind the proxy to loopback so only the tunnel reaches it:

```sh
PUBLIC_URL=https://voice.example.com
BULBULA_PORT=127.0.0.1:3110
```

`PUBLIC_URL` sets the dashboard's address, the origin browser test calls come from, and the address
carriers call. Secrets are generated on the first start.

### 3. Start the stack

```sh
docker compose up -d
```

`init`, `migrate` and `storage-bootstrap` run once and exit; the apps start after them. Check the
result:

```sh
docker compose ps -a
curl http://127.0.0.1:3110/health
curl -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3110/
```

`init`, `migrate` and `storage-bootstrap` show `Exited (0)`. `web` and `engine` show `healthy`.
The health check returns `{"status":"ok","activeCalls":0}`, and the dashboard returns `200`.

Back up `CREDENTIAL_ENCRYPTION_KEY` off the server:

```sh
docker compose run --rm --no-deps --entrypoint cat init /run/bulbula/secrets.env
```

### 4. Route the hostname

In the Cloudflare tunnel, route the hostname to `http://localhost:3110`. Cloudflare terminates
TLS, and tunnels pass the WebSocket upgrades that call audio needs. Then check from outside the
server:

```sh
curl https://voice.example.com/health
```

Open the dashboard, sign up to create the first account, and connect providers on the
**Connections** page. For carrier settings, see [Exposing the engine to
carriers](../self-hosting/tunnels.md#3-configure-the-carrier).

## Updating

```sh
docker compose pull
docker compose up -d
```

Or, to run what is checked out: `git pull && docker compose up -d --build`. Migrations run on every
start, so an update that adds one applies it before the apps restart. The engine gets up to four
minutes to finish live calls before it stops.

## Operating

| Task                      | Command                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------ |
| Follow logs               | `docker compose logs -f engine web worker`                                           |
| Restart after `.env` edit | `docker compose up -d`                                                               |
| Open a database shell     | `docker compose exec postgres psql -U voxai -d voxai`                                |
| Stop everything           | `docker compose down` (data stays in the `postgres-data` and `storage-data` volumes) |

`docker compose down -v` also deletes the volumes, which removes every workspace, call and
recording, and the generated secrets. Do not run it on a server whose data you need.

## Sharing the server with other projects

Binding the proxy to `127.0.0.1:3110`, as above, publishes nothing to the network: only the
tunnel reaches Bulbula. Pick any free port, and change the tunnel's route to match.
