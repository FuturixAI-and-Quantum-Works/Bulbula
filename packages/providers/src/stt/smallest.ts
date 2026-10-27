import { appError, ok, type AudioEncoding, type Result, type TranscriberConfig } from "@voxai/core";
import { openSocketWithHeaders, requireCredential, socketMessages, socketOpen } from "../http";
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
 * Smallest Pulse streaming transcription.
 *
 * Checked against
 * https://docs.smallest.ai/waves/api-reference/api-reference/speech-to-text/speech-to-text.md
 * on 2026-10-14. The key goes in an `Authorization: Bearer` handshake header, the
 * session is configured in the query string, and audio goes as binary frames in the
 * leg's own encoding. The server does not resample, so the leg's rate is declared
 * exactly.
 *
 * `pulse-2` runs its own end-of-turn model and marks the final it closed with
 * `eot_finalized`, which is reported as `turn_end`. `pulse` leaves the turn to the
 * engine's silence timer.
 */

const PROVIDER_ID = "smallest";
const WS_URL = "wss://api.smallest.ai/waves/v1/stt/live";

// -------------------------------------------------------------- wire schemas

const wordSchema = z.object({
  word: z.string(),
  /** Seconds from the first audio frame. */
  start: z.number().optional(),
  end: z.number().optional(),
  confidence: z.number().optional(),
});

const transcriptionSchema = z.object({
  type: z.literal("transcription"),
  // The reference documents both fields as carrying the same text.
  transcript: z.string().optional(),
  transcription: z.string().optional(),
  is_final: z.boolean().optional(),
  is_last: z.boolean().optional(),
  language: z.string().nullish(),
  words: z.array(wordSchema).nullish(),
  eot_finalized: z.boolean().optional(),
});

const serverMessageSchema = z.discriminatedUnion("type", [
  transcriptionSchema,
  z.object({ type: z.literal("speech_started"), timestamp: z.number().optional() }),
  z.object({
    type: z.literal("error"),
    message: z.string().optional(),
    error_code: z.string().optional(),
  }),
]);

export type SmallestServerMessage = z.infer<typeof serverMessageSchema>;
export type SmallestTranscription = z.infer<typeof transcriptionSchema>;

export type ParsedMessage =
  | { readonly kind: "message"; readonly message: SmallestServerMessage }
  | { readonly kind: "ignore" }
  | { readonly kind: "malformed"; readonly cause: unknown };

const modelledTypes: ReadonlySet<string> = new Set(["transcription", "speech_started", "error"]);
const discriminantSchema = z.object({ type: z.string() });

/**
 * Parses one server frame. `speech_ended` and `pong` are unmodelled and ignored, as is
 * any type Smallest adds later; a modelled type in the wrong shape is malformed.
 */
export function parseServerMessage(raw: string): ParsedMessage {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    return { kind: "malformed", cause };
  }

  const discriminant = discriminantSchema.safeParse(json);
  if (!discriminant.success) return { kind: "malformed", cause: discriminant.error };
  if (!modelledTypes.has(discriminant.data.type)) return { kind: "ignore" };

  const parsed = serverMessageSchema.safeParse(json);
  if (!parsed.success) return { kind: "malformed", cause: parsed.error };
  return { kind: "message", message: parsed.data };
}

// -------------------------------------------------------------- query building

export function buildSocketUrl(params: {
  readonly config: TranscriberConfig;
  readonly encoding: AudioEncoding;
  readonly sampleRate: number;
}): string {
  const { config } = params;
  const query = new URLSearchParams({
    model: config.model,
    // Our two encodings are spelled the same way in Smallest's vocabulary.
    encoding: params.encoding,
    sample_rate: String(params.sampleRate),
    // Word timings are the only timeline the transcript frames carry.
    word_timestamps: "true",
    // Speech onset before any text, the earliest barge-in signal.
    vad_events: "true",
  });

  // `pulse` requires a language. `pulse-2` is English-only and rejects any value but
  // `en`, so it is left to default rather than risk a refused session.
  if (config.model !== "pulse-2") {
    query.set("language", config.language === undefined ? "en" : primaryLanguage(config.language));
  }

  return `${WS_URL}?${query.toString()}`;
}

// ------------------------------------------------------------------ events

function toMs(seconds: number): number {
  return Math.round(seconds * 1000);
}

type TranscriptSpan = { readonly startMs: number; readonly endMs: number };

/** A transcription's audio span in milliseconds, from its first and last word. */
function span(message: SmallestTranscription): TranscriptSpan {
  const words = message.words ?? [];
  const startMs = toMs(words[0]?.start ?? 0);
  const end = words.at(-1)?.end;
  return { startMs, endMs: end === undefined ? startMs : toMs(end) };
}

/**
 * Turns server frames into transcript events.
 *
 * Separate from the socket so it can be driven by recorded frames in a test.
 */
export async function* smallestEvents(
  frames: AsyncIterable<string | ArrayBuffer>,
): AsyncIterable<TranscriptEvent> {
  for await (const raw of frames) {
    if (raw instanceof ArrayBuffer) continue;
    const parsed = parseServerMessage(raw);

    if (parsed.kind === "ignore") continue;
    if (parsed.kind === "malformed") {
      yield {
        type: "error",
        error: appError(
          "provider_error",
          "Smallest sent a frame Bulbula does not recognise. This usually means the provider changed its API.",
          { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.cause },
        ),
      };
      continue;
    }

    const message = parsed.message;

    switch (message.type) {
      case "speech_started":
        yield { type: "speech_started", timestampMs: toMs(message.timestamp ?? 0) };
        break;

      case "error":
        yield {
          type: "error",
          error: appError(
            "provider_error",
            `Smallest failed: ${message.message ?? message.error_code ?? "no detail given"}`,
            { details: { provider: PROVIDER_ID }, retryable: true },
          ),
        };
        break;

      case "transcription": {
        const text = message.transcript ?? message.transcription ?? "";
        const { startMs, endMs } = span(message);

        if (message.is_final !== true) {
          if (text !== "") yield partialEvent({ text, timestampMs: endMs, confidence: undefined });
          break;
        }

        if (text !== "") {
          yield finalEvent({
            text,
            timestampMs: endMs,
            audioDurationMs: Math.max(0, endMs - startMs),
            confidence: undefined,
            language: message.language ?? undefined,
          });
        }
        // After the transcript, so the engine has the text before it is told the turn
        // is over. Pulse scores no confidence for the boundary.
        if (message.eot_finalized === true) yield turnEndEvent(endMs, undefined);
        break;
      }
    }
  }
}

// ------------------------------------------------------------------ session

export const smallestTranscriberAdapter: TranscriberAdapter = {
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

    const socket = openSocketWithHeaders(
      buildSocketUrl({
        config: params.config,
        encoding: params.encoding,
        sampleRate: params.sampleRate,
      }),
      { Authorization: `Bearer ${apiKey.value}` },
    );
    socket.binaryType = "arraybuffer";

    const opened = await socketOpen(socket, PROVIDER_ID);
    if (!opened.ok) return opened;

    const frames = socketMessages(socket, params.signal);

    return ok({
      async write(chunk: AudioChunk): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;
        socket.send(chunk.data);
      },

      async finish(): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;
        // Flushes the buffer into a last final transcript, then the server closes.
        socket.send(JSON.stringify({ type: "close_stream" }));
      },

      events: smallestEvents(frames),

      async close(): Promise<void> {
        if (socket.readyState === WebSocket.OPEN) socket.close();
      },
    });
  },
};
