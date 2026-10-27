import {
  appError,
  err,
  ok,
  type AudioEncoding,
  type Result,
  type SynthesizerConfig,
} from "@voxai/core";
import { base64ToBytes, elevenLabsOutputFormat } from "../audio";
import {
  providerFetchJson,
  requireCredential,
  socketMessages,
  socketOpen,
  type ProviderRequest,
} from "../http";
import { endpointProbe, type CredentialProbe, type RestEndpoint } from "../probe";
import type {
  Credentials,
  SynthesisEvent,
  SynthesizerAdapter,
  SynthesizerSession,
  Voice,
} from "../types";
import { z } from "zod";

/**
 * ElevenLabs streaming synthesis over WebSocket.
 *
 * ## Why the socket is torn down on `cancel` rather than kept
 *
 * ElevenLabs has a multi-context endpoint (`/multi-stream-input`) whose
 * `close_context` message abandons one utterance while keeping the connection.
 * That looks like the obvious fit for barge-in, and this adapter deliberately uses
 * the single-context endpoint instead, reconnecting after a cancel.
 *
 * The reason is that the handshake cost lands in a window where nobody is waiting
 * for it. Barge-in means the caller has started talking, and they will talk for a
 * second or more before the agent needs to say anything; the reconnect completes
 * inside that window. Paying ~250ms there is free, whereas the multi-context
 * endpoint's message shapes are the least stable part of the API — the field is
 * `contextId` on the wire but `context_id` in parts of their own SDK — and a
 * misnamed field would silently synthesise into a context nobody reads.
 *
 * If connection churn ever shows up in practice, the fix is to move to
 * `/multi-stream-input` and verify the casing against a live socket first.
 */

const PROVIDER_ID = "elevenlabs";
const WS_BASE = "wss://api.elevenlabs.io/v1/text-to-speech";
const REST_BASE = "https://api.elevenlabs.io";

/**
 * ElevenLabs' REST base URL and the header that authenticates against it.
 *
 * The one implementation of ElevenLabs' REST auth, shared by `listVoices`, Scribe's
 * token request and the credential probe. The synthesis socket puts the key in its
 * query instead, which a probe must never do.
 */
export function elevenLabsRestEndpoint(credentials: Credentials): Result<RestEndpoint> {
  const apiKey = requireCredential(credentials, PROVIDER_ID, "apiKey");
  if (!apiKey.ok) return apiKey;
  return ok({ baseUrl: REST_BASE, headers: { "xi-api-key": apiKey.value } });
}

/** ElevenLabs, for both Scribe and synthesis: the account lookup, which is free. */
export const elevenLabsCredentialProbe: CredentialProbe = endpointProbe({
  providerId: PROVIDER_ID,
  endpoint: elevenLabsRestEndpoint,
  path: "/v1/user",
});

// -------------------------------------------------------------- wire schemas

/**
 * A server frame.
 *
 * `audio` is absent on the final frame rather than empty, and `isFinal` is absent
 * on every audio frame, so neither field can be relied on alone to classify one.
 */
const frameSchema = z.object({
  audio: z.string().nullish(),
  isFinal: z.boolean().nullish(),
  /** Present only when the socket rejects something, e.g. an unknown voice. */
  error: z.string().nullish(),
  message: z.string().nullish(),
});

export type ElevenLabsFrame = z.infer<typeof frameSchema>;

/** What a server frame meant. */
export type ParsedFrame =
  | { readonly kind: "audio"; readonly data: Uint8Array }
  | { readonly kind: "final" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ignore" }
  | { readonly kind: "malformed"; readonly cause: unknown };

/**
 * Classifies one frame from the socket.
 *
 * Pure over the raw text, so the audio path is testable without a network. The
 * ordering matters: an error frame can also carry `isFinal`, and treating it as a
 * normal end-of-utterance would report success on a call that produced silence.
 */
export function parseFrame(raw: string): ParsedFrame {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    return { kind: "malformed", cause };
  }

  const parsed = frameSchema.safeParse(json);
  if (!parsed.success) return { kind: "malformed", cause: parsed.error };

  const frame = parsed.data;

  if (frame.error !== null && frame.error !== undefined) {
    return { kind: "error", message: frame.message ?? frame.error };
  }

  // Audio is checked before `isFinal` because the last audio-bearing frame can
  // carry both, and dropping its audio clips the final word of every utterance.
  if (frame.audio !== null && frame.audio !== undefined && frame.audio !== "") {
    return { kind: "audio", data: base64ToBytes(frame.audio) };
  }

  if (frame.isFinal === true) return { kind: "final" };

  // An alignment-only frame, or the empty ack for a keepalive.
  return { kind: "ignore" };
}

