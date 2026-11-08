# Contributing to Bulbula

This guide covers setting up a development environment, the checks a
pull request must pass, and how to add a provider.

By contributing, you agree that your contribution is licensed under the
[Apache License 2.0](./LICENSE).

## Set up

You need Node 22 or later, pnpm 11, and Docker with Compose 2.24 or later.

```sh
pnpm install
pnpm run setup
docker compose -f docker-compose.yml -f docker/compose.dev.yml up -d postgres storage storage-bootstrap
set -a; . ./.env; set +a
pnpm db:migrate
pnpm dev
```

The web app runs on <http://localhost:3000> and the engine on <http://localhost:3001>. To test
real calls, give the engine a public URL as described in
[docs/self-hosting/tunnels.md](./docs/self-hosting/tunnels.md).

`docker/compose.dev.yml` publishes Postgres and MinIO on loopback with the credentials from your
`.env`. To try your change the way users run it, build the images from your checkout with
`docker compose up -d --build`; see [docs/self-hosting/docker.md](./docs/self-hosting/docker.md).

## Conventions

Read [AGENTS.md](./AGENTS.md) before you write code. It defines the rules that review and lint
enforce:

- Interface code uses only the primitives in `packages/ui`, and every design value comes from a
  token in `packages/ui/src/theme.css`.
- External data (HTTP bodies, webhooks, provider responses, environment variables) is parsed
  with Zod at the boundary.
- Expected failures are `Result` values, not exceptions.
- Logs never contain a secret or an API key.

## Before you open a pull request

```sh
pnpm check
pnpm test
```

`pnpm check` runs the type checker, oxlint with the project's plugins, the design-token, theme
and contrast checks, and a check that the provider table in `README.md` matches the code. Both
commands must pass.

`pnpm run setup` needs `run`: plain `pnpm setup` is a built-in pnpm command that sets up pnpm
itself, and does not write `.env`.

Write commit messages as one sentence that says what changed and why, in the style of
`git log --oneline`.

## Schema changes

Edit the Drizzle schema in `packages/db/src/schema`, then generate a migration:

```sh
pnpm db:generate
```

Commit the generated SQL in `packages/db/migrations`. Never edit a migration that is already on
`main`; add a new one.

## Add a provider

A provider is a speech-to-text service, a language model, a text-to-speech service, or a phone
carrier. Each one has two halves:

- A **catalogue entry** in `packages/core`, which the settings page and the agent builder read.
- An **adapter** in `packages/providers`, which the engine runs during a call.

A catalogue entry without an adapter shows up in the dashboard, and every call that uses it
fails at setup. Add both halves in the same pull request.

The steps below use a speech-to-text provider called `acme` as the example. Language-model and
text-to-speech providers follow the same steps in `llm/` and `tts/`.

### 1. Add the catalogue entry

In `packages/core/src/provider-registry.ts`, add an object to the array for its kind
(`sttProviders`, `llmProviders`, `ttsProviders`, or `telephonyProviders`). Give it:

- `kind`, the literal for its array: `"stt"`, `"llm"`, `"tts"`, or `"telephony"`.
- `id`, a short lowercase identifier that is stored in agent configs. Do not rename it later.
- `name`, shown in the dashboard.
- `credentials`, the fields the settings form asks for. Mark keys and tokens `secret: true`.
  Use `apiKeyField` when the provider needs only an API key.
- `docsUrl`, the page where a user creates a key.
- The fields its kind requires, such as `models` and `streaming` for speech-to-text, or
  `audio` and `callTransfer` for telephony.

The id unions and Zod enums derive from these arrays, so no other file in `packages/core`
changes.

### 2. Write the adapter

Create `packages/providers/src/stt/acme.ts` and export an object that implements the contract
for its kind in `packages/providers/src/types.ts`:

| Kind           | Contract                                                                                                                                                                                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Speech-to-text | `TranscriberAdapter`: `open()` returns a session with `write`, `finish`, `events`, and `close`.                                                                                                                                                                                                              |
| Language model | `LlmAdapter`: `generate()` returns an async iterable of `text_delta`, `tool_call`, `done`, and `error` events.                                                                                                                                                                                               |
| Text-to-speech | `SynthesizerAdapter`: `open()` returns a session with `speak`, `flush`, `cancel`, `events`, and `close`, plus `listVoices()`.                                                                                                                                                                                |
| Telephony      | `TelephonyAdapter` in `telephony/types.ts`: `placeCall`, `endCall`, `transferCall`, `parseWebhook`, `answerIncoming`, `attachMediaSocket`, and optionally `listNumbers` and `setInboundUrl`. Bulbula never buys or releases numbers; these two let the dashboard import a number and point it at the engine. |

Read the comments at the top of `types.ts` first. Streams are async iterables, and a failure in
the middle of a call is an `error` event, not a thrown exception.

Use the helpers the existing adapters use:

- `requireCredential` from `http.ts` to read a credential field and fail with a clear message
  when it is missing.
- `providerFetch` and `providerFetchJson` from `http.ts` for HTTP requests.
- `socketOpen` and `socketMessages` from `http.ts` for streaming WebSockets.
- `openEventStream` from `sse.ts` for server-sent events.
- `convertAudio` and the other functions in `audio.ts` to match the telephony audio format.

Parse every provider response with a Zod schema. Keep the API key in a header, never in a URL.

Read the closest existing adapter before you start. `stt/deepgram.ts`, `llm/anthropic.ts`,
`tts/elevenlabs.ts`, and `telephony/twilio.ts` are complete examples.

### 3. Register the adapter

Add the adapter to the map in `packages/providers/src/stt/registry.ts` (or `llm/`, `tts/`, or
`telephony/`) under the same `id` as the catalogue entry. The engine finds adapters only
through these maps.

Then regenerate the provider table in the README:

```sh
pnpm docs:providers
```

`pnpm check` fails until the table matches the registries.

### 4. Add a credential check

In `packages/providers/src/verify.ts`, add a probe to the `probes` map under its kind and id.
A probe makes one free, read-only request that succeeds only with a valid key, such as listing
models or reading the account. `bearerProbe(id, url)` covers providers that take a bearer token.
If the provider has no such endpoint, add a sentence to `unsupportedReasons` that tells the user
why the key cannot be tested.

### 5. Test it

Put tests next to the adapter, as `acme.test.ts`. The test runner is `node --test` with tsx,
and `pnpm test` runs every `src/**/*.test.ts` file in the packages that define a `test` script.

Test the pure functions that turn the provider's wire format into Bulbula events: message
parsing, request building, and error mapping. Use payloads copied from the provider's real
responses, not invented ones. `llm/openai.test.ts` and `stt/deepgram.test.ts` show the pattern.
The lint rules forbid module mocking, so keep network calls out of the functions under test.

### 6. Telephony only

A carrier also needs:

- Webhook signature verification in `parseWebhook`, over whatever the carrier signs: the raw
  body, and for carriers that sign the URL, the URL built from `PUBLIC_ENGINE_URL`.
- The markup or API call that tells the carrier to stream audio to the engine, in
  `streamInstruction`.
- Media framing for its WebSocket messages, in `attachMediaSocket`. `telephony/wire.ts` holds
  the shared framing helpers.
- An `audio` profile in the catalogue entry with the encoding and sample rate the carrier
  streams.

- The carrier's dialled-number and call-id field names in `routeFromRawBody` in
  `apps/engine/src/http/server.ts`. The engine reads them to find the workspace, and so the
  credentials, before it verifies the signature. It parses the body as a form today, so a
  carrier that posts JSON also needs a JSON branch there.

The engine serves `POST /webhook/<id>/incoming` and `POST /webhook/<id>/status` for every
registered carrier id.
