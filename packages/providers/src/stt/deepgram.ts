import { appError, ok, type AudioEncoding, type Result, type TranscriberConfig } from "@voxai/core";
import { deepgramEncoding } from "../audio";
import { requireCredential, socketMessages, socketOpen } from "../http";
import type {
  AudioChunk,
  Credentials,
  TranscriberAdapter,
  TranscriberSession,
  TranscriptEvent,
} from "../types";
import { z } from "zod";

/**
 * Deepgram streaming transcription.
 *
 * Two protocols behind one adapter, because Deepgram ships them as one product but
 * they share almost nothing:
 *
 * - **Listen v1** (`/v1/listen`, the Nova models) reports transcripts and leaves
 *   turn-taking to the caller. Its `is_final` and `speech_final` flags are two
 *   independent axes, which is the subtlety most integrations get wrong — see
 *   `classifyListenResult`.
 * - **Flux v2** (`/v2/listen`, `flux-general-*`) runs its own end-of-turn model and
 *   reports turn state directly, so the engine can retire its silence timer.
 *
 * Both accept 8kHz μ-law, which is what Twilio streams, so no transcoding happens
 * on the inbound path for either.
 */

const PROVIDER_ID = "deepgram";
const HOST = "wss://api.deepgram.com";

/** Whether a model is a Flux model, and so uses the v2 protocol. */
export function isFluxModel(model: string): boolean {
  return model.startsWith("flux-");
}

/**
 * Whether a model takes `keyterm` rather than the legacy `keywords`.
 *
 * Nova-3 and Flux read `keyterm` and silently ignore `keywords`; Nova-2 and earlier
 * are the reverse. Sending the wrong one is not an error — the terms are simply not
 * boosted, so a mistranscribed product name looks like a model quality problem
 * rather than a misconfigured parameter.
 */
export function usesKeyterm(model: string): boolean {
  return model.startsWith("nova-3") || isFluxModel(model);
}

// -------------------------------------------------------------- wire schemas

const wordSchema = z.object({
  word: z.string(),
  start: z.number().optional(),
  end: z.number().optional(),
  confidence: z.number().optional(),
  language: z.string().optional(),
});

/** Listen v1's transcript frame. */
const listenResultSchema = z.object({
  type: z.literal("Results"),
  duration: z.number(),
  start: z.number(),
  is_final: z.boolean().optional(),
  speech_final: z.boolean().optional(),
  channel: z.object({
    alternatives: z.array(
      z.object({
        transcript: z.string(),
        confidence: z.number().optional(),
        languages: z.array(z.string()).optional(),
        words: z.array(wordSchema).optional(),
      }),
    ),
  }),
});

const listenFrameSchema = z.discriminatedUnion("type", [
  listenResultSchema,
  z.object({
    type: z.literal("SpeechStarted"),
    timestamp: z.number().optional(),
  }),
  z.object({
    type: z.literal("UtteranceEnd"),
    last_word_end: z.number().optional(),
  }),
  z.object({
    type: z.literal("Metadata"),
    /** Total audio seconds the session billed, for usage accounting. */
    duration: z.number().optional(),
    request_id: z.string().optional(),
  }),
]);

/**
 * Flux's turn frame.
 *
 * `event` carries the turn state; the transcript is the whole turn so far rather
 * than a delta, which is why `Update` is emitted as a partial covering everything.
 */
const fluxTurnSchema = z.object({
  type: z.literal("TurnInfo"),
  event: z.enum(["Update", "StartOfTurn", "EagerEndOfTurn", "TurnResumed", "EndOfTurn"]),
  turn_index: z.number(),
  audio_window_start: z.number(),
  audio_window_end: z.number(),
  transcript: z.string(),
  words: z.array(wordSchema).optional(),
  end_of_turn_confidence: z.number().optional(),
  languages: z.array(z.string()).optional(),
});

const fluxFrameSchema = z.discriminatedUnion("type", [
  fluxTurnSchema,
  z.object({ type: z.literal("Connected"), request_id: z.string().optional() }),
  z.object({ type: z.literal("ConfigureSuccess") }),
  z.object({ type: z.literal("ConfigureFailure") }),
  z.object({
    // The wire value is "Error"; Deepgram's schema calls the type FatalError.
    type: z.literal("Error"),
    code: z.string().optional(),
    description: z.string().optional(),
  }),
]);