// ------------------------------------------------------- outbound wire types

/**
 * The voice settings ElevenLabs accepts.
 *
 * Every field optional and omitted when our config does not set it, rather than
 * defaulted here: ElevenLabs' own per-voice defaults are tuned for that voice, and
 * substituting a global default makes every voice sound slightly wrong.
 */
type VoiceSettings = {
  stability?: number;
  similarity_boost?: number;
  style?: number;
  speed?: number;
};

type InitializeMessage = {
  /** Must be a single space. ElevenLabs pins this literal. */
  readonly text: " ";
  readonly voice_settings?: VoiceSettings;
  readonly generation_config?: { readonly chunk_length_schedule: readonly number[] };
  readonly xi_api_key?: string;
};

/** The message under construction, so optional fields can be left genuinely absent. */
type InitializeDraft = { -readonly [Key in keyof InitializeMessage]: InitializeMessage[Key] };

/**
 * Anything this adapter sends after initialisation.
 *
 * One union rather than a loose record so a typo in `flush` cannot compile:
 * ElevenLabs ignores fields it does not recognise, which would turn a misspelled
 * flush into an utterance that is never spoken and never errors.
 */
type ClientMessage = { readonly text: string } | { readonly text: ""; readonly flush: true };

/** A `ProviderRequest` under construction, so `signal` can be left absent. */
type ProviderRequestDraft = { -readonly [Key in keyof ProviderRequest]: ProviderRequest[Key] };

/**
 * `bufferSize` translated into ElevenLabs' character schedule.
 *
 * `chunk_length_schedule` is a list of character counts: the first entry is how
 * many characters must accumulate before any audio is generated, and each later
 * entry raises the bar for the chunk after it. So the first entry is the one that
 * sets time-to-first-audio, and the rest trade latency for prosody once speech is
 * already flowing.
 *
 * Each entry must be 50–500, and a value outside that range is rejected rather
 * than clamped by the provider, which would fail every call on a config the UI
 * happily allows (`bufferSize` permits 20–1000).
 */
export function chunkLengthSchedule(bufferSize: number): readonly number[] {
  const first = clampScheduleEntry(bufferSize);
  // Widening steps after the first: later chunks can afford to be longer because
  // the caller is already hearing audio, and longer chunks intone better.
  return [
    first,
    clampScheduleEntry(first * 1.4),
    clampScheduleEntry(first * 2),
    clampScheduleEntry(first * 2.4),
  ];
}

/** Holds a schedule entry inside the 50–500 window ElevenLabs enforces. */
function clampScheduleEntry(value: number): number {
  return Math.min(500, Math.max(50, Math.round(value)));
}

/** Builds the initialisation frame. */
export function buildInitializeMessage(params: {
  readonly config: SynthesizerConfig;
  readonly apiKey?: string;
}): InitializeMessage {
  const { config } = params;
  const settings: VoiceSettings = {};

  if (config.stability !== undefined) settings.stability = config.stability;
  if (config.similarityBoost !== undefined) settings.similarity_boost = config.similarityBoost;
  if (config.styleExaggeration !== undefined) settings.style = config.styleExaggeration;
  // ElevenLabs accepts 0.7–1.2 here and rejects anything outside it, while our
  // config allows 0.5–2. Clamped rather than passed through, because a speed the
  // user chose in the UI must not fail the call.
  if (config.speed !== 1) settings.speed = Math.min(1.2, Math.max(0.7, config.speed));

  const message: InitializeDraft = { text: " " };

  if (Object.keys(settings).length > 0) message.voice_settings = settings;

  // With `stream` off the engine wants one whole utterance, so the schedule is
  // pushed to its ceiling to buy the best prosody instead of early audio.
  message.generation_config = {
    chunk_length_schedule: config.stream ? chunkLengthSchedule(config.bufferSize) : [500],
  };

  if (params.apiKey !== undefined) message.xi_api_key = params.apiKey;

  return message;
}

/**
 * The socket URL.
 *
 * The key goes in the `authorization` query parameter because a `WebSocket` cannot
 * set headers, and ElevenLabs accepts it there. It is also sent in the first frame,
 * so a future runtime that does support handshake headers can drop the query form
 * without a protocol change.
 */
