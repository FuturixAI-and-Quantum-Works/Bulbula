<div align="center">

<img src="./apps/web/app/icon.svg" alt="Bulbula logo" width="88" height="88">

# Bulbula

**Open-source voice AI agents that answer and place real phone calls.**

Self-hosted. Bring your own speech, model, voice and carrier. One `docker run` to start.

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](./LICENSE)
[![CI](https://github.com/FuturixAI-and-Quantum-Works/Bulbula/actions/workflows/ci.yml/badge.svg)](https://github.com/FuturixAI-and-Quantum-Works/Bulbula/actions/workflows/ci.yml)
[![Docker](https://img.shields.io/badge/docker-ghcr.io-2496ED?logo=docker&logoColor=white)](#-quickstart)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](./CONTRIBUTING.md)

[Quickstart](#-quickstart) · [Features](#-features) · [Providers](#-providers) · [Docs](./docs/README.md) · [Roadmap](#-roadmap) · [Contributing](./CONTRIBUTING.md)

<br>

<img src="./docs/images/agent.png" alt="The Bulbula dashboard: an agent's first line, instructions, voice and models, with a test call panel on the right" width="900">

</div>

<br>

Bulbula is a platform for building voice agents that talk to people over the phone. Pick a
speech-to-text service, a language model, a voice and a phone carrier, write what the agent
should do, and point a number at it. Bulbula runs the live call: it listens, works out when the
caller has finished, thinks, speaks, handles interruptions, uses tools, and keeps a record of
what happened.

## ✨ Why Bulbula

- **Yours to run.** It runs on your servers with your provider accounts. No platform key, no
  per-minute markup, no telemetry.
- **No lock-in.** 37 providers across speech-to-text, language models, voices and carriers.
  Mix them freely, per agent.
- **Real phone calls.** Inbound and outbound on Twilio, Plivo, Vobiz, Telnyx, Exotel and
  Vonage, plus a browser test call that needs no carrier at all.
- **Made for India too.** Ten Indian languages in the picker, Sarvam and Smallest for Indian
  speech and voices, and Vobiz and Exotel for Indian numbers.
- **Batteries included.** Campaigns, call history, analytics, workspaces and roles, in one
  dashboard.

## 🚀 Quickstart

All you need is Docker.

```sh
docker run -d --name bulbula -p 3000:3000 -v bulbula:/data --stop-timeout 240 \
  ghcr.io/futurixai-and-quantum-works/bulbula
```

Then:

1. Open **<http://localhost:3000>** and create an account and a workspace.
2. In **Connections**, connect a provider for each job a call needs: listening, the model and
   the voice, for example Deepgram, OpenAI and ElevenLabs. An OpenAI key alone covers all
   three, and the page shows which jobs are still missing.
3. Create an agent from a template and press **Test call** to talk to it from your browser.

That one container runs everything: Postgres, object storage, the dashboard, the engine, the
worker and the scheduler. The first start generates the secrets and keeps them in the `bulbula`
volume.

> [!IMPORTANT]
> Back up `CREDENTIAL_ENCRYPTION_KEY` from `/data/secrets.env` in the volume. Without it, no
> stored provider key can be decrypted.

**For production**, run one container per service with Docker Compose. There's no setup step
here either:

```sh
curl -O https://raw.githubusercontent.com/FuturixAI-and-Quantum-Works/Bulbula/main/docker-compose.yml
docker compose up -d
```

Ready for real calls? See [Taking phone calls](#-taking-phone-calls).

## 🧩 Features

<table>
<tr>
<td width="50%" valign="top">

### 🤖 Agents

- **One-page agent editor**: what it says, its voice and models, abilities and phone. Start
  from a template for support, sales, appointments or reminders.
- **Suggested stacks** from the providers you've connected, changed in one sheet.
- **Voice library** that plays a voice's sample, or has any voice speak your greeting.
- **Voice gender**, so the agent speaks of itself in matching grammar, as Hindi needs.
- **Advanced settings** in one searchable sheet, with a reset for each section.
- **Variables** such as `{caller_name}`, filled in on every call.
- **16 languages** in the picker. An agent with several switches mid-call when the caller does.
- **Versions.** Each call is pinned to the version it started on. Revert or duplicate any time.
- **Test call** from the browser with your microphone.

</td>
<td width="50%" valign="top">

### 💬 Conversation

- **Streaming.** Transcriber, model and voice run at once, so the agent starts speaking
  before it has finished thinking.
- **Endpointing** that uses the transcriber's own end-of-turn model where there is one.
- **Barge-in** you can tune, which lets a caller's "mm-hm" or "haan" pass.
- **Silence and duration limits**, an "are you still there?" check, and voicemail detection.
- **Self-healing.** Stalled models are retried and dropped transcribers reopened mid-call.

</td>
</tr>
<tr>
<td valign="top">

### 🛠️ Tools during a call

- Hang up, or transfer to a number, warm or cold.
- Web search through Exa.
- Check availability and book on Google Calendar, Cal.com or Calendly.
- Your own **HTTP endpoints**, with a test panel in the dashboard.
- Any **MCP server**, including ones that sign in with OAuth.
- A short "one moment" while a lookup runs, so the caller never hears dead air.

</td>
<td valign="top">

### 📣 Calls and campaigns

- **Inbound** on any supported carrier, **outbound** now, later, or in bulk.
- **Campaigns** from a CSV or a saved contact list, with concurrency, retries, and calling
  hours in each contact's own time zone.
- **Data collection.** Say what to gather and which outcomes count; each call gets a summary
  and the results export as CSV.
- **Numbers.** Import the numbers you already own and Bulbula points them at the engine.

</td>
</tr>
<tr>
<td valign="top">

### 📊 After the call

- **Call history** you can filter by agent, status, direction and date, with live calls on top.
- **Call detail** with the summary, a timeline of who spoke when, and the transcript with
  interruption counts. The hangup reason, talk-to-listen ratio and extracted data sit in a
  details drawer.
- **Latency per turn**, split into transcriber, model and voice, with the slowest stage named.
- **Analytics.** Answer rate, talk time, and median and p95 response time, against the
  previous period.
- **Usage** by provider and agent, and **live calls** with a transcript that grows as they go.

</td>
<td valign="top">

### 🔐 Running it

- **Home** with setup progress, live calls while they happen, and the last day's numbers.
- **Connections** shows which jobs a call needs are covered, with keys in a side drawer.
- **Workspaces** with owner, admin and member roles, and invitation links.
- **Envelope encryption.** Provider keys are sealed with AES-256-GCM under a key only you hold.
- **Key checks.** Test any key with a free, read-only request before you rely on it.
- **Sign-in** with email and password, and optionally Google or GitHub.
- **⌘K search** across agents, calls, numbers and campaigns.
- **No telemetry.** Nothing is sent to us or to any analytics service.

</td>
</tr>
</table>

<div align="center">
<img src="./docs/images/call.png" alt="A call in Bulbula: its summary, a timeline of who spoke when, and the transcript with each reply's latency split into heard, thought and spoke" width="900">
</div>

## 🔌 Providers

Every provider runs on your own account. Keys are added per workspace on the **Connections**
page, never in a config file.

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

The table is generated from the adapter registries by `pnpm docs:providers`, so it always
matches the code. "Browser call" powers **Test call**. Knowledge sources can be added and
indexed today, but agents can't search them during a call yet.

**Missing one?** A provider is a catalogue entry plus an adapter.
[CONTRIBUTING.md](./CONTRIBUTING.md#add-a-provider) walks you through it.

## 📞 Taking phone calls

A carrier reaches Bulbula over the internet, so set `PUBLIC_URL` to a public HTTPS address that
leads to port 3000:

```sh
docker run -d --name bulbula -p 3000:3000 -v bulbula:/data --stop-timeout 240 \
  -e PUBLIC_URL=https://voice.example.com \
  ghcr.io/futurixai-and-quantum-works/bulbula
```

On a server, put a TLS-terminating proxy in front. On a laptop, use a tunnel such as
`cloudflared` or `ngrok`. Then:

1. Add your carrier's credentials in **Connections**.
2. Import your number on the **Phone numbers** page. For Twilio, Plivo, Vobiz and Telnyx,
   Bulbula sets the number's voice webhook for you.
3. Give the number an agent, and call it.

Outbound calls need no carrier setup: Bulbula sends its addresses with every call. Every
carrier webhook is verified before it's acted on, by the carrier's signature or, for Exotel,
which signs nothing, by a per-workspace secret.

📖 [Exposing the engine to carriers](./docs/self-hosting/tunnels.md) has the console settings
for each carrier and a troubleshooting list.

## 🏗️ How it works

```mermaid
flowchart LR
    caller(["📱 Caller"]) <--> carrier["Carrier<br/>Twilio, Plivo, Telnyx…"]
    carrier <-->|"webhooks + audio"| engine
    you(["🧑‍💻 You"]) --> web["<b>web</b><br/>dashboard"]
    you -.->|"test call"| engine
    web -->|"internal API"| engine["<b>engine</b><br/>live calls"]
    worker["<b>worker</b> + scheduler<br/>campaigns, analysis"] -->|"place call"| engine
    engine <--> ai["Speech-to-text<br/>Language model<br/>Text-to-speech"]
    web & engine & worker --> db[("Postgres<br/>+ pgvector")]
    worker --> s3[("S3-compatible<br/>storage")]
```

Each turn of a call streams through three providers at once:

```mermaid
sequenceDiagram
    participant C as Caller
    participant E as Engine
    participant S as Speech-to-text
    participant L as Language model
    participant T as Text-to-speech
    C->>E: Audio, streamed
    E->>S: Audio
    S-->>E: Transcript, as it's spoken
    Note over E: Endpointing decides the caller has finished
    E->>L: Conversation and tools
    L-->>E: Reply, token by token
    E->>T: Each sentence as soon as it's complete
    T-->>E: Speech
    E-->>C: The agent speaks
    Note over C,E: If the caller talks over the agent, playback stops
```

| Part                                         | What it does                                                                                   |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [`apps/web`](./apps/web)                     | The Next.js dashboard: agents, tools, knowledge, numbers, campaigns, calls, analytics, usage.  |
| [`apps/engine`](./apps/engine)               | Runs live calls: carrier webhooks, call audio, turn-taking, tools, transfers and dialling.     |
| [`apps/worker`](./apps/worker)               | Jobs from a Postgres queue: campaigns, scheduled calls, recordings, analysis, indexing, usage. |
| [`packages/core`](./packages/core)           | Shared schemas and the provider catalogue.                                                     |
| [`packages/db`](./packages/db)               | The Drizzle schema and migrations.                                                             |
| [`packages/providers`](./packages/providers) | Every adapter: speech-to-text, models, voices, carriers, calendars, knowledge, MCP.            |
| [`packages/ui`](./packages/ui)               | The interface primitives and design tokens.                                                    |

The job queue lives in Postgres, so there's no Redis to run. Recordings go to any S3-compatible
bucket: AWS S3, Cloudflare R2 or the bundled MinIO.

## 📚 Documentation

| Guide                                                              | Covers                                                                       |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| [Running Bulbula with Docker](./docs/self-hosting/docker.md)       | The all-in-one image and Compose, your own Postgres or S3, scaling, updates. |
| [Exposing the engine to carriers](./docs/self-hosting/tunnels.md)  | Tunnels, `PUBLIC_URL`, and the console settings for each carrier.            |
| [Deploying to a single server](./docs/deployment/single-server.md) | Compose behind a Cloudflare tunnel, with backups and day-to-day operations.  |
| [Configuration](./docs/configuration.md)                           | Every environment variable, which app reads it, and its default.             |
| [Contributing](./CONTRIBUTING.md)                                  | Development setup, the checks a PR must pass, and adding a provider.         |

## 🧑‍💻 Development

You need Node 22+, pnpm 11 and Docker with Compose 2.24+.

```sh
git clone https://github.com/FuturixAI-and-Quantum-Works/Bulbula.git
cd Bulbula
pnpm install
pnpm run setup            # writes .env with generated secrets
docker compose -f docker-compose.yml -f docker/compose.dev.yml up -d postgres storage storage-bootstrap
set -a; . ./.env; set +a
pnpm db:migrate
pnpm dev
```

The dashboard runs on <http://localhost:3000> and the engine on <http://localhost:3001>. Set
`ENGINE_STUB_PROVIDERS=1` to try the call path with no provider keys at all.

| Command               | What it does                                                  |
| --------------------- | ------------------------------------------------------------- |
| `pnpm dev`            | Runs every app in watch mode.                                 |
| `pnpm check`          | Types, lint, design-token and contrast rules, provider table. |
| `pnpm test`           | Every test, with `node --test`.                               |
| `pnpm db:generate`    | Generates a migration after a schema change.                  |
| `pnpm db:studio`      | Opens Drizzle Studio on your database.                        |
| `pnpm docs:providers` | Regenerates the provider table in this README.                |

## 🧭 Roadmap

- [ ] **Knowledge-base answers during a call.** Sources are added and indexed today; agents
      can't search them mid-call yet.
- [ ] **Recording playback** in the dashboard, and recording inbound calls. Outbound calls are
      recorded and stored today.
- [ ] **Summaries for every call.** Today they're made for campaign calls.
- [ ] **File uploads** to the knowledge base. Sources are added by URL today.
- [ ] **Outbound webhooks** to your own systems.
- [ ] **Email** for password resets and invitations. Invitation links are copied by hand today.
- [ ] **A public REST API** with API keys.
- [ ] **SIP trunks**, so any carrier can connect. See the [design note](./docs/design/generic-sip.md).
- [ ] The providers under "Planned" above.

Want to pick one up? Open an issue first so we can agree on the approach.

## 🤝 Contributing

Bug reports, provider adapters, fixes and docs are all welcome.

1. Read [CONTRIBUTING.md](./CONTRIBUTING.md) for setup and the step-by-step provider guide.
2. Read [AGENTS.md](./AGENTS.md) for the code conventions review enforces.
3. Make sure `pnpm check` and `pnpm test` pass, then open a pull request.

## 🔒 Security

Please don't report a vulnerability in a public issue. Use **Report a vulnerability** on the
[Security tab](https://github.com/FuturixAI-and-Quantum-Works/Bulbula/security) instead. See
[SECURITY.md](./SECURITY.md) for what's in scope and how to harden an install.

## 📄 License

Bulbula is licensed under the [Apache License 2.0](./LICENSE).

<div align="center">
<br>
<sub>Built by <a href="https://futurixai.com">FuturixAI</a>. If Bulbula is useful to you, a ⭐ helps others find it.</sub>
</div>