export type ListenFrame = z.infer<typeof listenFrameSchema>;
export type FluxFrame = z.infer<typeof fluxFrameSchema>;

// ---------------------------------------------------------- frame classifying

export type ParsedFrame<Frame> =
  | { readonly kind: "frame"; readonly frame: Frame }
  | { readonly kind: "ignore" }
  | { readonly kind: "malformed"; readonly cause: unknown };

/** Frame types each protocol models, so a new one is ignored rather than fatal. */
const listenTypes: ReadonlySet<string> = new Set([
  "Results",
  "SpeechStarted",
  "UtteranceEnd",
  "Metadata",
]);

const fluxTypes: ReadonlySet<string> = new Set([
  "TurnInfo",
  "Connected",
  "ConfigureSuccess",
  "ConfigureFailure",
  "Error",
]);

const discriminantSchema = z.object({ type: z.string() });

/**
 * Parses a frame against one protocol's schema.
 *
 * An unmodelled frame *type* is ignored: Deepgram adds message types, and failing
 * a live call on one is worse than skipping it. A modelled type with the wrong
 * shape still fails, because that is a real contract break.
 */
function parseFrameWith<Schema extends z.ZodType>(
  raw: string,
  schema: Schema,
  modelled: ReadonlySet<string>,
): ParsedFrame<z.infer<Schema>> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    return { kind: "malformed", cause };
  }

  const discriminant = discriminantSchema.safeParse(json);
  if (discriminant.success && !modelled.has(discriminant.data.type)) {
    return { kind: "ignore" };
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) return { kind: "malformed", cause: parsed.error };
  return { kind: "frame", frame: parsed.data };
}

export function parseListenFrame(raw: string): ParsedFrame<ListenFrame> {
  return parseFrameWith(raw, listenFrameSchema, listenTypes);
}

export function parseFluxFrame(raw: string): ParsedFrame<FluxFrame> {
  return parseFrameWith(raw, fluxFrameSchema, fluxTypes);
}

// ----------------------------------------------------- listen v1 classifying

/**
 * What a Listen v1 `Results` frame means for the engine.
 *
 * ## Why `is_final` and `speech_final` are not one flag
 *
 * They are independent axes and every integration that treats them as a single
 * "is it done" boolean gets one of two bugs:
 *
 * - `is_final` says *this text will not be revised*. Deepgram is done refining its
 *   hypothesis for this segment. It says nothing about whether the speaker stopped.
 * - `speech_final` says *speech ended here*, from endpointing. It is the turn
 *   boundary.
 *
 * So a long sentence produces several `is_final` frames — each a settled fragment —
 * and only the last one also carries `speech_final`. Treating every `is_final` as a
 * turn end makes the agent interrupt mid-sentence, which is the single most common
 * way a Deepgram integration feels broken. Treating only `speech_final` frames as
 * final text loses the settled fragments before it.
 *
 * This returns both: the transcript's stability, and whether the turn ended.
 */
export type ListenClassification = {
  /** `final` once the text will not be revised, `partial` while it may be. */
  readonly stability: "partial" | "final";
  /** Whether endpointing put a turn boundary at this frame. */
  readonly endsTurn: boolean;
  readonly text: string;
  readonly confidence?: number;
  readonly language?: string;
  /** Seconds of audio this frame covers. */
  readonly durationSec: number;
  /** Seconds into the stream this frame starts. */
  readonly startSec: number;
};

type ClassificationDraft = {
  -readonly [Key in keyof ListenClassification]: ListenClassification[Key];
};

/**
 * Reads a `Results` frame into a classification.
 *
 * Returns undefined for an empty transcript. Deepgram emits those routinely during
 * silence, and forwarding them makes the engine think the caller spoke.
 */
export function classifyListenResult(
  frame: z.infer<typeof listenResultSchema>,
): ListenClassification | undefined {
  const alternative = frame.channel.alternatives[0];
  if (alternative === undefined || alternative.transcript === "") return undefined;

  const classification: ClassificationDraft = {
    stability: frame.is_final === true ? "final" : "partial",
    endsTurn: frame.speech_final === true,
    text: alternative.transcript,
    durationSec: frame.duration,
    startSec: frame.start,
  };

  if (alternative.confidence !== undefined) {
    classification.confidence = alternative.confidence;
  }
  // `languages` is populated only with `language=multi`, and holds the languages
  // found in this segment ordered by how much of it they cover.
  const language = alternative.languages?.[0];
  if (language !== undefined) classification.language = language;

  return classification;
}