export function buildSocketUrl(params: {
  readonly config: SynthesizerConfig;
  readonly encoding: AudioEncoding;
  readonly sampleRate: number;
  readonly apiKey: string;
}): string {
  const query = new URLSearchParams({
    model_id: params.config.model,
    output_format: elevenLabsOutputFormat(params.encoding, params.sampleRate),
    // `auto_mode` lets ElevenLabs decide chunk boundaries from punctuation, which
    // conflicts with an explicit schedule. Off, so `bufferSize` is honoured.
    auto_mode: "false",
    authorization: params.apiKey,
  });
  return `${WS_BASE}/${encodeURIComponent(params.config.voiceId)}/stream-input?${query.toString()}`;
}

// ------------------------------------------------------------------- voices

const voiceSchema = z.object({
  voice_id: z.string(),
  name: z.string(),
  preview_url: z.string().nullish(),
  labels: z.record(z.string(), z.string()).nullish(),
  verified_languages: z
    .array(z.object({ language: z.string(), locale: z.string().nullish() }))
    .nullish(),
});

const voicesResponseSchema = z.object({ voices: z.array(voiceSchema) });

/** Maps ElevenLabs' gender label onto ours, ignoring anything unrecognised. */
function mapGender(label: string | undefined): Voice["gender"] | undefined {
  if (label === "male" || label === "female") return label;
  if (label === "neutral" || label === "non-binary") return "neutral";
  return undefined;
}

type VoiceDraft = { -readonly [Key in keyof Voice]: Voice[Key] };

export function mapVoices(response: z.infer<typeof voicesResponseSchema>): readonly Voice[] {
  return response.voices.map((entry) => {
    const voice: VoiceDraft = { id: entry.voice_id, name: entry.name };

    if (entry.preview_url !== null && entry.preview_url !== undefined) {
      voice.previewUrl = entry.preview_url;
    }
    const gender = mapGender(entry.labels?.["gender"]);
    if (gender !== undefined) voice.gender = gender;

    // Prefer the locale (`en-US`) over the bare language (`en`), since a voice
    // trained on one region sounds wrong reading another's.
    const languages = entry.verified_languages
      ?.map((language) => language.locale ?? language.language)
      .filter((tag) => tag !== "");
    if (languages !== undefined && languages.length > 0) voice.languages = languages;

    return voice;
  });
}

// ------------------------------------------------------------------ session

/**
 * Tracks characters sent, for the `done` event.
 *
 * ElevenLabs bills per character and reports nothing back on the socket, so the
 * count has to come from what we sent. Counted at `speak` time rather than at
 * flush, because a cancelled utterance is still billed for the text that reached
 * the provider.
 */
type SessionState = {
  characterCount: number;
  cancelled: boolean;
};

