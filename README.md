# Bulbula

Bulbula is an open-source platform for building voice AI agents that answer and place real
phone calls. You run it on your own infrastructure and bring your own provider accounts:
speech-to-text, a language model, text-to-speech, and a phone carrier. Bulbula never holds a
platform key. Each workspace stores its own provider keys, encrypted at rest.

Licensed under [Apache-2.0](./LICENSE).

## What works today

- **Agent builder.** Pick a transcriber, a language model, and a voice, and write the prompt
  and the welcome message. Tune interruptions, endpointing, silence and maximum-duration
  hangups, voicemail detection, and DTMF. Every save creates a new version. Each call is pinned
  to the version it started on, and you can revert to any earlier version.
- **Outbound campaigns.** Upload contacts as CSV, set concurrency and a retry policy, and
  restrict dialling to calling hours in each contact's time zone.
- **Inbound calls** on any Twilio, Plivo, Telnyx, Exotel, or Vonage number whose voice webhook
  points at the engine.
- **Phone numbers.** Import the numbers you already have on your own Twilio, Plivo, or Telnyx
  account, and Bulbula points them at the engine. Exotel and Vonage numbers are added by hand.
- **Call history and analytics.** Transcripts, hangup reasons, interruptions, talk ratio, and
  per-stage latency (transcriber, model, voice) with p50 and p95.
- **Workspaces.** Several per installation, each with members, roles, and invite links.
- **Credential security.** Provider keys are envelope-encrypted with AES-256-GCM under a master
  key you hold, and each key can be checked with a free, read-only request to the provider.
- **No telemetry.** Bulbula sends nothing to us or to any analytics service. The Docker images
  also turn off Next.js telemetry. For local development, run
  `pnpm --filter @voxai/web exec next telemetry disable` once.

These features are not built yet: a browser test call in the dashboard, knowledge-base
retrieval during a call, outbound webhooks, recording playback, setting a call-transfer number
in the dashboard, creating custom tools in the dashboard, post-call summaries, and email (password reset and emailed
invitations).

## Supported providers

Generated from the adapter registries in `packages/providers` by `pnpm docs:providers`. A
provider under "Planned" appears in the catalogue but has no adapter, so a call that uses it
fails at setup.

<!-- providers:start -->

| Kind                   | Works today                                                                                                                                                       | Planned            |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| Speech-to-text         | Deepgram, Google Speech-to-Text, Gemini, OpenAI, ElevenLabs Scribe, AssemblyAI, Azure Speech, Sarvam, Smallest                                                    | Gladia, Soniox     |
| Language model         | OpenAI, Anthropic, Google Gemini, Azure OpenAI, Groq, OpenRouter, DeepSeek, Sarvam, Together AI, Fireworks AI, Cerebras, xAI, Mistral, OpenAI-compatible endpoint | None               |
| Text-to-speech         | ElevenLabs, Cartesia, Deepgram Aura, OpenAI, Google Text-to-Speech, Azure Speech, Sarvam, Smallest                                                                | Amazon Polly, Rime |
| Telephony              | Twilio, Plivo, Vobiz, Exotel, Vonage, Telnyx, Browser call                                                                                                        | SIP trunk          |
| Knowledge base storage | Cloudflare AI Search, Supermemory, Mem0                                                                                                                           | None               |
| Web search             | Exa                                                                                                                                                               | None               |
| Calendar               | Cal.com, Calendly, Google Calendar                                                                                                                                | None               |

<!-- providers:end -->

"Browser call" has an adapter, but the dashboard has no button to start one yet.

## Architecture

```
     browser            carrier (Twilio, Plivo, Telnyx)
        |                  |  webhooks      |  call audio (WebSocket)
        v                  v                v
  +-----------+     +-----------------------------+   POST /calls   +-------------+
  |    web    |     |           engine            | <-------------- |   worker    |
  | dashboard |     |  STT -> LLM -> TTS per call |                 | + scheduler |
  +-----------+     +-----------------------------+                 +-------------+
        |                         |                                        |
        v                         v                                        v
  +-------------------------------------------------+     +---------------------------+
  |              Postgres with pgvector             |     |  S3-compatible storage    |
  +-------------------------------------------------+     +---------------------------+
```

- `apps/web` is the Next.js dashboard. It handles sign-in, workspaces, agents, campaigns,
  numbers, and settings.
- `apps/engine` runs live calls. Carriers post call events to it and stream call audio to it
  over a WebSocket. For each call it runs the transcriber, the language model, and the voice,
  and it places outbound calls when the worker asks.
- `apps/worker` holds the background jobs: campaign dialling, call retries, recording download,
  and usage rollups. The jobs live in a Postgres table, so they survive restarts. A scheduler
  tick every five minutes enqueues them, and the long-running worker process runs them.
- Postgres stores everything, with the pgvector extension for knowledge-base embeddings.
- An S3-compatible bucket (AWS S3, Cloudflare R2, MinIO) stores recordings and uploads.

`packages/core` holds the shared schemas and the provider catalogue, `packages/db` the Drizzle
schema and migrations, `packages/providers` the provider adapters, and `packages/ui` the
interface primitives.

## Quickstart

You need Docker with Compose v2, Node 22 or later, and pnpm 11.

```sh
git clone https://github.com/Aqua-123/VoxAI.git
cd VoxAI
pnpm setup
docker compose up --build
```

`pnpm setup` creates `.env` from `.env.example` and generates the secrets. It never replaces a
value that is already set, so it is safe to rerun. Back up `CREDENTIAL_ENCRYPTION_KEY`: without
it, no stored provider key can be decrypted.

The first build takes a few minutes. Compose starts Postgres and object storage, applies the
database migrations, creates the storage bucket, and then starts the web app, the engine, the
worker, and the scheduler. When it is up:

