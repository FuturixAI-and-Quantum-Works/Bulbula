import { appError, ok, type AudioEncoding, type Result, type TranscriberConfig } from "@voxai/core";
import { bytesToBase64, convertAudio } from "../audio";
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
 * Gemini as a transcriber, over the Live multimodal API.
 *
 * ## Why this adapter is shaped unlike every other STT adapter
 *
 * Gemini has no dedicated speech endpoint. Transcription is a side effect of the
 * Live API, which is a *conversational* endpoint: it expects to listen, think, and
 * reply. Using it purely as an ear means fighting three of its defaults.
 *
 * **It wants to answer.** `responseModalities` is required, so the model will
 * generate something no matter what. It is set to `TEXT` rather than `AUDIO`
 * because text is far cheaper per token, and the reply is discarded — Bulbula's own
 * LLM stage decides what the agent says. The generated tokens are still billed,
 * which makes Gemini a more expensive transcriber than it first appears.
 *
 * **It only takes linear PCM.** Twilio streams 8kHz μ-law, which Gemini does not
 * accept in any documented form, so this is the one STT adapter that transcodes on
 * the inbound path. 16kHz is Gemini's native rate and what it is tuned for.
 *
 * **It never says a transcript is finished.** `inputTranscription` frames arrive as
 * bare text fragments with no `is_final` flag, and Google documents them as having
 * no guaranteed ordering relative to other messages. So this adapter accumulates
 * fragments and treats `turnComplete` as the boundary, which is the only signal
 * available — see `TranscriptAccumulator`.
 */

const PROVIDER_ID = "gemini";
const HOST = "wss://generativelanguage.googleapis.com";
const ENDPOINT = "ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

/**
 * The rate Gemini is tuned for.
 *
 * Telephony audio is 8kHz, so upsampling to this adds no information. It is done
 * anyway because Gemini's documented input rate is 16kHz and its accuracy on
 * off-rate audio is not something we can measure without a key.
 */
const GEMINI_SAMPLE_RATE = 16_000;

// -------------------------------------------------------------- wire schemas

/**
 * The server messages this adapter reads.
 *
 * Not a discriminated union: Live wraps each message in a key named after its type
 * rather than carrying a `type` field, and a single frame can hold both
 * `serverContent` and `usageMetadata`. So every wrapper is optional and the reader
 * checks each one.
 */
const serverMessageSchema = z.object({
  setupComplete: z.object({}).optional(),
  serverContent: z
    .object({
      inputTranscription: z.object({ text: z.string() }).optional(),
      outputTranscription: z.object({ text: z.string() }).optional(),
      turnComplete: z.boolean().optional(),
      generationComplete: z.boolean().optional(),
      interrupted: z.boolean().optional(),
    })
    .optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
      totalTokenCount: z.number().optional(),
    })
    .optional(),
  goAway: z.object({ timeLeft: z.string().optional() }).optional(),
  /** Live reports request failures as a frame rather than closing the socket. */
  error: z
    .object({
      code: z.number().optional(),
      message: z.string().optional(),
      status: z.string().optional(),
    })
    .optional(),
});

export type GeminiServerMessage = z.infer<typeof serverMessageSchema>;

export type ParsedMessage =
  | { readonly kind: "message"; readonly message: GeminiServerMessage }
  | { readonly kind: "malformed"; readonly cause: unknown };

/**
 * Parses one server frame.
 *
 * No unknown-type escape hatch, unlike the Deepgram adapter: every wrapper here is
 * optional, so a frame carrying only keys this adapter does not model still parses
 * and simply contains nothing to act on.
 */
export function parseServerMessage(raw: string): ParsedMessage {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    return { kind: "malformed", cause };
  }

  const parsed = serverMessageSchema.safeParse(json);
  if (!parsed.success) return { kind: "malformed", cause: parsed.error };
  return { kind: "message", message: parsed.data };
}

// -------------------------------------------------------- transcript assembly

/**
 * Accumulates transcript fragments into turns.
 *
 * Live's `inputTranscription` frames carry no notion of a final result, so this is
 * the whole reason a transcriber over Live needs state. Each fragment extends the
 * current turn and is reported as a partial — which is what barge-in needs anyway —
 * and `turnComplete` closes the turn into a single final transcript.
 *
 * Fragments are concatenated verbatim, with no separator inserted. Gemini includes
 * its own leading spaces, and adding one produces "hello , how are you".
 */
