import { appError, ok, type AudioEncoding, type Result, type TranscriberConfig } from "@voxai/core";
import { bytesPerSample } from "../audio";
import { requireCredential, socketMessages, socketOpen } from "../http";
import { probeRequest, type CredentialProbe } from "../probe";
import { fetchStreamingToken } from "../session-token";
import type {
  AudioChunk,
  Credentials,
  TranscriberAdapter,
  TranscriberSession,
  TranscriptEvent,
} from "../types";
import { finalEvent, partialEvent, turnEndEvent } from "./events";
import { z } from "zod";

/**
 * AssemblyAI streaming transcription, over the v3 Universal-Streaming protocol.
 *
 * Checked against https://www.assemblyai.com/docs/api-reference/streaming-api on
 * 2026-10-13. Three things about this protocol shape the adapter:
 *
 * **It reports turns, not segments.** Every `Turn` frame carries the whole turn so
 * far, and the frame with `end_of_turn: true` closes it with AssemblyAI's own
 * end-of-turn confidence. So this maps onto `partial` / `final` / `turn_end` with no
 * accumulation of our own, and the engine gets a scored turn boundary the way it
 * does from Deepgram Flux.
 *
 * **It rejects small audio frames.** Each binary message must hold 50 to 1000ms of
 * audio, and Twilio sends 20ms frames. Forwarding them as they arrive fails the
 * session, so `write` batches to about 100ms first.
 *
 * **It takes telephony audio as-is.** `pcm_mulaw` and `pcm_s16le` at any rate from
 * 8kHz, so Twilio's μ-law and Plivo's linear16 both go straight through with no
 * transcoding.
 *
 * Authentication goes through a temporary token; see `session-token.ts`.
 */

const PROVIDER_ID = "assembly";
const WS_URL = "wss://streaming.assemblyai.com/v3/ws";
const TOKEN_URL = "https://streaming.assemblyai.com/v3/token";

/**
 * How long the temporary token stays redeemable.
 *
 * It only has to survive the gap between fetching it and opening the socket, which
 * is one round trip. The session itself is not limited by this.
 */
const TOKEN_TTL_SECONDS = 60;

/**
 * The header that authenticates an AssemblyAI REST request.
 *
 * The one implementation of AssemblyAI's REST auth, shared by the token request and
 * the credential probe.
 */
export function assemblyAuthorization(
  credentials: Credentials,
): Result<Readonly<Record<string, string>>> {
  const apiKey = requireCredential(credentials, PROVIDER_ID, "apiKey");
  if (!apiKey.ok) return apiKey;
  // The raw key, with no `Bearer` prefix. AssemblyAI answers 401 to a bearer token.
  return ok({ authorization: apiKey.value });
}

/**
 * AssemblyAI: one row of transcript history. `limit=1` because the endpoint returns
 * transcript history and the probe wants the status code, not the data.
 */
export const assemblyCredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const headers = assemblyAuthorization(credentials);
  if (!headers.ok) return headers;

  return probeRequest({
    url: "https://api.assemblyai.com/v2/transcript?limit=1",
    headers: headers.value,
    providerId: PROVIDER_ID,
    signal,
  });
};

/** The batch size `write` aims for. Inside AssemblyAI's 50-1000ms window with room. */
const TARGET_FRAME_MS = 100;
/** AssemblyAI's floor. The last frame of a session is padded up to it. */
const MIN_FRAME_MS = 50;

// -------------------------------------------------------------- wire schemas

const wordSchema = z.object({
  text: z.string(),
  start: z.number().optional(),
  end: z.number().optional(),
  confidence: z.number().optional(),
  word_is_final: z.boolean().optional(),
});

const turnSchema = z.object({
  type: z.literal("Turn"),
  turn_order: z.number(),
  end_of_turn: z.boolean(),
  turn_is_formatted: z.boolean().optional(),
  /** Finalised words only. Partial text comes from `words`, which includes the rest. */
  transcript: z.string(),
  end_of_turn_confidence: z.number().optional(),
  language_code: z.string().nullish(),
  words: z.array(wordSchema).optional(),
});

const serverMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("Begin"), id: z.string().optional() }),
  turnSchema,
  z.object({
    type: z.literal("SpeechStarted"),
    /** Milliseconds into the stream. */
    timestamp: z.number().optional(),
  }),
  z.object({
    type: z.literal("Termination"),
    audio_duration_seconds: z.number().optional(),
  }),
]);

export type AssemblyServerMessage = z.infer<typeof serverMessageSchema>;
export type AssemblyTurn = z.infer<typeof turnSchema>;

export type ParsedMessage =
  | { readonly kind: "message"; readonly message: AssemblyServerMessage }
  /** AssemblyAI reports some failures as a bare `{ "error": "..." }` before closing. */
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ignore" }
  | { readonly kind: "malformed"; readonly cause: unknown };

const modelledTypes: ReadonlySet<string> = new Set([
  "Begin",
  "Turn",
  "SpeechStarted",
  "Termination",
]);
const discriminantSchema = z.object({ type: z.string() });
const errorFrameSchema = z.object({ error: z.string() });

/**
 * Parses one server frame.
 *
 * An unmodelled `type` is ignored (AssemblyAI has `Heartbeat` and `SpeakerRevision`
 * frames this adapter has no use for, and adds more), while a modelled type in the
 * wrong shape is a real contract break and is reported.
 */
export function parseServerMessage(raw: string): ParsedMessage {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    return { kind: "malformed", cause };
  }

  const discriminant = discriminantSchema.safeParse(json);
  if (!discriminant.success) {
    const error = errorFrameSchema.safeParse(json);
    if (error.success) return { kind: "error", message: error.data.error };
    return { kind: "malformed", cause: discriminant.error };
  }
  if (!modelledTypes.has(discriminant.data.type)) return { kind: "ignore" };

  const parsed = serverMessageSchema.safeParse(json);
  if (!parsed.success) return { kind: "malformed", cause: parsed.error };
  return { kind: "message", message: parsed.data };
}

/**
 * The text of a turn so far, for a partial.
 *
 * `transcript` holds only the words AssemblyAI has finalised, so on its own it lags
 * the caller by a word or two. `words` carries the not-yet-final ones as well, and
 * barge-in wants the earliest text there is.
 */
export function turnText(turn: AssemblyTurn): string {
  const words = turn.words ?? [];
  if (words.length === 0) return turn.transcript;
  return words.map((word) => word.text).join(" ");
}

/** The mean word confidence, where AssemblyAI reported one for every word. */
function meanConfidence(turn: AssemblyTurn): number | undefined {
  const words = turn.words ?? [];
  const confidences = words.flatMap((word) =>
    word.confidence === undefined ? [] : [word.confidence],
  );
  if (confidences.length === 0 || confidences.length !== words.length) return undefined;
  return confidences.reduce((sum, value) => sum + value, 0) / confidences.length;
}

/** Where a turn's audio starts and ends, in milliseconds into the stream. */
type TurnSpan = { readonly startMs: number; readonly endMs: number };

/** The turn's audio span, from its first and last word timings. */
function turnSpan(turn: AssemblyTurn): TurnSpan {
  const words = turn.words ?? [];
  const startMs = words[0]?.start ?? 0;
  const endMs = words.at(-1)?.end ?? startMs;
  return { startMs, endMs };
}

// -------------------------------------------------------------- query building

/** AssemblyAI's `encoding` values for the two telephony formats. */
export function assemblyEncoding(encoding: AudioEncoding): string {
  return encoding === "mulaw" ? "pcm_mulaw" : "pcm_s16le";
}

