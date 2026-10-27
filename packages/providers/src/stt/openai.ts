import {
  appError,
  err,
  ok,
  type AudioEncoding,
  type Result,
  type TranscriberConfig,
} from "@voxai/core";
import { bytesToBase64, convertAudio } from "../audio";
import { requireCredential, socketMessages, socketOpen } from "../http";
import type {
  AudioChunk,
  Credentials,
  TranscriberAdapter,
  TranscriberSession,
  TranscriptEvent,
} from "../types";
import { finalEvent, partialEvent, primaryLanguage, turnEndEvent } from "./events";
import { z } from "zod";

/**
 * OpenAI realtime transcription, over a Realtime API session of type `transcription`.
 *
 * Checked against https://developers.openai.com/api/docs/guides/realtime-transcription
 * and the Realtime client-events reference on 2026-10-13.
 *
 * **Turns come from OpenAI's server VAD.** It reports speech start and stop with
 * stream offsets, commits the buffer itself, and then streams `delta` text for the
 * committed item followed by a `completed` transcript. That maps onto
 * `speech_started` / `partial` / `final` / `turn_end` directly. The boundary is
 * silence-timed, so `turn_end` carries no confidence.
 *
 * **Some models refuse server VAD.** `gpt-realtime-whisper` and `gpt-live-transcribe`
 * require `turn_detection: null` and expect the client to commit each turn, which
 * needs a client-side VAD Bulbula does not have. Rather than open a session that never
 * produces a transcript, `open` refuses those models with a message naming the ones
 * that work.
 *
 * **Telephony audio needs no resampling.** The session accepts G.711 μ-law
 * (`audio/pcmu`), which is Twilio's format exactly. Plivo and Telnyx stream 8kHz
 * linear16, which is re-encoded to μ-law at the same rate. Anything else (the 16kHz
 * browser leg) is resampled to 24kHz PCM, the only PCM rate the session takes.
 *
 * Any server that copies this protocol, such as a self-hosted realtime transcriber,
 * speaks the same frames, which is why the parsing is kept separate from the socket.
 */

const PROVIDER_ID = "openai";
const WS_URL = "wss://api.openai.com/v1/realtime?intent=transcription";

/** The only PCM rate a transcription session accepts. */
const PCM_RATE = 24_000;

/** Models that reject server VAD and so cannot run without a client-side VAD. */
const CLIENT_COMMIT_MODELS: ReadonlySet<string> = new Set([
  "gpt-realtime-whisper",
  "gpt-live-transcribe",
]);

export function requiresClientCommit(model: string): boolean {
  return CLIENT_COMMIT_MODELS.has(model);
}

// ------------------------------------------------------------ audio format

type SessionFormat =
  { readonly type: "audio/pcmu" } | { readonly type: "audio/pcm"; readonly rate: typeof PCM_RATE };

/** The format to declare and the bytes `write` converts into. */
export type OpenAiAudio = {
  readonly format: SessionFormat;
  readonly encoding: AudioEncoding;
  readonly sampleRate: number;
};

/**
 * Picks the session's input format.
 *
 * G.711 is defined at 8kHz, so any 8kHz leg goes in as μ-law: Twilio's bytes
 * untouched, and linear16 re-encoded sample for sample, which loses nothing a phone
 * line carried. Everything else becomes 24kHz PCM.
 */
export function openAiAudio(sampleRate: number): OpenAiAudio {
  if (sampleRate === 8000) {
    return { format: { type: "audio/pcmu" }, encoding: "mulaw", sampleRate: 8000 };
  }
  return {
    format: { type: "audio/pcm", rate: PCM_RATE },
    encoding: "linear16",
    sampleRate: PCM_RATE,
  };
}

// ------------------------------------------------------------- session setup

type TranscriptionSettings = {
  readonly model: string;
  readonly language?: string;
  readonly prompt?: string;
};

type TranscriptionSettingsDraft = {
  -readonly [Key in keyof TranscriptionSettings]: TranscriptionSettings[Key];
};

export type SessionUpdate = {
  readonly type: "session.update";
  readonly session: {
    readonly type: "transcription";
    readonly audio: {
      readonly input: {
        readonly format: SessionFormat;
        readonly transcription: TranscriptionSettings;
        readonly turn_detection: {
          readonly type: "server_vad";
          readonly threshold: number;
          readonly prefix_padding_ms: number;
          readonly silence_duration_ms: number;
        };
        readonly noise_reduction: { readonly type: "near_field" | "far_field" } | null;
      };
    };
  };
};