// -------------------------------------------------------------- query building

/** Shared parameters both protocols take. */
function appendAudioParams(
  query: URLSearchParams,
  encoding: AudioEncoding,
  sampleRate: number,
): void {
  // Both are required for raw audio, and Deepgram does not infer either. Omitting
  // `sample_rate` while sending `encoding` is accepted and produces audio that
  // transcribes as gibberish, with no error.
  query.set("encoding", deepgramEncoding(encoding));
  query.set("sample_rate", String(sampleRate));
}

/** The Listen v1 URL for a Nova model. */
export function buildListenUrl(params: {
  readonly config: TranscriberConfig;
  readonly encoding: AudioEncoding;
  readonly sampleRate: number;
}): string {
  const { config } = params;
  const query = new URLSearchParams({
    model: config.model,
    // Partials are how barge-in is detected. Without them the earliest signal that
    // the caller started talking is the end of their sentence.
    interim_results: "true",
    // Speech-onset events, which precede any text and are the earliest possible
    // moment to stop the agent talking.
    vad_events: "true",
    punctuate: "true",
    smart_format: "true",
    endpointing: String(config.endpointingMs),
  });

  appendAudioParams(query, params.encoding, params.sampleRate);

  if (config.languageHints.length > 0) {
    // Deepgram has no per-language hint list on streaming; `multi` is how
    // code-switching is enabled, and the hints then inform nothing further.
    query.set("language", "multi");
  } else if (config.language !== undefined) {
    query.set("language", config.language);
  }

  // A second silence signal, independent of `endpointing`. Set from the same
  // config value so the two cannot disagree about where a turn ended.
  query.set("utterance_end_ms", String(Math.max(1000, config.endpointingMs)));

  if (config.noiseReduction) {
    // Deepgram's only inbound cleanup knob on streaming.
    query.set("filler_words", "false");
  }

  for (const keyword of config.keywords) {
    // Repeated rather than comma-joined: a comma inside a multi-word term would
    // otherwise split it, and product names contain commas.
    query.append(usesKeyterm(config.model) ? "keyterm" : "keywords", keyword);
  }

  return `${HOST}/v1/listen?${query.toString()}`;
}

/** The Flux v2 URL. */
export function buildFluxUrl(params: {
  readonly config: TranscriberConfig;
  readonly encoding: AudioEncoding;
  readonly sampleRate: number;
}): string {
  const { config } = params;
  const query = new URLSearchParams({ model: config.model });

  appendAudioParams(query, params.encoding, params.sampleRate);

  // Flux's own end-of-turn model replaces the silence timer, so the config's
  // threshold maps directly onto it. Left at Deepgram's default when unset rather
  // than derived from `endpointingMs`: the two measure different things, and a
  // silence duration is not a confidence.
  if (config.endOfTurnThreshold !== undefined) {
    query.set("eot_threshold", String(config.endOfTurnThreshold));
  }
  if (config.endOfTurnTimeoutMs !== undefined) {
    query.set("eot_timeout_ms", String(config.endOfTurnTimeoutMs));
  }

  if (config.languageHints.length > 0 && config.model === "flux-general-multi") {
    // Rejected outright on the English-only model, so gated on the model name.
    for (const hint of config.languageHints) {
      query.append("language_hint", hint);
    }
  }

  for (const keyword of config.keywords) {
    query.append("keyterm", keyword);
  }

  return `${HOST}/v2/listen?${query.toString()}`;
}

// ------------------------------------------------------------------ session

/**
 * Opens the socket.
 *
 * The key travels as a WebSocket subprotocol because neither Node's global
 * `WebSocket` nor a browser's can set a handshake header, and Deepgram's documented
 * `Authorization: Token …` therefore cannot be sent. `["token", key]` is what
 * Deepgram's own browser SDK path uses. It is not in their written reference, so if
 * a handshake ever starts failing with a 401 this is the first thing to check.
 */
function connect(url: string, apiKey: string): WebSocket {
  const socket = new WebSocket(url, ["token", apiKey]);
  socket.binaryType = "arraybuffer";
  return socket;
}

/** Seconds to milliseconds, for Deepgram's float timings. */
function toMs(seconds: number): number {
  return Math.round(seconds * 1000);
}