1. Open <http://localhost:3000>, create an account, and create a workspace.
2. In **Connections**, connect one provider of each kind from the "Works today"
   column, for example Deepgram, OpenAI, ElevenLabs, and Twilio.
3. Create an agent.
4. Give the engine a public URL so your carrier can reach it. See
   [Exposing the engine to carriers](./docs/self-hosting/tunnels.md).

To check the services, run `curl http://localhost:3000/api/health`, which returns
`{"status":"ok"}`, and `curl http://localhost:3001/health`, which returns
`{"status":"ok","activeCalls":0}`.

### Local development

Run the datastores in Docker and the apps on your machine:

```sh
pnpm install
pnpm setup
docker compose up -d postgres storage storage-bootstrap
set -a; . ./.env; set +a
pnpm db:migrate
pnpm dev
```

The web app listens on port 3000 and the engine on 3001. `pnpm check` runs the type checker
and the linters, and `pnpm test` runs the tests. Read [CONTRIBUTING.md](./CONTRIBUTING.md)
before opening a pull request.

## Configuration

Every setting is an environment variable, documented in [`.env.example`](./.env.example).
Compose passes `.env` to every app container and overrides `NODE_ENV`, the engine's `PORT`, and
the in-network addresses (`DATABASE_URL`, `ENGINE_INTERNAL_URL`, `S3_ENDPOINT`).

| Variable                                                                               | Read by             | Required           | Purpose                                                                                                     |
| -------------------------------------------------------------------------------------- | ------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                         | web, engine, worker | yes                | Postgres connection string. Add `?sslmode=disable` for a server without TLS on a host other than localhost. |
| `DATABASE_POOL_MAX`                                                                    | web, engine, worker | no, default 5      | Connections per process.                                                                                    |
| `APP_URL`                                                                              | web                 | yes                | The dashboard's public origin. Must match the browser's address bar.                                        |
| `BETTER_AUTH_SECRET`                                                                   | web                 | yes, generated     | Signs session cookies. At least 32 characters.                                                              |
| `CREDENTIAL_ENCRYPTION_KEY`                                                            | web, engine, worker | yes, generated     | Base64 of 32 random bytes. Encrypts every stored provider key.                                              |
| `PUBLIC_ENGINE_URL`                                                                    | web, engine         | yes                | The engine's public origin, which carriers call.                                                            |
| `ENGINE_INTERNAL_URL`                                                                  | worker, web         | yes                | Where the worker and the web app reach the engine privately.                                                |
| `ENGINE_INTERNAL_TOKEN`                                                                | engine, worker, web | yes, generated     | Bearer token the worker and the web app send on the engine's internal API, to place a call or a test call.  |
| `WEBHOOK_SIGNING_SECRET`                                                               | worker              | no, generated      | Reserved for signing outbound webhooks, which are not built yet. At least 32 characters.                    |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`                   | worker, web         | for recordings     | Object storage. The secret is generated for the bundled storage.                                            |
| `S3_ENDPOINT`                                                                          | worker              | no                 | Set for R2, MinIO, or any non-AWS endpoint.                                                                 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | web                 | no                 | Social sign-in. Set both halves of a pair.                                                                  |
| `PORT`                                                                                 | web, engine         | no                 | Listening port. Defaults are 3000 for web and 3001 for the engine.                                          |
| `DRAIN_TIMEOUT_SEC`                                                                    | engine              | no, default 210    | How long live calls may continue after SIGTERM.                                                             |
| `MAX_CONCURRENT_CALLS`                                                                 | engine              | no, default 200    | Calls one engine accepts at once.                                                                           |
| `WEB_APP_ORIGIN`                                                                       | engine              | for test calls     | The dashboard's origin. Browser test calls are refused while it is unset.                                   |
| `MAX_WEB_CALLS_PER_WORKSPACE`                                                          | engine              | no, default 2      | Browser test calls one workspace may run at once.                                                           |
| `ENGINE_STUB_PROVIDERS`                                                                | engine              | no                 | `1` runs every call on keyless stub providers. Refused in production.                                       |
| `WORKER_CONCURRENCY`                                                                   | worker              | no, default 4      | Jobs one worker process runs at once.                                                                       |
| `LOG_LEVEL`                                                                            | web, engine, worker | no, default `info` | `debug`, `info`, `warn`, or `error`.                                                                        |

The code also reads `REDIS_URL`, `RESEND_API_KEY`, and `EMAIL_FROM`, but none of them does
anything yet: there is no Redis queue and no email sending.

## How carriers reach your engine

A carrier connects to the engine three ways, all built from `PUBLIC_ENGINE_URL`:

- `POST /webhook/<carrier>/incoming` when someone calls one of your numbers.
- `POST /webhook/<carrier>/status` when a call changes state.
- `wss://.../media/<callId>?token=...` for the call audio, authenticated by a per-call token.

For outbound calls the engine sends these URLs to the carrier with each call, so the carrier
console needs no setup. For inbound calls, the number's voice webhook must point at the
`incoming` route. On a server, put the engine behind HTTPS on a public hostname. On a laptop,
use a tunnel. [docs/self-hosting/tunnels.md](./docs/self-hosting/tunnels.md) covers both, with
the settings for Twilio, Plivo, and Telnyx.

For Twilio and Plivo, the engine verifies each webhook signature against `PUBLIC_ENGINE_URL`
plus the request path, so if `PUBLIC_ENGINE_URL` differs from the URL the carrier called, every
webhook is rejected. Telnyx signs only the request body.

## Deploying to Render

`render.yaml` is a Render Blueprint for the same services. Apply it from the Render dashboard,
then set the secrets it prompts for.

## License

Apache-2.0. See [LICENSE](./LICENSE).