export function buildSocketUrl(params: {
  readonly config: TranscriberConfig;
  readonly encoding: AudioEncoding;
  readonly sampleRate: number;
  readonly token: string;
}): string {
  const { config } = params;
  const query = new URLSearchParams({
    speech_model: config.model,
    // Both stated, since AssemblyAI defaults to 16kHz linear PCM and decodes
    // anything else as noise without an error.
    encoding: assemblyEncoding(params.encoding),
    sample_rate: String(params.sampleRate),
    // The silence after which AssemblyAI checks whether the turn sounded finished.
    // The closest match to `endpointingMs`, which is the same idea on Deepgram.
    min_turn_silence: String(config.endpointingMs),
    token: params.token,
  });

  if (config.endOfTurnThreshold !== undefined) {
    query.set("end_of_turn_confidence_threshold", String(config.endOfTurnThreshold));
  }
  if (config.endOfTurnTimeoutMs !== undefined) {
    // The ceiling on waiting for a confident end of turn.
    query.set("max_turn_silence", String(config.endOfTurnTimeoutMs));
  }
  if (config.keywords.length > 0) {
    // One JSON-encoded array, per AssemblyAI's keyterms example, rather than a
    // repeated parameter.
    query.set("keyterms_prompt", JSON.stringify(config.keywords));
  }

  return `${WS_URL}?${query.toString()}`;
}

// ------------------------------------------------------------- audio batching

/**
 * Collects small telephony frames into ones AssemblyAI will accept.
 *
 * Bytes rather than chunks, so a frame of any size fits, and so the batch can be cut
 * at an exact duration.
 */
export type FrameBatcher = {
  readonly push: (data: Uint8Array) => readonly Uint8Array[];
  /** Whatever is left, padded with silence to the provider's minimum, or nothing. */
  readonly drain: () => Uint8Array | undefined;
};

export function createFrameBatcher(encoding: AudioEncoding, sampleRate: number): FrameBatcher {
  const bytesPerMs = (sampleRate * bytesPerSample(encoding)) / 1000;
  const target = Math.round(bytesPerMs * TARGET_FRAME_MS);
  const minimum = Math.round(bytesPerMs * MIN_FRAME_MS);
  // Digital silence: 0xFF in μ-law, zero in linear PCM.
  const silence = encoding === "mulaw" ? 0xff : 0;

  let pending = new Uint8Array(0);

  return {
    push(data) {
      const joined = new Uint8Array(pending.length + data.length);
      joined.set(pending);
      joined.set(data, pending.length);

      const ready: Uint8Array[] = [];
      let offset = 0;
      while (joined.length - offset >= target) {
        ready.push(joined.slice(offset, offset + target));
        offset += target;
      }
      pending = joined.slice(offset);
      return ready;
    },

    drain() {
      if (pending.length === 0) return undefined;
      const frame = new Uint8Array(Math.max(minimum, pending.length)).fill(silence);
      frame.set(pending);
      pending = new Uint8Array(0);
      return frame;
    },
  };
}

// ------------------------------------------------------------------ session

/**
 * Turns server frames into transcript events.
 *
 * Separate from the socket so it can be driven by recorded frames in a test.
 */
