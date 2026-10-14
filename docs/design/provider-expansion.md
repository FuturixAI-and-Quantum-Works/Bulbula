# Provider expansion: Sarvam, Smallest, Azure, Google

This note records what was added, the choices behind it, and what still has to be checked
against the live APIs. The adapters were written from the providers' published docs. Where
those docs contradict themselves or say nothing, the adapter takes the most likely reading and
the question is listed under [Test after implementation](#test-after-implementation).

## Scope

| Service | Added                                  |
| ------- | -------------------------------------- |
| ASR     | Sarvam, Smallest, Azure Speech, Google |
| LLM     | Sarvam                                 |
| TTS     | Sarvam, Smallest, Azure Speech, Google |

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
- **The engine declares the speech SDKs as its own dependencies.** `apps/engine/build.mjs`
  keeps external only the packages the engine's manifest names, and the Google clients fail
  at import when bundled (`Dynamic require of "events" is not supported`). The web app needs
  no such entry: Turbopack externalises them through `serverExternalPackages` and links them
  into `.next/node_modules`.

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
- [ ] A one-token chat completion (`max_tokens: 1` on `sarvam-105b-conversations`) answers 200
      for a good key and 401 or 403 for a bad one. Sarvam documents no list or account
      endpoint, so the probe uses this, and it bills a few tokens.
- [ ] The chat stream reports usage without `stream_options`. The adapter does not send the
      field, because Sarvam's reference does not list it. Without usage a turn is costed at
      zero.
- [ ] Sarvam's default `reasoning_effort` is `medium`, and the adapter does not send the field
      for Sarvam models. Measure time to first token on `sarvam-105b-conversations`.
- [ ] One TTS `final` event arrives per `flush`, not per synthesised chunk. The `done` event
      counts the characters sent since the previous `final`.
- [ ] Bulbul joins `text` fragments verbatim, so a word split across two LLM deltas is read as
      one word. The adapter sends fragments unchanged.
- [ ] `speech_sample_rate` is accepted as a string (`"8000"`), as the reference shows it.
- [ ] Raw `linear16` arrives without a WAV header. The adapter refuses audio whose
      `content_type` names a compressed codec, and plays anything else as raw PCM.
- [ ] The v2 speakers (`anushka`, `manisha`, `vidya`, `arya`, `abhilash`, `karun`, `hitesh`)
      still work. The current docs list v3 and v4-flash speakers but no longer list v2.
- [ ] Saaras accepts `silence_duration_ms` down to our `endpointingMs` minimum of 50, and
      `prefix_padding_ms` up to our maximum of 1000. The adapter passes both through.
- [ ] Whether `vad.speech_end` arrives before or after the utterance's `transcript.final`. The
      reference does not say. The adapter emits `turn_end` only after the final, in either
      order.
- [ ] How long Saaras waits before its 1008 inactivity close. The adapter sends no `ping`,
      because a telephony leg sends audio continuously, silence included.
- [ ] The format of Saaras's `keyterms` parameter. The reference only calls it a string, so the
      transcriber's keywords are not sent yet.
- [ ] Odia is `od-IN` on Bulbul and `or-IN` on Saaras, per each reference. Each adapter maps
      the BCP 47 `or` to its own code.
- [ ] When Sarvam closes the TTS socket on its own, the adapter reports one error and opens a
      new socket on the next utterance. Check what closes it besides the one-minute idle
      limit the keepalive covers.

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

- [ ] ASR accepts 8 kHz PCM through the SDK's push stream. The adapter upsamples to 16 kHz
      today, which is the rate Microsoft documents. Pushing 8 kHz would halve the bytes sent.
- [ ] Time to first audio from the SDK's synthesizer on a phone call, since it synthesises one
      utterance at a time. The adapter queues a flush behind the one in progress, because the
      SDK synthesizer hands audio to a single callback.
- [ ] Azure needs a full locale (`hi-IN`) and refuses a bare `hi`. The adapters map a bare tag
      to a default locale (`en` to `en-US`, `pt` to `pt-BR`, `ar` to `ar-SA`, the Indian
      languages to `-IN`) and leave out a language they have no locale for.
- [ ] The SDK's `speakAsync` with a text-streaming `SpeechSynthesisRequest` (in preview in
      1.52) starts speaking before the sentence is complete. If it works, it removes the
      per-utterance wait above.
- [ ] A bad key or region fails after `open` succeeds. The SDK reports it as a `canceled`
      event once recognition starts, so the call gets an error event rather than a refused
      session.
- [ ] `endpointingMs` becomes Azure's segmentation silence timeout, clamped to 100 to 5000 ms.
      At the 200 ms default, check that Azure does not split one sentence into many finals.
- [ ] `finish` closes the push stream and waits up to five seconds for the session to stop
      before stopping recognition. Check that the last phrase of a call arrives.
- [ ] Continuous language identification across the hints. The SDK moves to the v2 endpoint
      for it. Check its latency and how often it reports `Unknown`.
- [ ] Barge-in closes the synthesizer, because the SDK has no way to stop one synthesis. The
      next turn opens a new connection. Measure what that adds to the next reply.
- [ ] The SSML carries `xmlns="http://www.w3.org/2001/10/synthesis"`, as Microsoft's
      examples do. Check whether Azure needs it.
- [ ] The voice list keeps voices whose `VoiceType` starts with `Neural` and whose `Status` is
      `GA` or `Preview`. Check that the HD voices pass this filter.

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