export type TranscriptAccumulator = {
  text: string;
  /** Whether anything has been accumulated since the last turn boundary. */
  hasContent: boolean;
};

export function createTranscriptAccumulator(): TranscriptAccumulator {
  return { text: "", hasContent: false };
}

export function appendFragment(accumulator: TranscriptAccumulator, fragment: string): void {
  if (fragment === "") return;
  accumulator.text += fragment;
  accumulator.hasContent = true;
}

/** Closes the turn, returning the transcript and resetting for the next one. */
export function takeTurn(accumulator: TranscriptAccumulator): string | undefined {
  if (!accumulator.hasContent) return undefined;
  const text = accumulator.text.trim();
  accumulator.text = "";
  accumulator.hasContent = false;
  return text === "" ? undefined : text;
}

// --------------------------------------------------------------- setup message

/** Maps our 0-1 threshold onto Gemini's two-step sensitivity enum. */
export function startSensitivity(vadThreshold: number): string {
  // Higher threshold means louder audio is needed to count as speech, which is
  // Gemini's LOW sensitivity. The midpoint is the config's own default.
  return vadThreshold > 0.5 ? "START_SENSITIVITY_LOW" : "START_SENSITIVITY_HIGH";
}

type AutomaticActivityDetection = {
  readonly startOfSpeechSensitivity: string;
  readonly endOfSpeechSensitivity: string;
  readonly prefixPaddingMs: number;
  readonly silenceDurationMs: number;
};

type SetupMessage = {
  readonly setup: {
    readonly model: string;
    readonly generationConfig: { readonly responseModalities: readonly string[] };
    /**
     * The field that makes this a transcriber. A top-level sibling of `model`, not
     * nested inside `generationConfig` — putting it there is accepted silently and
     * yields a session that transcribes nothing.
     */
    readonly inputAudioTranscription: Readonly<Record<string, never>>;
    readonly realtimeInputConfig: {
      readonly automaticActivityDetection: AutomaticActivityDetection;
    };
    readonly systemInstruction?: {
      readonly parts: readonly { readonly text: string }[];
    };
  };
};

export function buildSetupMessage(config: TranscriberConfig): SetupMessage {
  const setup: SetupMessage["setup"] = {
    // The `models/` prefix is required; a bare model name is rejected.
    model: `models/${config.model}`,
    generationConfig: {
      // TEXT rather than AUDIO: the reply is discarded, and text tokens are far
      // cheaper than synthesised speech we will never play.
      responseModalities: ["TEXT"],
    },
    inputAudioTranscription: {},
    realtimeInputConfig: {
      automaticActivityDetection: {
        startOfSpeechSensitivity: startSensitivity(config.vadThreshold),
        // Held at HIGH regardless of the threshold: end-of-speech drives turn
        // boundaries, and `silenceDurationMs` below is the precise control for it.
        endOfSpeechSensitivity: "END_SENSITIVITY_HIGH",
        prefixPaddingMs: config.vadPrefixPaddingMs,
        silenceDurationMs: config.endpointingMs,
      },
    },
  };

  // Keyword biasing has no first-class field on Live, so the terms go in the system
  // instruction. Weaker than a real keyterm list, and the only lever available.
  if (config.keywords.length > 0) {
    return {
      setup: {
        ...setup,
        systemInstruction: {
          parts: [
            {
              text: `Transcribe the audio verbatim. These terms are likely to appear and are often misheard: ${config.keywords.join(", ")}.`,
            },
          ],
        },
      },
    };
  }

  return { setup };
}

// ------------------------------------------------------------------ session

type FinalEvent = Extract<TranscriptEvent, { type: "final" }>;
type FinalEventDraft = { -readonly [Key in keyof FinalEvent]: FinalEvent[Key] };

/** Builds a final event, leaving the language absent when undetected. */
function finalEvent(params: {
  readonly text: string;
  readonly timestampMs: number;
  readonly audioDurationMs: number;
  readonly language: string | undefined;
}): FinalEvent {
  const event: FinalEventDraft = {
    type: "final",
    text: params.text,
    timestampMs: params.timestampMs,
    audioDurationMs: params.audioDurationMs,
  };
  if (params.language !== undefined) event.language = params.language;
  return event;
}

