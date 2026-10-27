# Deploying to a single server

This guide runs the whole Bulbula stack with Docker Compose on one Linux server and serves it from
one hostname through a Cloudflare tunnel. It is how the dev server at `vox.futurixai.com` runs.

The stack has two public services: the dashboard (web, port 3000) and the voice engine (port
3001), which carriers and browser test calls connect to. A small Caddy proxy routes both through
one port, so one hostname and one tunnel route cover everything:

| Path                                                | Goes to |
| --------------------------------------------------- | ------- |
| `/webhook/*`, `/media/*`, `/telephony/*`, `/health` | engine  |
| everything else                                     | web     |

The proxy listens on `127.0.0.1:3110` only. No other Bulbula port is published on the host.

## Requirements

- Docker with Compose 2.24 or later, for the `!reset` tag in the override file.
- Node.js 22 or later, to run `scripts/setup.mjs`. It needs no installed dependencies.
- `cloudflared` with a named tunnel in your Cloudflare account.
- Read access to the GitHub repository. On the dev server this is a read-only deploy key.

## First deployment

### 1. Give the server read access to the repository

The repository is private. Create a deploy key on the server:

```sh
ssh-keygen -t ed25519 -N "" -C "voxai-deploy@<server>" -f ~/.ssh/voxai_deploy
cat >> ~/.ssh/config <<'EOF'

Host github-voxai
  HostName github.com
  User git
  IdentityFile ~/.ssh/voxai_deploy
  IdentitiesOnly yes
EOF
```

Add the public key to the repository as a read-only deploy key, from a machine where `gh` is
signed in:

```sh
gh repo deploy-key add voxai_deploy.pub -R Aqua-123/VoxAI -t "<server> (read-only)"
```

### 2. Clone and configure

```sh
git clone github-voxai:Aqua-123/VoxAI.git ~/VoxAI
cd ~/VoxAI
node scripts/setup.mjs
```

`setup.mjs` creates `.env` and generates its secrets. Then set the three public URLs in `.env` to
your hostname. The dashboard and the engine share it:

```sh
APP_URL=https://vox.futurixai.com
WEB_APP_ORIGIN=https://vox.futurixai.com
PUBLIC_ENGINE_URL=https://vox.futurixai.com
```

Leave `ENGINE_INTERNAL_URL` alone. The compose file points it at the engine inside the network.

Back up `CREDENTIAL_ENCRYPTION_KEY` from `.env` somewhere off the server. It encrypts every
provider key a workspace stores, and losing it makes them all unreadable.

### 3. Add the single-origin proxy

```sh
cp docs/deployment/single-origin/docker-compose.override.yml .
echo docker-compose.override.yml >> .git/info/exclude
```

Compose loads `docker-compose.override.yml` automatically. Excluding it keeps `git pull` clean.
To use a port other than 3110, set `PROXY_HOST_PORT` in `.env`.

### 4. Start the stack

```sh
docker compose up -d --build
```

The first build takes a few minutes. The `migrate` service applies database migrations and exits,
and the apps start after it. Check the result:

```sh
docker compose ps -a
curl http://127.0.0.1:3110/health
curl -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3110/
```

`migrate` and `storage-bootstrap` show `Exited (0)`. `web` and `engine` show `healthy`. The health
check returns `{"status":"ok","activeCalls":0}`, and the dashboard returns `200`.

### 5. Route the hostname

In the Cloudflare tunnel, route the hostname to `http://localhost:3110`. Cloudflare terminates
TLS, and tunnels pass the WebSocket upgrades that call audio needs. Then check from outside the
server:

```sh
curl https://vox.futurixai.com/health
```

Open the dashboard, sign up to create the first account, and connect providers on the
**Connections** page. For carrier settings, see [Exposing the engine to
carriers](../self-hosting/tunnels.md#3-configure-the-carrier).

## Updating

```sh
cd ~/VoxAI
git pull
docker compose up -d --build
```

Migrations run on every start, so a pull that adds one applies it before the apps restart. The
engine gets up to four minutes to finish live calls before it stops.

## Operating

| Task                      | Command                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------ |
| Follow logs               | `docker compose logs -f engine web worker`                                           |
| Restart after `.env` edit | `docker compose up -d`                                                               |
| Open a database shell     | `docker compose exec postgres psql -U voxai -d voxai`                                |
| Stop everything           | `docker compose down` (data stays in the `postgres-data` and `storage-data` volumes) |

`docker compose down -v` also deletes the volumes, which removes every workspace, call and
recording. Do not run it on a server whose data you need.

## The dev server

| Setting         | Value                       |
| --------------- | --------------------------- |
| SSH host        | `dev`                       |
| Checkout        | `~/VoxAI`                   |
| Proxy port      | `127.0.0.1:3110`            |
| Hostname        | `https://vox.futurixai.com` |
| Deploy key name | `dev server (read-only)`    |

The server runs other projects, which is why Bulbula publishes only the proxy port.
