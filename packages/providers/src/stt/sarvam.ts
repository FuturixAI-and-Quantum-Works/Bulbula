import {
  appError,
  ok,
  type AppError,
  type AudioEncoding,
  type Result,
  type TranscriberConfig,
} from "@voxai/core";
import { bytesToBase64, convertAudio, durationMsForBytes } from "../audio";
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
 * Sarvam Saaras realtime transcription, a beta WebSocket API.
 *
 * Checked against https://docs.sarvam.ai/api-reference/speech-to-text/transcribe/realtime/ws
 * on 2026-10-14. Audio goes up as base64 inside JSON `audio_input` messages. Sarvam's
 * own VAD reports `vad.speech_start` and `vad.speech_end`, and each utterance gets one
 * `transcript.final`.
 *
 * **Turn ends come from Sarvam's VAD.** With `endpointing=vad`, Sarvam finalises an
 * utterance after `silence_duration_ms` of silence, which is set from `endpointingMs`.
 * Its `vad.speech_end` is reported as `turn_end`, like Deepgram's `UtteranceEnd`, but
 * only once that utterance's final transcript is out. A turn ended on a partial would
 * make the late final start a second turn with the same words.
 *
 * **Sarvam reports no audio timeline for partials or VAD events.** Events are stamped
 * with the end of the audio written so far, which is the call's own clock.
 */

const PROVIDER_ID = "sarvam";
const WS_URL = "wss://api.sarvam.ai/speech-to-text-realtime/ws";

// ------------------------------------------------------------------ language

const SAARAS_LANGUAGES: ReadonlySet<string> = new Set([
  "en",
  "hi",
  "bn",
  "kn",
  "ml",
  "mr",
  "or",
  "pa",
  "ta",
  "te",
  "gu",
  "as",
  "ur",
  "ne",
  "kok",
  "ks",
  "sd",
  "sa",
  "sat",
  "mni",
  "brx",
  "mai",
  "doi",
]);

/**
 * The transcriber's language as Saaras's `language_code`.
 *
 * Saaras accepts only Indian locales, so any region maps to `-IN`, and a language it
 * does not know becomes `auto`, its own detection. Odia is `or` here, unlike Bulbul.
 */
export function sarvamSttLanguage(tag: string | undefined): string {
  if (tag === undefined) return "auto";
  const primary = primaryLanguage(tag);
  const normalised = primary === "od" ? "or" : primary;
  return SAARAS_LANGUAGES.has(normalised) ? `${normalised}-IN` : "auto";
}

// --------------------------------------------------------------- wire format

/** What Saaras is sent: the call's audio as-is at 8 or 16kHz, anything else resampled. */
export type SaarasAudio = { readonly encoding: AudioEncoding; readonly sampleRate: number };

export function saarasAudio(encoding: AudioEncoding, sampleRate: number): SaarasAudio {
  if (sampleRate === 8000 || sampleRate === 16000) return { encoding, sampleRate };
  // Any other rate is refused with close code 4000.
  return { encoding: "linear16", sampleRate: 16000 };
}

export function buildSocketUrl(params: {
  readonly config: TranscriberConfig;
  readonly audio: SaarasAudio;
}): string {
  const { config, audio } = params;
  const query = new URLSearchParams({
    language_code: sarvamSttLanguage(config.language),
    model: config.model,
    endpointing: "vad",
    encoding: audio.encoding,
    sample_rate: String(audio.sampleRate),
    silence_duration_ms: String(config.endpointingMs),
    prefix_padding_ms: String(config.vadPrefixPaddingMs),
    // Without it the final transcript carries no timing, and usage cannot be costed.
    return_timestamps: "true",
  });
  return `${WS_URL}?${query.toString()}`;
}

/** Sarvam sends its floats as strings. */
const secondsSchema = z.union([z.string(), z.number()]).transform(Number);

const serverMessageSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("session.begin") }),
  z.object({ event: z.literal("vad.speech_start"), utterance_idx: z.number().optional() }),
  z.object({ event: z.literal("vad.speech_end"), utterance_idx: z.number().optional() }),
  z.object({
    event: z.literal("transcript.partial"),
    utterance_idx: z.number(),
    text: z.string(),
  }),
  z.object({
    event: z.literal("transcript.final"),
    utterance_idx: z.number(),
    text: z.string(),
    language: z.string().nullish(),
    start_s: secondsSchema.optional(),
    end_s: secondsSchema.optional(),
  }),
  z.object({
    event: z.literal("error"),
    code: z.union([z.string(), z.number()]).optional(),
    is_fatal: z.boolean().optional(),
    message: z.string().optional(),
  }),
]);

export type SaarasMessage = z.infer<typeof serverMessageSchema>;

export type ParsedMessage =
  | { readonly kind: "message"; readonly message: SaarasMessage }
  | { readonly kind: "ignore" }
  | { readonly kind: "malformed"; readonly cause: unknown };

const modelledEvents: ReadonlySet<string> = new Set([
  "session.begin",
  "vad.speech_start",
  "vad.speech_end",
  "transcript.partial",
  "transcript.final",
  "error",
]);
const discriminantSchema = z.object({ event: z.string() });

/** Parses one server message. `pong`, `config.updated` and `session.end` are ignored. */
export function parseServerMessage(raw: string): ParsedMessage {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    return { kind: "malformed", cause };
  }

  const discriminant = discriminantSchema.safeParse(json);
  if (discriminant.success && !modelledEvents.has(discriminant.data.event)) {
    return { kind: "ignore" };
  }

  const parsed = serverMessageSchema.safeParse(json);
  if (!parsed.success) return { kind: "malformed", cause: parsed.error };
  return { kind: "message", message: parsed.data };
}

/** How the server closed the socket. */
export type CloseStatus = { readonly code: number; readonly reason: string };

/**
 * The error a server close means, or undefined for an ordinary one.
 *
 * The reason string is capped at 123 bytes, so it is quoted but not relied on.
 */
export function closeError(status: CloseStatus): AppError | undefined {
  const detail = status.reason === "" ? "" : ` (${status.reason})`;
  switch (status.code) {
    case 4000:
      return appError(
        "provider_error",
        /beta/i.test(status.reason)
          ? "This Sarvam account does not have access to realtime transcription, which is in beta. Ask Sarvam to enable it, or pick another transcriber."
          : `Sarvam refused the realtime transcription session${detail}. The account may lack access to the beta, or the model or language was not accepted.`,
        { details: { provider: PROVIDER_ID, closeCode: 4000 }, retryable: false },
      );
    case 1003:
      return appError(
        "credential_missing",
        `Sarvam refused the key or the account is out of quota${detail}. Check it in Connections.`,
        { details: { provider: PROVIDER_ID, closeCode: 1003 }, retryable: false },
      );
    case 1008:
    case 1011:
      return appError("provider_error", `Sarvam ended the transcription session${detail}.`, {
        details: { provider: PROVIDER_ID, closeCode: status.code },
        retryable: true,
      });
    default:
      return undefined;
  }
}

// ------------------------------------------------------------------ session

/**
 * Turns server messages into transcript events.
 *
 * Separate from the socket so recorded messages can drive it in a test. `nowMs` is the
 * end of the audio written so far; `closeStatus` is read once the frames end.
 */