export const geminiTranscriberAdapter: TranscriberAdapter = {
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

    // The key goes in the query because Live takes it there and a `WebSocket`
    // cannot set a header.
    const socket = new WebSocket(`${HOST}/${ENDPOINT}?key=${encodeURIComponent(apiKey.value)}`);
    socket.binaryType = "arraybuffer";

    const opened = await socketOpen(socket, PROVIDER_ID);
    if (!opened.ok) return opened;

    const frames = socketMessages(socket, params.signal);

    // Live rejects anything before setup, so this goes out immediately rather than
    // on the first audio chunk.
    socket.send(JSON.stringify(buildSetupMessage(params.config)));

    const accumulator = createTranscriptAccumulator();

    /**
     * Milliseconds of audio written so far.
     *
     * Live reports no timeline at all, so the only clock available is how much audio
     * we have sent. Tracked from the inbound chunks' own duration, which is exact
     * for raw PCM.
     */
    let audioMsWritten = 0;
    /** Where the current turn started, so a final event can report its span. */
    let turnStartMs = 0;

    async function* events(): AsyncIterable<TranscriptEvent> {
      for await (const raw of frames) {
        if (raw instanceof ArrayBuffer) continue;

        const parsed = parseServerMessage(raw);
        if (parsed.kind === "malformed") {
          yield {
            type: "error",
            error: appError(
              "provider_error",
              "Gemini sent a frame Bulbula does not recognise. This usually means the provider changed its API.",
              { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.cause },
            ),
          };
          continue;
        }

        const message = parsed.message;

        if (message.error !== undefined) {
          yield {
            type: "error",
            error: appError(
              "provider_error",
              `Gemini failed: ${message.error.message ?? message.error.status ?? "no detail given"}`,
              { details: { provider: PROVIDER_ID }, retryable: true },
            ),
          };
          continue;
        }

        const content = message.serverContent;
        if (content === undefined) continue;

        const fragment = content.inputTranscription?.text;
        if (fragment !== undefined && fragment !== "") {
          const wasEmpty = !accumulator.hasContent;
          appendFragment(accumulator, fragment);

          if (wasEmpty) {
            turnStartMs = audioMsWritten;
            // Live's VAD has already decided speech began by the time any text
            // exists, so the first fragment is the earliest onset signal available.
            // Reported so the engine can stop the agent talking.
            yield { type: "speech_started", timestampMs: turnStartMs };
          }

          // Every fragment is a partial carrying the turn so far. Gemini gives no
          // final flag, so a consumer that waited for one would hear nothing.
          yield { type: "partial", text: accumulator.text, timestampMs: audioMsWritten };
        }

        // `interrupted` means Gemini's own VAD detected the speaker starting over
        // its generation. Since the generation is discarded anyway, the only useful
        // part is that it marks a turn boundary the same way `turnComplete` does.
        if (content.turnComplete === true || content.interrupted === true) {
          const text = takeTurn(accumulator);
          if (text !== undefined) {
            yield finalEvent({
              text,
              timestampMs: audioMsWritten,
              audioDurationMs: Math.max(0, audioMsWritten - turnStartMs),
              // Live does its own detection but reports no language on the
              // transcription frames, so nothing can be claimed here.
              language: undefined,
            });
            yield { type: "turn_end", timestampMs: audioMsWritten };
          }
        }
      }
    }

    return ok({
      async write(chunk: AudioChunk): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;

        // The transcode that makes this adapter work at all. Gemini accepts no
        // μ-law, so Twilio audio would otherwise be interpreted as PCM and
        // transcribe as noise, with no error from either side.
        const pcm = convertAudio({
          data: chunk.data,
          from: { encoding: chunk.encoding, sampleRate: chunk.sampleRate },
          to: { encoding: "linear16", sampleRate: GEMINI_SAMPLE_RATE },
        });

        // Advanced from the *source* duration, so the clock tracks real call time
        // rather than the resampled buffer's length.
        audioMsWritten +=
          (chunk.data.length / (chunk.encoding === "mulaw" ? 1 : 2) / chunk.sampleRate) * 1000;

        socket.send(
          JSON.stringify({
            realtimeInput: {
              audio: {
                data: bytesToBase64(pcm),
                mimeType: `audio/pcm;rate=${GEMINI_SAMPLE_RATE}`,
              },
            },
          }),
        );
      },

      async finish(): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;
        // Tells Live no more audio is coming, so it commits the current turn.
        // Without it the last utterance of a call is never completed and its
        // transcript is lost.
        socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      },

      events: events(),

      async close(): Promise<void> {
        if (socket.readyState === WebSocket.OPEN) socket.close();
      },
    });
  },
};