export function buildSessionUpdate(config: TranscriberConfig, audio: OpenAiAudio): SessionUpdate {
  const transcription: TranscriptionSettingsDraft = { model: config.model };

  // A single language only. With hints present the agent is multilingual, and the
  // model detects the language itself.
  if (config.language !== undefined && config.languageHints.length === 0) {
    transcription.language = primaryLanguage(config.language);
  }
  // The `prompt` field is the vocabulary lever every transcription model reads.
  if (config.keywords.length > 0) {
    transcription.prompt = `Terms that may appear: ${config.keywords.join(", ")}.`;
  }

  return {
    type: "session.update",
    session: {
      type: "transcription",
      audio: {
        input: {
          format: audio.format,
          transcription,
          turn_detection: {
            type: "server_vad",
            threshold: config.vadThreshold,
            prefix_padding_ms: config.vadPrefixPaddingMs,
            silence_duration_ms: config.endpointingMs,
          },
          // `far_field` rather than `near_field`: a handset on speaker, or a caller
          // in a car, is further from the microphone than a headset.
          noise_reduction: config.noiseReduction ? { type: "far_field" } : null,
        },
      },
    },
  };
}

// -------------------------------------------------------------- wire schemas

const serverEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("input_audio_buffer.speech_started"),
    item_id: z.string(),
    audio_start_ms: z.number(),
  }),
  z.object({
    type: z.literal("input_audio_buffer.speech_stopped"),
    item_id: z.string(),
    audio_end_ms: z.number(),
  }),
  z.object({
    type: z.literal("conversation.item.input_audio_transcription.delta"),
    item_id: z.string(),
    delta: z.string(),
  }),
  z.object({
    type: z.literal("conversation.item.input_audio_transcription.completed"),
    item_id: z.string(),
    transcript: z.string(),
    /** Only on models that detect language. */
    languages: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal("conversation.item.input_audio_transcription.failed"),
    item_id: z.string(),
    error: z.object({ message: z.string().optional(), code: z.string().nullish() }).optional(),
  }),
  z.object({
    type: z.literal("error"),
    error: z.object({
      type: z.string().optional(),
      code: z.string().nullish(),
      message: z.string().optional(),
    }),
  }),
]);

export type OpenAiServerEvent = z.infer<typeof serverEventSchema>;

export type ParsedEvent =
  | { readonly kind: "event"; readonly event: OpenAiServerEvent }
  | { readonly kind: "ignore" }
  | { readonly kind: "malformed"; readonly cause: unknown };

const modelledTypes: ReadonlySet<string> = new Set([
  "input_audio_buffer.speech_started",
  "input_audio_buffer.speech_stopped",
  "conversation.item.input_audio_transcription.delta",
  "conversation.item.input_audio_transcription.completed",
  "conversation.item.input_audio_transcription.failed",
  "error",
]);

const discriminantSchema = z.object({ type: z.string() });

/**
 * Parses one server event.
 *
 * The Realtime API sends a lot this adapter has no use for (`session.created`,
 * `input_audio_buffer.committed`, rate-limit updates), so an unmodelled type is
 * ignored and only a modelled one in the wrong shape is reported.
 */
export function parseServerEvent(raw: string): ParsedEvent {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    return { kind: "malformed", cause };
  }

  const discriminant = discriminantSchema.safeParse(json);
  if (!discriminant.success) return { kind: "malformed", cause: discriminant.error };
  if (!modelledTypes.has(discriminant.data.type)) return { kind: "ignore" };

  const parsed = serverEventSchema.safeParse(json);
  if (!parsed.success) return { kind: "malformed", cause: parsed.error };
  return { kind: "event", event: parsed.data };
}

// ------------------------------------------------------------------ session

/** What the session knows about one speech item, keyed by `item_id`. */
type ItemState = { startMs: number; endMs: number | undefined; text: string };

/**
 * Whether a Realtime error means the key was refused.
 *
 * The API reports an invalid key as an `error` event with this code before closing,
 * and that has to reach the user as "reconnect the provider", not as a call failure.
 */
function isCredentialError(code: string | null | undefined): boolean {
  return code === "invalid_api_key";
}

/**
 * Turns server events into transcript events.
 *
 * Keyed by `item_id` throughout, because OpenAI documents that completions from
 * different turns can arrive out of order.
 */