export async function* sarvamTranscriptEvents(params: {
  readonly frames: AsyncIterable<string | ArrayBuffer>;
  readonly nowMs: () => number;
  readonly closeStatus: () => CloseStatus | undefined;
}): AsyncIterable<TranscriptEvent> {
  /** Utterances whose final transcript has been reported. */
  const finalised = new Set<number>();
  /** Utterances whose speech ended before their final transcript arrived. */
  const endedEarly = new Set<number>();
  let lastUtterance = 0;

  for await (const raw of params.frames) {
    if (raw instanceof ArrayBuffer) continue;
    const parsed = parseServerMessage(raw);

    if (parsed.kind === "ignore") continue;
    if (parsed.kind === "malformed") {
      yield {
        type: "error",
        error: appError(
          "provider_error",
          "Sarvam sent a message Bulbula does not recognise. This usually means the provider changed its API.",
          { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.cause },
        ),
      };
      continue;
    }

    const message = parsed.message;
    switch (message.event) {
      case "session.begin":
        break;

      case "vad.speech_start":
        lastUtterance = message.utterance_idx ?? lastUtterance;
        yield { type: "speech_started", timestampMs: params.nowMs() };
        break;

      case "transcript.partial":
        lastUtterance = message.utterance_idx;
        if (message.text !== "") {
          yield partialEvent({
            text: message.text,
            timestampMs: params.nowMs(),
            confidence: undefined,
          });
        }
        break;

      case "transcript.final": {
        const index = message.utterance_idx;
        finalised.add(index);
        if (message.text !== "") {
          const startS = message.start_s;
          const endS = message.end_s;
          yield finalEvent({
            text: message.text,
            timestampMs: params.nowMs(),
            audioDurationMs:
              startS === undefined || endS === undefined
                ? 0
                : Math.max(0, Math.round((endS - startS) * 1000)),
            // Saaras scores no transcript; it reports a language only under `auto`.
            confidence: undefined,
            language: message.language ?? undefined,
          });
        }
        if (endedEarly.delete(index)) yield turnEndEvent(params.nowMs(), undefined);
        break;
      }

      case "vad.speech_end": {
        const index = message.utterance_idx ?? lastUtterance;
        if (finalised.has(index)) {
          yield turnEndEvent(params.nowMs(), undefined);
        } else {
          endedEarly.add(index);
        }
        break;
      }

      case "error":
        yield {
          type: "error",
          error: appError(
            "provider_error",
            `Sarvam transcription failed: ${message.message ?? String(message.code ?? "no detail given")}`,
            { details: { provider: PROVIDER_ID }, retryable: true },
          ),
        };
        break;
    }
  }

  const status = params.closeStatus();
  const error = status === undefined ? undefined : closeError(status);
  if (error !== undefined) yield { type: "error", error };
}

export const sarvamTranscriberAdapter: TranscriberAdapter = {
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

    const audio = saarasAudio(params.encoding, params.sampleRate);

    // The key as a subprotocol, which Sarvam documents for clients that cannot set the
    // `Api-Subscription-Key` header. It keeps the key out of the URL.
    const socket = new WebSocket(buildSocketUrl({ config: params.config, audio }), [
      `api-subscription-key.${apiKey.value}`,
    ]);
    socket.binaryType = "arraybuffer";

    let closeStatus: CloseStatus | undefined;
    socket.addEventListener("close", (event) => {
      closeStatus = { code: event.code, reason: event.reason };
    });

    const opened = await socketOpen(socket, PROVIDER_ID);
    if (!opened.ok) return opened;

    const frames = socketMessages(socket, params.signal);
    let audioEndMs = 0;

    const send = (message: Readonly<Record<string, string>>): void => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    };

    return ok({
      async write(chunk: AudioChunk): Promise<void> {
        audioEndMs =
          chunk.timestampMs +
          durationMsForBytes(chunk.data.length, chunk.encoding, chunk.sampleRate);
        const data = convertAudio({
          data: chunk.data,
          from: { encoding: chunk.encoding, sampleRate: chunk.sampleRate },
          to: audio,
        });
        send({ event: "audio_input", audio: bytesToBase64(data) });
      },

      async finish(): Promise<void> {
        // Sarvam finalises any utterance still open, then closes.
        send({ event: "end" });
      },

      events: sarvamTranscriptEvents({
        frames,
        nowMs: () => Math.round(audioEndMs),
        closeStatus: () => closeStatus,
      }),

      async close(): Promise<void> {
        if (socket.readyState === WebSocket.OPEN) socket.close();
      },
    });
  },
};
