# Generic SIP trunks through a media gateway

Status: proposal. No code ships with this document.

## The problem

The catalogue lists a `sip` telephony provider (`packages/core/src/provider-registry.ts`) with a
SIP URI, username, password and realm. It is not runnable, and it cannot be made runnable the
way Twilio, Plivo, Telnyx, Exotel and Vonage were.

Every carrier Bulbula supports today does two things for us. It speaks SIP and RTP to the phone
network, and it turns a call into a WebSocket carrying audio frames that the engine reads
through a `TelephonyAdapter`. A bare SIP trunk does only the first. Somebody has to terminate
SIP signalling, negotiate codecs, receive RTP over UDP, deal with NAT, jitter and DTMF, and hand
the audio to the engine. The engine is a Node HTTP and WebSocket service on Render. It has no
SIP stack, cannot bind the UDP port range RTP needs, and should not grow either.

So "generic SIP" means running a media gateway beside the engine: a SIP server that accepts
the trunk and bridges each call's audio to the engine over a WebSocket. This document compares
the candidates and recommends one.

## Requirements

1. **Open source and self-hostable under terms compatible with an Apache-2.0 project.** A
   self-hoster has to be able to run it without a licence key or a per-channel cap.
2. **Bidirectional audio over a WebSocket**, so the gateway fits behind the existing
   `TelephonyAdapter` contract. The engine's media path, barge-in and transcoding stay as they
   are.
3. **Clear and mark primitives**, or equivalents. Barge-in needs both: drop queued audio, and
   learn when queued audio has played.
4. **Inbound and outbound.** Inbound: the trunk delivers a call, the gateway tells the engine,
   the engine creates the call row and returns a per-call media URL carrying its token.
   Outbound: the engine asks the gateway to dial through the trunk.
5. **Authenticated control.** The gateway's call-control API and its webhooks need the same
   treatment as a carrier's: no unauthenticated request starts or answers a call.
6. **Small operational footprint.** One container a self-hoster adds to `docker-compose`, with
   the RTP port range published. Not a cluster.

## Candidates

### Asterisk with `chan_websocket` and ARI