// ------------------------------------------------------------ event builders

type FinalEvent = Extract<TranscriptEvent, { type: "final" }>;
type PartialEvent = Extract<TranscriptEvent, { type: "partial" }>;
type TurnEndEvent = Extract<TranscriptEvent, { type: "turn_end" }>;

/**
 * Mutable views of the three events, for assigning optional fields one at a time.
 *
 * Assigning is the only way to leave a property genuinely absent under
 * `exactOptionalPropertyTypes`, where an explicit `undefined` is a different type
 * from a missing key.
 */
type FinalEventDraft = { -readonly [Key in keyof FinalEvent]: FinalEvent[Key] };
type PartialEventDraft = { -readonly [Key in keyof PartialEvent]: PartialEvent[Key] };
type TurnEndEventDraft = { -readonly [Key in keyof TurnEndEvent]: TurnEndEvent[Key] };

/**
 * Builders for the three events with optional fields.
 *
 * They exist so an absent confidence stays an absent property rather than an
 * explicit `undefined`, which `exactOptionalPropertyTypes` treats as a different
 * type. Written once here instead of inline at each of the five emit sites.
 */
function finalEvent(params: {
  readonly text: string;
  readonly timestampMs: number;
  readonly audioDurationMs: number;
  /** Explicitly nullable rather than optional, so callers pass a value straight
   * through without having to spread it conditionally at every site. */
  readonly confidence: number | undefined;
  readonly language: string | undefined;
}): FinalEvent {
  const event: FinalEventDraft = {
    type: "final",
    text: params.text,
    timestampMs: params.timestampMs,
    audioDurationMs: params.audioDurationMs,
  };
  if (params.confidence !== undefined) event.confidence = params.confidence;
  if (params.language !== undefined) event.language = params.language;
  return event;
}

function partialEvent(params: {
  readonly text: string;
  readonly timestampMs: number;
  readonly confidence: number | undefined;
}): PartialEvent {
  const event: PartialEventDraft = {
    type: "partial",
    text: params.text,
    timestampMs: params.timestampMs,
  };
  if (params.confidence !== undefined) event.confidence = params.confidence;
  return event;
}

function turnEndEvent(timestampMs: number, confidence?: number | undefined): TurnEndEvent {
  const event: TurnEndEventDraft = {
    type: "turn_end",
    timestampMs,
  };
  if (confidence !== undefined) event.confidence = confidence;
  return event;
}

