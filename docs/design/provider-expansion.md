# Provider expansion: Sarvam, Smallest, Azure, Google

This note records what was added, the choices behind it, and what still has to be checked
against the live APIs. The adapters were written from the providers' published docs. Where
those docs contradict themselves or say nothing, the adapter takes the most likely reading and
the question is listed under [Test after implementation](#test-after-implementation).

## Scope

| Service | Added                                   |
| ------- | --------------------------------------- |
| ASR     | Sarvam, Smallest, Azure Speech, Google  |
| LLM     | Sarvam                                  |
| TTS     | Sarvam, Smallest, Azure Speech, Google  |

Credentials are stored one row per provider id, whatever the service. One Sarvam key covers
ASR, LLM and TTS, and one Azure Speech key and region covers ASR and TTS.

## Decisions

- **Azure uses the official Speech SDK** (`microsoft-cognitiveservices-speech-sdk`). The
  WebSocket protocol it speaks is not publicly documented, and a copy of it reverse-engineered
  from the SDK source could break without notice.
- **Google uses the official client libraries** (`@google-cloud/speech`,
  `@google-cloud/text-to-speech`). Streaming recognition and streaming synthesis are offered
  over gRPC only, and the libraries also handle the service-account token exchange.
- **One Azure Speech id.** Azure TTS was catalogued as `azuretts` and Azure ASR as
  `azure-speech`, which made a user enter the same key and region twice. TTS now uses
  `azure-speech`, and a migration moves any stored `azuretts` credential.
- **The synthesizer receives the agent's language.** Sarvam requires a language code, and
  Smallest and Google accept one. The engine passes the agent's `primaryLanguage` to
  `SynthesizerAdapter.open`.
- **Smallest authenticates with a header on the WebSocket handshake.** Node's built-in
  `WebSocket` sends custom headers (measured on Node 26 against a local server). Sarvam's
  sockets take the key as a subprotocol instead.

## Test after implementation

Each item names the assumption the adapter makes today.

### Sarvam

- [ ] TTS socket returns raw `linear16` or `mulaw` when asked. The reference lists both codecs
      but its prose says MP3 only. If MP3 is all it sends, the TTS adapter cannot be used on a
      call until it decodes MP3.
- [ ] The `api-subscription-key.<key>` subprotocol authenticates the TTS socket, not only ASR.
- [ ] The realtime ASR endpoint (`/speech-to-text-realtime/ws`) is open to our account. It is in
      beta and closes with code 4000 when access is denied.
- [ ] `/v1/chat/completions` streams in OpenAI's SSE shape and returns tool calls in OpenAI's
      shape. Sarvam only describes its v2 endpoint as OpenAI-compatible.
- [ ] The cheapest request that proves a key is valid. Sarvam documents no list or account
      endpoint.

### Smallest

- [ ] The TTS socket honours `output_format: "ulaw"` and `"pcm"` at 8000 Hz. The WebSocket
      examples never set it.
- [ ] How to stop an utterance mid-speech. No cancel message is documented, so the adapter drops
      audio from an abandoned context.
- [ ] The voice-list response shape at `/waves/v1/lightning-v3.1/get_voices`.
- [ ] Which Indian languages the `pulse` ASR model supports. The docs do not list them.

### Azure

- [ ] ASR accepts 8 kHz PCM through the SDK's push stream, or the adapter must upsample to
      16 kHz.
- [ ] Time to first audio from the SDK's synthesizer on a phone call, since it synthesises one
      utterance at a time.

### Google

- [ ] Streaming recognition and Chirp 3 HD streaming synthesis accept 8 kHz `MULAW`.
- [ ] Reconnecting the recognition stream before its five-minute limit loses no speech. The
      adapter rotates at 4.5 minutes between utterances, or at 4 minutes 45 seconds mid-utterance,
      and replays up to 15 seconds of audio not yet covered by a final result.
- [ ] Sending the replayed audio faster than real time is accepted on the new stream.
- [ ] `chirp_2` streams from `us-central1` and `chirp_3` from `us`, each through its regional
      endpoint (`<location>-speech.googleapis.com`). Google's language table shows `chirp_3`
      under `us` and does not show `chirp_2` under `us`.
- [ ] `chirp_3` returns interim results when streaming. Google's own sample turns them off.
- [ ] Several `languageCodes` (the agent's language plus its hints) are accepted by each model.
      Some v2 models take only one.
- [ ] The client decodes `speechEventType` and `ssmlGender` as enum names and `Duration.seconds`
      as a string, as google-gax's loader options say. The adapters also accept numbers for the
      speech event, but a numeric gender would be dropped.
- [ ] Chirp 3 HD streaming synthesis honours `speakingRate`, and `PCM` comes back without a WAV
      header. The adapter strips one from the first chunk if it appears.
- [ ] The voice's locale (`en-US-Chirp3-HD-Charon` is `en-US`) is preferred over the agent's
      language, on the assumption that Google refuses a Chirp voice under another locale.
- [ ] Keywords are not sent. v2 takes them as an inline phrase set under `adaptation`, and it is
      unclear which models accept adaptation while streaming.
- [ ] Listing recognizers in `global` is enough to prove a service account works in the regional
      locations the Chirp models use.

### Every new provider

- [ ] A live call on Twilio (8 kHz μ-law), Exotel or Plivo (8 kHz linear16), and the browser
      (16 kHz linear16), listening to the audio and reading the transcript.
- [ ] Interrupting the agent mid-sentence stops its audio promptly.
- [ ] The Connections page verifies a good key and rejects a bad one.
- [ ] The production image runs on Node 24, and the custom-header WebSocket test has only been
      run on Node 26.