export async function* assemblyEvents(
  frames: AsyncIterable<string | ArrayBuffer>,
): AsyncIterable<TranscriptEvent> {
  /** Turns already closed, so a late formatted copy of one is not reported twice. */
  const closedTurns = new Set<number>();
  /** Turns whose speech onset has been reported, so it is reported once. */
  const startedTurns = new Set<number>();
  /** Whether a `SpeechStarted` arrived for the turn that has not yet begun. */
  let onsetPending = false;

  for await (const raw of frames) {
    if (raw instanceof ArrayBuffer) continue;
    const parsed = parseServerMessage(raw);

    if (parsed.kind === "ignore") continue;
    if (parsed.kind === "malformed") {
      yield {
        type: "error",
        error: appError(
          "provider_error",
          "AssemblyAI sent a frame Bulbula does not recognise. This usually means the provider changed its API.",
          { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.cause },
        ),
      };
      continue;
    }
    if (parsed.kind === "error") {
      yield {
        type: "error",
        error: appError("provider_error", `AssemblyAI failed: ${parsed.message}`, {
          details: { provider: PROVIDER_ID },
          retryable: true,
        }),
      };
      continue;
    }

    const message = parsed.message;

    if (message.type === "SpeechStarted") {
      onsetPending = true;
      yield { type: "speech_started", timestampMs: message.timestamp ?? 0 };
      continue;
    }

    if (message.type !== "Turn") continue;
    const turn = message;
    if (closedTurns.has(turn.turn_order)) continue;

    const span = turnSpan(turn);

    if (!startedTurns.has(turn.turn_order)) {
      startedTurns.add(turn.turn_order);
      // Models without a `SpeechStarted` frame still need an onset signal, and the
      // first frame of a turn is the earliest one available.
      if (!onsetPending) yield { type: "speech_started", timestampMs: span.startMs };
      onsetPending = false;
    }

    if (!turn.end_of_turn) {
      const text = turnText(turn);
      if (text !== "") {
        yield partialEvent({ text, timestampMs: span.endMs, confidence: undefined });
      }
      continue;
    }

    closedTurns.add(turn.turn_order);
    if (turn.transcript !== "") {
      yield finalEvent({
        text: turn.transcript,
        timestampMs: span.endMs,
        audioDurationMs: Math.max(0, span.endMs - span.startMs),
        confidence: meanConfidence(turn),
        language: turn.language_code ?? undefined,
      });
    }
    // After the transcript, so the engine has the text before it is told the turn
    // is over. Carries AssemblyAI's own confidence that the sentence was finished.
    yield turnEndEvent(span.endMs, turn.end_of_turn_confidence);
  }
}

export const assemblyTranscriberAdapter: TranscriberAdapter = {
  providerId: PROVIDER_ID,

  async open(params: {
    readonly config: TranscriberConfig;
    readonly credentials: Credentials;
    readonly encoding: AudioEncoding;
    readonly sampleRate: number;
    readonly signal: AbortSignal;
  }): Promise<Result<TranscriberSession>> {
    const headers = assemblyAuthorization(params.credentials);
    if (!headers.ok) return headers;

    const token = await fetchStreamingToken({
      url: `${TOKEN_URL}?expires_in_seconds=${TOKEN_TTL_SECONDS}`,
      method: "GET",
      headers: headers.value,
      providerId: PROVIDER_ID,
      signal: params.signal,
    });
    if (!token.ok) return token;

    const socket = new WebSocket(
      buildSocketUrl({
        config: params.config,
        encoding: params.encoding,
        sampleRate: params.sampleRate,
        token: token.value,
      }),
    );
    socket.binaryType = "arraybuffer";

    const opened = await socketOpen(socket, PROVIDER_ID);
    if (!opened.ok) return opened;

    const frames = socketMessages(socket, params.signal);
    const batcher = createFrameBatcher(params.encoding, params.sampleRate);

    return ok({
      async write(chunk: AudioChunk): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;
        for (const frame of batcher.push(chunk.data)) {
          socket.send(frame);
        }
      },

      async finish(): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;
        // The batched remainder first, then `Terminate`, which makes AssemblyAI close
        // out the turn in progress and send its final `Turn` before `Termination`.
        // Without both, the last words of a call are lost.
        const tail = batcher.drain();
        if (tail !== undefined) socket.send(tail);
        socket.send(JSON.stringify({ type: "Terminate" }));
      },

      events: assemblyEvents(frames),

      async close(): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;
        // No flush: the call is over. `Terminate` still goes first so AssemblyAI
        // ends the billed session now rather than when it notices the socket died.
        socket.send(JSON.stringify({ type: "Terminate" }));
        socket.close();
      },
    });
  },
};
