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

- [ ] The TTS socket returns raw 16-bit little-endian PCM, with no WAV header, at the requested
      `sample_rate`, including 8000 Hz. Its reference defines no `output_format`, so the adapter
      sends none and converts to μ-law itself for a Twilio leg. If `output_format: "ulaw"` turns
      out to work, asking for it would save that conversion.
- [ ] How to stop an utterance mid-speech. No cancel message is documented and server frames
      carry no `context_id`, so `cancel` sends `context_close`, closes the socket, and opens a
      new one. Measure the time to first audio on the turn after a barge-in.
- [ ] A frame with `context_close: true` speaks the text the context still buffers, and
      `continue: true` alongside it keeps the socket open. The adapter ends every utterance
      that way.
- [ ] Each released segment of a context ends with its own `complete`. The adapter reports a
      `done` per `complete`, with the characters sent since the last one.
- [ ] The voice-list shape `{voices: [{voiceId, displayName, tags: {language, gender}}]}` from
      the reference, at both `/lightning-v3.1/get_voices` and `/lightning-v3.1-pro/get_voices`.
      The picker merges both pools, so also check whether a Pro voice works with
      `lightning_v3.1` and the reverse.
- [ ] The idle timeout arrives as an error frame and a close. The adapter logs it as a
      synthesizer error and reconnects on the next utterance.
- [ ] The ASR socket accepts 20 ms telephony frames. The docs suggest 4096-byte chunks, and the
      adapter forwards frames as they arrive.
- [ ] The ASR `keywords` parameter's format. The docs only call it a string, so the adapter
      does not send the agent's keywords.
- [ ] Partial transcripts arrive without an opt-in flag, and `speech_started` arrives with
      `vad_events=true`.
- [ ] Which Indian languages the `pulse` ASR model supports. The docs do not list them.

### Azure

- [ ] ASR accepts 8 kHz PCM through the SDK's push stream, or the adapter must upsample to
      16 kHz.
- [ ] Time to first audio from the SDK's synthesizer on a phone call, since it synthesises one
      utterance at a time.

### Google

- [ ] Streaming recognition and Chirp 3 HD streaming synthesis accept 8 kHz `MULAW`.
- [ ] Reconnecting the recognition stream before its five-minute limit loses no speech.

### Every new provider

- [ ] A live call on Twilio (8 kHz μ-law), Exotel or Plivo (8 kHz linear16), and the browser
      (16 kHz linear16), listening to the audio and reading the transcript.
- [ ] Interrupting the agent mid-sentence stops its audio promptly.
- [ ] The Connections page verifies a good key and rejects a bad one.
- [ ] The production image runs on Node 24, and the custom-header WebSocket test has only been
      run on Node 26.