export async function* openAiEvents(
  frames: AsyncIterable<string | ArrayBuffer>,
): AsyncIterable<TranscriptEvent> {
  const items = new Map<string, ItemState>();
  const itemFor = (id: string): ItemState => {
    const existing = items.get(id);
    if (existing !== undefined) return existing;
    const created: ItemState = { startMs: 0, endMs: undefined, text: "" };
    items.set(id, created);
    return created;
  };

  for await (const raw of frames) {
    if (raw instanceof ArrayBuffer) continue;
    const parsed = parseServerEvent(raw);

    if (parsed.kind === "ignore") continue;
    if (parsed.kind === "malformed") {
      yield {
        type: "error",
        error: appError(
          "provider_error",
          "OpenAI sent a realtime event Bulbula does not recognise. This usually means the provider changed its API.",
          { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.cause },
        ),
      };
      continue;
    }

    const event = parsed.event;

    switch (event.type) {
      case "input_audio_buffer.speech_started":
        itemFor(event.item_id).startMs = event.audio_start_ms;
        yield { type: "speech_started", timestampMs: event.audio_start_ms };
        break;

      case "input_audio_buffer.speech_stopped":
        itemFor(event.item_id).endMs = event.audio_end_ms;
        break;

      case "conversation.item.input_audio_transcription.delta": {
        if (event.delta === "") break;
        const item = itemFor(event.item_id);
        item.text += event.delta;
        yield partialEvent({
          text: item.text,
          timestampMs: item.endMs ?? item.startMs,
          confidence: undefined,
        });
        break;
      }

      case "conversation.item.input_audio_transcription.completed": {
        const item = itemFor(event.item_id);
        items.delete(event.item_id);
        const text = event.transcript.trim();
        const endMs = item.endMs ?? item.startMs;
        if (text === "") break;
        yield finalEvent({
          text,
          timestampMs: endMs,
          audioDurationMs: Math.max(0, endMs - item.startMs),
          confidence: undefined,
          language: event.languages?.[0],
        });
        yield turnEndEvent(endMs, undefined);
        break;
      }

      case "conversation.item.input_audio_transcription.failed":
        items.delete(event.item_id);
        yield {
          type: "error",
          error: appError(
            "provider_error",
            `OpenAI could not transcribe a turn: ${event.error?.message ?? "no detail given"}`,
            { details: { provider: PROVIDER_ID }, retryable: true },
          ),
        };
        break;

      case "error": {
        const credential = isCredentialError(event.error.code);
        yield {
          type: "error",
          error: appError(
            credential ? "credential_missing" : "provider_error",
            `OpenAI realtime failed: ${event.error.message ?? event.error.code ?? "no detail given"}`,
            { details: { provider: PROVIDER_ID }, retryable: !credential },
          ),
        };
        break;
      }
    }
  }
}

/**
 * The subprotocols that carry the key.
 *
 * A `WebSocket` cannot set an `Authorization` header, and this pair is OpenAI's
 * documented alternative: `realtime` names the protocol, and the second entry carries
 * the key. It travels in the handshake's `Sec-WebSocket-Protocol` header rather than
 * the URL, the same posture as the Deepgram adapter.
 */
export function socketProtocols(apiKey: string): readonly string[] {
  return ["realtime", `openai-insecure-api-key.${apiKey}`];
}

export const openAiTranscriberAdapter: TranscriberAdapter = {
  providerId: PROVIDER_ID,

  async open(params: {
    readonly config: TranscriberConfig;
    readonly credentials: Credentials;
    readonly encoding: AudioEncoding;
    readonly sampleRate: number;
    readonly signal: AbortSignal;
  }): Promise<Result<TranscriberSession>> {
    const apiKey = requireCredential(params.credentials, PROVIDER_ID, "apiKey");
    if (!apiKey.ok) return apiKey;

    if (requiresClientCommit(params.config.model)) {
      return err(
        appError(
          "invalid_input",
          `OpenAI's ${params.config.model} needs client-side turn detection, which Bulbula does not do yet. Choose gpt-4o-transcribe or gpt-4o-mini-transcribe.`,
          { details: { provider: PROVIDER_ID }, retryable: false },
        ),
      );
    }

    const audio = openAiAudio(params.sampleRate);
    const socket = new WebSocket(WS_URL, [...socketProtocols(apiKey.value)]);
    socket.binaryType = "arraybuffer";

    const opened = await socketOpen(socket, PROVIDER_ID);
    if (!opened.ok) return opened;

    const frames = socketMessages(socket, params.signal);
    // Before any audio: the session's input format is only known once this lands.
    socket.send(JSON.stringify(buildSessionUpdate(params.config, audio)));

    return ok({
      async write(chunk: AudioChunk): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;
        const data = convertAudio({
          data: chunk.data,
          from: { encoding: chunk.encoding, sampleRate: chunk.sampleRate },
          to: { encoding: audio.encoding, sampleRate: audio.sampleRate },
        });
        socket.send(
          JSON.stringify({ type: "input_audio_buffer.append", audio: bytesToBase64(data) }),
        );
      },

      async finish(): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;
        // Commits whatever server VAD has not, so a caller cut off mid-sentence is
        // still transcribed. OpenAI answers an empty buffer with an error event,
        // which the engine sees after it has stopped listening, so it is harmless.
        socket.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
      },

      events: openAiEvents(frames),

      async close(): Promise<void> {
        if (socket.readyState === WebSocket.OPEN) socket.close();
      },
    });
  },
};