Asterisk's `chan_websocket` channel driver moves call media over a WebSocket. It shipped in
Asterisk 23.0.0, 22.6.0, 21.11.0 and 20.16.0. JSON control messages and the `transport_data`
parameter on ARI's `externalMedia` arrived in 20.18.0, 22.8.0 and 23.2.0.
([Asterisk docs](https://docs.asterisk.org/Configuration/Channel-Drivers/WebSocket))

- **Media:** binary frames of raw audio with no RTP headers, in most Asterisk codecs, including
  `ulaw` and `slin16`. Asterisk reframes and retimes what we send, so the engine does not have
  to pace packets. That is the same model as Vonage's websocket, which this PR's Vonage adapter
  already implements.
- **Control:** text frames. `FLUSH_MEDIA` drops queued audio, which is our `clear`.
  `MARK_MEDIA` returns a `MEDIA_MARK_PROCESSED` event, which is our `mark`. It also has
  `HANGUP`, `DTMF_END` events, and `MEDIA_XOFF` and `MEDIA_XON` for backpressure.
- **Connection direction:** Asterisk can dial out to a WebSocket defined in
  `websocket_client.conf`, adding per-call URI parameters with `v(name=value)`. That is how the
  media token reaches the engine's `/media/:callId` URL.
- **Call control:** ARI over HTTP and a WebSocket event stream. That covers placing outbound
  calls through the trunk (`POST /ari/channels`), answering, bridging the caller to an
  `externalMedia` channel, transferring, and hanging up.
- **Licence:** GPLv2. Asterisk runs as a separate process and Bulbula talks to it over HTTP and
  WebSocket, so nothing GPL is linked into Bulbula. Shipping an Asterisk container image beside
  Apache-2.0 code is the same arrangement as shipping Postgres beside it.
- **Footprint:** one container, plus a published UDP range for RTP. Official and community
  images exist, and the trunk is a few lines of `pjsip.conf`.
- **Risk:** the driver is new. The JSON control format is a few releases old, and community
  threads on 22.x external media show some rough edges. Pin a version and test it.

### LiveKit SIP

LiveKit's SIP service (Apache-2.0) connects a trunk to a LiveKit room, and an agent joins the
room as a participant. When self-hosting, the SIP service is deployed separately from the
LiveKit server, and dispatch rules map inbound calls to rooms.
([LiveKit SIP](https://docs.livekit.io/sip),
[dispatch rules](https://docs.livekit.io/telephony/accepting-calls/dispatch-rule/))

- **Fit:** poor for this engine. Audio arrives as Opus over WebRTC in a room, not as frames on a
  WebSocket. The engine would need a WebRTC client (the LiveKit Node SDK with native bindings),
  room management, and track subscription, which is a new transport rather than a new
  adapter. The `TelephonyAdapter` contract does not survive the change.
- **Footprint:** LiveKit server, the SIP service and Redis, which is three services before Bulbula's
  own.
- **When it would win:** if Bulbula moved to WebRTC for browser calls as well, one room
  transport could serve both. That is a larger decision than SIP support and should be taken on
  its own.

### jambonz

jambonz is a voice gateway built for exactly this job. Its `listen` verb streams 16-bit PCM
over a WebSocket in both directions at a configurable rate, with DTMF passed as text frames.
([listen verb](https://docs.jambonz.org/verbs/verbs/listen))

- **Fit:** good technically. The protocol is close to Vonage's.
- **Licence:** disqualifying for a default. Self-hosted jambonz needs a licence key tied to a
  domain. Trial keys last 30 days and are capped at 10 concurrent sessions, and free keys are
  for non-commercial use or pre-revenue startups on request.
  ([licensing](https://docs.jambonz.org/self-hosting/overview/licensing))
- **Footprint:** an SBC, a feature server, MySQL, Redis and InfluxDB, deployed with Ansible on
  VMs. The deployment scripts are offered to paid support customers.
  ([self-hosting](https://docs.jambonz.org/self-hosting))

A jambonz adapter could be offered later for teams that already run it, but it cannot be the
path a self-hoster gets by default.

### FreeSWITCH with an audio-streaming module

FreeSWITCH (MPL-1.1) can stream call audio over a WebSocket through a third-party module.
`mod_audio_stream` has bidirectional playback only in its commercial edition, which is free up
to 10 concurrent channels. `mod_audio_fork` supports playback from the server, and a mirror
lists it as MIT, which is not confirmed against the upstream repository.
([mod_audio_stream README](https://raw.githubusercontent.com/amigniter/mod_audio_stream/main/README.md))

- **Fit:** workable, but it relies on an out-of-tree module that a self-hoster would compile
  into FreeSWITCH, with an unclear licence or a channel cap. Call control is through ESL, which
  is less approachable than ARI's REST API.
- **When it would win:** for someone already running FreeSWITCH. It is not a better default
  than Asterisk, whose WebSocket media is built in.

## Comparison

|                            | Asterisk + chan_websocket         | LiveKit SIP      | jambonz              | FreeSWITCH + module                                |
| -------------------------- | --------------------------------- | ---------------- | -------------------- | -------------------------------------------------- |
| Licence for self-hosters   | GPLv2, separate process           | Apache-2.0       | Licence key required | MPL plus a module with a cap or an unclear licence |
| Fits `TelephonyAdapter`    | Yes, binary PCM plus text control | No, WebRTC rooms | Yes                  | Yes                                                |
| Clear and mark             | `FLUSH_MEDIA`, `MARK_MEDIA`       | Not applicable   | Partial              | Varies by module                                   |
| Services to add            | 1                                 | 3                | 5 or more            | 1, with a custom build                             |
| Maturity of the media path | New (2025)                        | Mature           | Mature               | Varies by module                                   |

## Recommendation

**Use Asterisk with `chan_websocket`, driven over ARI, as the generic SIP gateway.** Ship it as an
optional container in the self-hosting compose file, and add one `asterisk` telephony adapter
that replaces the placeholder `sip` entry.

It is the only candidate that is open source without a channel cap, needs one extra service, and
speaks the same shape of media protocol as an adapter that already exists (Vonage: binary
16-bit PCM plus JSON control). Its clear and mark primitives map one-to-one onto
`MediaSession.clear` and `MediaSession.mark`, so barge-in needs no special case.

## Design sketch

### Topology

```
PSTN carrier ──SIP/RTP──▶ Asterisk (pjsip trunk) ──WebSocket (binary PCM + JSON)──▶ engine /media/:callId
                              ▲      │
                              │      └─ARI events (WebSocket)──▶ engine
                              └──ARI REST (outbound calls, answer, hangup)── engine
```

### Credentials

The `sip` catalogue entry becomes `asterisk`, with:

- `ariUrl`: the Asterisk HTTP base, for example `https://asterisk.internal:8089`.
- `ariUsername` and `ariPassword` (secret): an ARI user from `ari.conf`.
- `endpoint`: the PJSIP endpoint name of the trunk, used to dial out (`PJSIP/{number}@{endpoint}`).

The trunk's own SIP credentials live in Asterisk's `pjsip.conf`, not in Bulbula. Asterisk is the
thing that registers with the carrier.

### Inbound

1. The trunk delivers an INVITE. The dialplan sends the channel to a Stasis application, such
   as `Stasis(voxai)`.
2. The engine holds the ARI event WebSocket open. On `StasisStart` it reads the dialled number,
   looks up the workspace, creates the call row, and mints the media token, as
   `answerIncomingCall` does today.
3. The engine creates an `externalMedia` channel with `transport=websocket`, `encapsulation=none`,
   `format=slin16`, and `transport_data` carrying `v(callId=…,token=…)` and `f(json)`. It bridges
   that channel to the caller, then answers.
4. Asterisk opens the WebSocket to the engine's `/media/:callId?token=…`. The media handler
   verifies the token exactly as it does for every carrier.

This is an event stream rather than a webhook, so it does not fit `parseWebhook` and
`answerIncoming` as they stand. The adapter would gain an optional
`subscribeIncoming(credentials, onCall)` hook that the engine starts per connected workspace.
That is the one interface change this design needs, and it is the main item to review.

### Outbound

`placeCall` posts to `POST /ari/channels` with `endpoint=PJSIP/{to}@{endpoint}`,
`app=voxai` and `callerId={from}`. On `StasisStart` for that channel, the engine bridges it to an
`externalMedia` channel as in the inbound case. `ChannelStateChange` and `ChannelDestroyed`
events map to status updates through `mapProviderStatus`.

### Media session

| `MediaSession` | chan_websocket                                                                   |
| -------------- | -------------------------------------------------------------------------------- |
| `writeAudio`   | Binary frames in multiples of `optimal_frame_size` from `MEDIA_START`            |
| `clear`        | `FLUSH_MEDIA`                                                                    |
| `mark(name)`   | `MARK_MEDIA` with the name as correlation id, answered by `MEDIA_MARK_PROCESSED` |
| `hangup`       | `HANGUP`                                                                         |
| DTMF           | `DTMF_END` events                                                                |
| Backpressure   | Pause writes between `MEDIA_XOFF` and `MEDIA_XON`                                |

The registry profile would be `linear16` at 16kHz (`slin16`). Asterisk transcodes from whatever
the trunk negotiated, usually G.711 μ-law, so the engine gets wideband-shaped audio without
knowing the trunk's codec. Asterisk caps a message at 65,500 bytes and hangs up the call on a
larger one, so `writeAudio` must split anything bigger.

### Security

- ARI is reachable only on the private network, or over TLS with its own credentials. It must
  never be published on the same public port as the engine.
- Media sockets authenticate with the existing per-call HMAC token.
- The SIP port should accept only the carrier's signalling IPs (`pjsip.conf` `identify` and
  ACLs, plus a firewall rule), since an open SIP port attracts toll-fraud scanners within
  minutes.

### Operations

- The compose service publishes 5060 (UDP and TCP) for SIP and a bounded RTP range, such as
  10000 to 10099 for about 50 concurrent calls, set in `rtp.conf`.
- Behind NAT, `external_media_address` and `external_signaling_address` in `pjsip.conf` must be
  the public address. Wrong values here produce one-way audio, the most common failure in
  self-hosted SIP.
- Pin an Asterisk release that has JSON control (22.8.0, 23.2.0 or later).

## Open questions

1. Is a long-lived ARI event connection per workspace acceptable in the engine, or should
   inbound go through a thin dialplan `CURL()` webhook to keep the engine stateless?
2. Should the Asterisk container be part of the default compose file, or a separate profile that
   only SIP users enable?
3. Before the adapter is written, run a spike against a real trunk to confirm `chan_websocket`'s
   behaviour under packet loss and its `MEDIA_MARK_PROCESSED` timing on the pinned version.