export const elevenLabsSynthesizerAdapter: SynthesizerAdapter = {
  providerId: PROVIDER_ID,

  async open(params: {
    readonly config: SynthesizerConfig;
    readonly credentials: Credentials;
    readonly encoding: AudioEncoding;
    readonly sampleRate: number;
    readonly signal: AbortSignal;
  }): Promise<Result<SynthesizerSession>> {
    const apiKey = requireCredential(params.credentials, PROVIDER_ID, "apiKey");
    if (!apiKey.ok) return apiKey;

    if (params.config.voiceId === "") {
      return err(
        appError(
          "invalid_input",
          "This agent has no ElevenLabs voice selected. Pick one in the agent's Voice settings.",
          { details: { provider: PROVIDER_ID }, retryable: false },
        ),
      );
    }

    const url = buildSocketUrl({
      config: params.config,
      encoding: params.encoding,
      sampleRate: params.sampleRate,
      apiKey: apiKey.value,
    });

    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";

    const opened = await socketOpen(socket, PROVIDER_ID);
    if (!opened.ok) return opened;

    // Sent immediately: ElevenLabs holds the connection but generates nothing until
    // it has the voice settings, so deferring this to the first `speak` adds its
    // round trip to the first word of the call.
    socket.send(
      JSON.stringify(buildInitializeMessage({ config: params.config, apiKey: apiKey.value })),
    );

    const state: SessionState = { characterCount: 0, cancelled: false };
    const frames = socketMessages(socket, params.signal);

    const send = (payload: ClientMessage): void => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(payload));
      }
      // A closed socket is silently skipped rather than throwing: the call ending
      // and a cancel both close it, and both races are ordinary.
    };

    async function* events(): AsyncIterable<SynthesisEvent> {
      for await (const frame of frames) {
        // Every ElevenLabs frame is JSON text; a binary frame means the socket was
        // misconfigured, and guessing at it would hide that.
        if (frame instanceof ArrayBuffer) continue;

        const parsed = parseFrame(frame);

        switch (parsed.kind) {
          case "audio": {
            // Dropped after a cancel: audio already in flight from the abandoned
            // utterance would otherwise be forwarded to the caller, which is
            // exactly the "agent keeps talking after being interrupted" symptom.
            if (state.cancelled) break;
            yield {
              type: "audio",
              chunk: {
                data: parsed.data,
                encoding: params.encoding,
                sampleRate: params.sampleRate,
                // Zero because ElevenLabs reports no timeline. The engine stamps
                // outbound audio against the call's own clock, which is the only
                // one that matches what the caller heard.
                timestampMs: 0,
              },
            };
            break;
          }

          case "final": {
            yield { type: "done", characterCount: state.characterCount };
            state.characterCount = 0;
            // A cancel is over once the provider confirms the utterance ended, so
            // the next turn is not silently discarded.
            state.cancelled = false;
            break;
          }

          case "error": {
            yield {
              type: "error",
              error: appError(
                "provider_error",
                `ElevenLabs refused the request: ${parsed.message}`,
                { details: { provider: PROVIDER_ID }, retryable: false },
              ),
            };
            break;
          }

          case "malformed": {
            yield {
              type: "error",
              error: appError(
                "provider_error",
                "ElevenLabs sent a frame Bulbula does not recognise. This usually means the provider changed its API.",
                { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.cause },
              ),
            };
            break;
          }

          case "ignore":
            break;
        }
      }
    }

    return ok({
      async speak(text: string): Promise<void> {
        if (text === "") return;
        state.characterCount += text.length;
        state.cancelled = false;
        // The trailing space is load-bearing: ElevenLabs concatenates the strings
        // it receives verbatim, so fragments arriving mid-word ("Hel" + "lo") are
        // read as one token only if the boundaries are marked.
        send({ text: text.endsWith(" ") ? text : `${text} ` });
      },

      async flush(): Promise<void> {
        // `flush` rather than `try_trigger_generation`: the latter only fires if
        // the buffer already passed the schedule's floor, so the tail of a short
        // final sentence is never spoken.
        send({ text: "", flush: true });
      },

      async cancel(): Promise<void> {
        // The socket is closed rather than drained. There is no message on this
        // endpoint that abandons buffered text, so closing is the only way to stop
        // the provider generating audio nobody will hear — and audio already
        // generated must not be forwarded, which the flag handles.
        state.cancelled = true;
        state.characterCount = 0;
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close();
        }
      },

      events: events(),

      async close(): Promise<void> {
        // The empty-string frame asks ElevenLabs to flush and end cleanly. Sent
        // before the close so the last word of the call is not lost.
        send({ text: "" });
        if (socket.readyState === WebSocket.OPEN) socket.close();
      },
    });
  },

  async listVoices(params: {
    readonly credentials: Credentials;
    readonly signal?: AbortSignal;
  }): Promise<Result<readonly Voice[]>> {
    const endpoint = elevenLabsRestEndpoint(params.credentials);
    if (!endpoint.ok) return endpoint;

    const request: ProviderRequestDraft = {
      // v1 rather than the paginated v2: the voice picker wants every voice in one
      // list, and a workspace's library is small enough that paging is pure
      // complexity. Worth revisiting if a shared library ever exceeds one page.
      url: `${endpoint.value.baseUrl}/v1/voices`,
      headers: endpoint.value.headers,
      providerId: PROVIDER_ID,
    };
    // Assigned rather than spread, so an absent signal stays an absent property
    // under `exactOptionalPropertyTypes`.
    if (params.signal !== undefined) request.signal = params.signal;

    const response = await providerFetchJson<unknown>(request);
    if (!response.ok) return response;

    const parsed = voicesResponseSchema.safeParse(response.value);
    if (!parsed.success) {
      return err(
        appError(
          "provider_error",
          "ElevenLabs returned a voice list Bulbula does not recognise. This usually means the provider changed its API.",
          { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.error },
        ),
      );
    }

    return ok(mapVoices(parsed.data));
  },
};