export const deepgramTranscriberAdapter: TranscriberAdapter = {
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

    const flux = isFluxModel(params.config.model);
    const url = flux
      ? buildFluxUrl({
          config: params.config,
          encoding: params.encoding,
          sampleRate: params.sampleRate,
        })
      : buildListenUrl({
          config: params.config,
          encoding: params.encoding,
          sampleRate: params.sampleRate,
        });

    const socket = connect(url, apiKey.value);
    const opened = await socketOpen(socket, PROVIDER_ID);
    if (!opened.ok) return opened;

    const frames = socketMessages(socket, params.signal);

    /**
     * Keeps the connection alive through silence.
     *
     * Deepgram closes with `NET-0001` after ten seconds with no audio and no
     * keepalive. A caller who stops talking mid-call hits that, and the session
     * dies while the call is still up.
     */
    const keepAlive = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "KeepAlive" }));
      }
    }, 4_000);

    // Cleared on abort as well as on close, so an aborted call stops the timer
    // rather than leaving it firing at a dead socket for the process's lifetime.
    const stopKeepAlive = () => clearInterval(keepAlive);
    socket.addEventListener("close", stopKeepAlive, { once: true });
    params.signal.addEventListener("abort", stopKeepAlive, { once: true });

    async function* listenEvents(): AsyncIterable<TranscriptEvent> {
      for await (const raw of frames) {
        if (raw instanceof ArrayBuffer) continue;
        const parsed = parseListenFrame(raw);

        if (parsed.kind === "ignore") continue;
        if (parsed.kind === "malformed") {
          yield { type: "error", error: malformedFrameError(parsed.cause) };
          continue;
        }

        const frame = parsed.frame;

        if (frame.type === "SpeechStarted") {
          yield { type: "speech_started", timestampMs: toMs(frame.timestamp ?? 0) };
          continue;
        }

        if (frame.type === "UtteranceEnd") {
          // Deepgram's own silence-based turn boundary. Reported as `turn_end`
          // without a confidence, because Listen has no end-of-turn model to score
          // one — the engine can tell a scored boundary from a timed one by whether
          // the confidence is present.
          yield { type: "turn_end", timestampMs: toMs(frame.last_word_end ?? 0) };
          continue;
        }

        if (frame.type === "Metadata") continue;

        const classified = classifyListenResult(frame);
        if (classified === undefined) continue;

        const timestampMs = toMs(classified.startSec + classified.durationSec);

        if (classified.stability === "final") {
          yield finalEvent({
            text: classified.text,
            timestampMs,
            audioDurationMs: toMs(classified.durationSec),
            confidence: classified.confidence,
            language: classified.language,
          });
        } else {
          yield partialEvent({
            text: classified.text,
            timestampMs,
            confidence: classified.confidence,
          });
        }

        // Emitted after the transcript, so the engine has the text before it is
        // told the turn is over.
        if (classified.endsTurn) {
          yield turnEndEvent(timestampMs);
        }
      }
    }

    async function* fluxEvents(): AsyncIterable<TranscriptEvent> {
      for await (const raw of frames) {
        if (raw instanceof ArrayBuffer) continue;
        const parsed = parseFluxFrame(raw);

        if (parsed.kind === "ignore") continue;
        if (parsed.kind === "malformed") {
          yield { type: "error", error: malformedFrameError(parsed.cause) };
          continue;
        }

        const frame = parsed.frame;

        if (frame.type === "Error") {
          yield {
            type: "error",
            error: appError(
              "provider_error",
              `Deepgram Flux failed: ${frame.description ?? frame.code ?? "no detail given"}`,
              { details: { provider: PROVIDER_ID }, retryable: true },
            ),
          };
          continue;
        }

        if (frame.type !== "TurnInfo") continue;

        const timestampMs = toMs(frame.audio_window_end);
        const language = frame.languages?.[0];

        switch (frame.event) {
          case "StartOfTurn":
            yield { type: "speech_started", timestampMs: toMs(frame.audio_window_start) };
            break;

          case "Update":
          case "EagerEndOfTurn":
          case "TurnResumed":
            // All three carry the turn's transcript so far. `EagerEndOfTurn` is a
            // guess that the turn is over and `TurnResumed` retracts it; neither is
            // forwarded as a turn boundary, because acting on a guess and then
            // being wrong means the agent talks over the caller. The engine may
            // start preparing a reply from the partial.
            if (frame.transcript !== "") {
              yield partialEvent({
                text: frame.transcript,
                timestampMs,
                confidence: undefined,
              });
            }
            break;

          case "EndOfTurn": {
            if (frame.transcript !== "") {
              yield finalEvent({
                text: frame.transcript,
                timestampMs,
                audioDurationMs: toMs(frame.audio_window_end - frame.audio_window_start),
                // Flux scores the turn, not the words, so there is no per-transcript
                // confidence to report here — it rides on the `turn_end` below.
                confidence: undefined,
                language,
              });
            }
            // The signal this whole model exists for: a turn boundary with the
            // provider's own confidence that the sentence sounded finished.
            yield turnEndEvent(timestampMs, frame.end_of_turn_confidence);
            break;
          }
        }
      }
    }

    return ok({
      async write(chunk: AudioChunk): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;
        // Sent as raw binary, in the encoding the socket was opened with. No
        // transcoding: Deepgram accepts μ-law and linear16 at 8kHz on both
        // protocols, so the telephony bytes go straight through.
        socket.send(chunk.data);
      },

      async finish(): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;
        // `Finalize` on Listen flushes buffered audio and keeps the socket up;
        // Flux has no equivalent, so its buffer is flushed by closing the stream.
        // Without this the last few words of a call are routinely lost.
        socket.send(JSON.stringify(flux ? { type: "CloseStream" } : { type: "Finalize" }));
      },

      events: flux ? fluxEvents() : listenEvents(),

      async close(): Promise<void> {
        stopKeepAlive();
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "CloseStream" }));
          socket.close();
        }
      },
    });
  },
};

/** Reports a frame Deepgram sent in a shape this adapter does not recognise. */
function malformedFrameError(cause: unknown) {
  return appError(
    "provider_error",
    "Deepgram sent a frame Bulbula does not recognise. This usually means the provider changed its API.",
    { details: { provider: PROVIDER_ID }, retryable: false, cause },
  );
}
