# Exposing the engine to carriers

Your phone carrier connects to the Bulbula engine from the internet. It posts call events to the
engine and streams call audio to it over a WebSocket. A carrier cannot reach `localhost`, so
until the engine has a public HTTPS URL, no call connects.

This guide covers a tunnel for local work, the settings to change, and the carrier console
settings for inbound calls. On a server, skip the tunnel: put Bulbula behind a reverse proxy that
terminates TLS and passes WebSocket upgrades, then follow the same steps with your hostname.

**Which port.** A Docker install (the all-in-one image or `docker-compose.yml`) serves the
dashboard and the engine together on port 3000, so the tunnel goes to 3000 and one setting,
`PUBLIC_URL`, covers both. With `pnpm dev` the engine runs on its own port, 3001, and the setting
is `PUBLIC_ENGINE_URL`. The examples below use the Docker port; for `pnpm dev`, use 3001 and
`PUBLIC_ENGINE_URL` instead.

## What the carrier calls

Every URL is built from `PUBLIC_ENGINE_URL`, which a Docker install takes from `PUBLIC_URL`:

| Route                                     | Used for                                                                     |
| ----------------------------------------- | ---------------------------------------------------------------------------- |
| `POST /webhook/<carrier>/incoming`        | Someone called one of your numbers. Telnyx also sends its call events here.  |
| `POST /webhook/<carrier>/status`          | A call changed state.                                                        |
| `GET /media/<callId>/<token>` (WebSocket) | The call audio, authenticated by a per-call token.                           |
| `/telephony/<carrier>/...`                | Call instructions Plivo and Vobiz fetch during outbound calls and transfers. |

`<carrier>` is `twilio`, `plivo`, `vobiz`, `telnyx`, `exotel` or `vonage`. The webhook routes
also accept `GET`, which Exotel and Vonage use.

## 1. Start a tunnel to port 3000

Use either tool. Both pass WebSocket traffic, which the call audio needs.

### cloudflared

```sh
cloudflared tunnel --url http://localhost:3000
```

It prints an address like `https://<words>.trycloudflare.com`. This quick tunnel needs no
Cloudflare account, and its address changes each time you start it. For an address that stays
the same, create a named tunnel in your Cloudflare account and route a hostname to
`http://localhost:3000`.

### ngrok

```sh
ngrok http 3000
```

It prints a forwarding address like `https://<id>.ngrok-free.app`. A free ngrok account
includes one static domain. To use it every time, run `ngrok http --url=<your-domain> 3000`.

## 2. Point Bulbula at the tunnel

Set the tunnel's address, with no trailing slash and no path. With Docker Compose, in `.env`,
then apply it:

```sh
PUBLIC_URL=https://<id>.ngrok-free.app
```

```sh
docker compose up -d
```

With the all-in-one image, start the container again with
`-e PUBLIC_URL=https://<id>.ngrok-free.app`. Open the dashboard at that address too: sign-in is
bound to it.

With `pnpm dev`, set `PUBLIC_ENGINE_URL` in `.env`, stop `pnpm dev`, export `.env` again
(`set -a; . ./.env; set +a`), and restart it.

Check the tunnel from outside your machine:

```sh
curl https://<id>.ngrok-free.app/health
```

The response is `{"status":"ok","activeCalls":0}`.

`PUBLIC_ENGINE_URL` must be the exact address the carrier calls. For Twilio, Plivo and Vobiz, the
engine checks each webhook's signature against `PUBLIC_ENGINE_URL` plus the request path, so a
different scheme or hostname makes every webhook fail with 403. When a quick tunnel restarts
with a new address, update `PUBLIC_ENGINE_URL` and every carrier setting below.

Leave `ENGINE_INTERNAL_URL` alone. The worker reaches the engine directly, not through the
tunnel.

The tunnel exposes every engine route, including `POST /calls`, which places calls on your
carrier account. Keep `ENGINE_INTERNAL_TOKEN` set so the engine rejects callers without it.

Exotel cannot sign its webhooks, so the Exotel webhook secret travels in the callback URL's
query string, and it can appear in access logs (your tunnel's or Render's, and Exotel's own).
Treat those logs as sensitive, and rotate the secret if they leak.

## 3. Configure the carrier

**Outbound calls need no carrier configuration.** The engine sends the status and audio URLs
with every call it places.

**Inbound calls need the number's voice webhook to point at the engine.** Bulbula does not buy
numbers. You import the numbers already on your carrier account on the **Phone numbers** page.
For Twilio, Plivo and Vobiz, Bulbula sets the number's webhook to the engine when you import it. For
Telnyx, it assigns the number to the Call Control application in your credentials, so that
application's webhook must point at the engine (see below). Exotel and Vonage numbers are
added by hand, and you set their webhook yourself. Every number needs its webhook set again
after the tunnel address changes. First connect the carrier's
credentials in **Connections**, because the engine uses them to verify the carrier's
signatures.

### Twilio

1. In the Twilio Console, open **Phone Numbers > Manage > Active numbers** and select the
   number.
2. Under **Voice Configuration**, set **A call comes in** to **Webhook**.
3. Set the URL to `https://<your-engine>/webhook/twilio/incoming` and the method to
   **HTTP POST**.
4. Save.

### Plivo

1. In the Plivo Console, open **Voice > Applications** and create an XML application.
2. Set **Answer URL** to `https://<your-engine>/webhook/plivo/incoming`, method **POST**.
3. Set **Hangup URL** to `https://<your-engine>/webhook/plivo/status`, method **POST**.
4. Open **Phone Numbers**, select the number, and assign it to the application.

### Telnyx

1. In the Telnyx Mission Control portal, open **Voice > Programmable Voice** and create a Call
   Control application.
2. Set the **Webhook URL** to `https://<your-engine>/webhook/telnyx/incoming`, with webhook API
   version 2.
3. In **Connections** in Bulbula, enter the application's ID as the **Connection ID**,
   and the public key from the Telnyx **API Keys** page as the **Webhook public key**. Inbound
   calls are rejected without the public key.
4. Import the number on the Bulbula **Numbers** page, which assigns it to the application.

## Troubleshooting

- **The carrier reports 403 on every webhook.** For Twilio, Plivo or Vobiz, `PUBLIC_ENGINE_URL` does
  not match the address the carrier called. Otherwise, the carrier's credentials in Bulbula are for a different account.
- **The call connects, then goes silent.** The carrier could not open the audio WebSocket.
  Check that the tunnel or proxy passes WebSocket upgrades and that `PUBLIC_ENGINE_URL` uses
  `https`.
- **Nothing reaches the engine.** Run `curl https://<your-engine>/health` from a machine
  outside your network.
