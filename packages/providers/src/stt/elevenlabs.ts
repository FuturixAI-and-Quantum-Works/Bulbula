import {
  appError,
  ok,
  type AudioEncoding,
  type ErrorCode,
  type Result,
  type TranscriberConfig,
} from "@voxai/core";
import { bytesPerSample, bytesToBase64, convertAudio } from "../audio";
import { socketMessages, socketOpen } from "../http";
import { fetchStreamingToken } from "../session-token";
import { elevenLabsRestEndpoint } from "../tts/elevenlabs";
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
 * ElevenLabs Scribe realtime transcription.
 *
 * Checked against
 * https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime
 * on 2026-10-13.
 *
 * Scribe reports a running `partial_transcript` and, once its VAD decides the speaker
 * paused, a `committed_transcript`. That is a silence-timed boundary rather than a
 * scored one, so `turn_end` carries no confidence, the same way Deepgram's
 * `UtteranceEnd` does.
 *
 * **Audio goes in as base64 JSON, not binary frames,** and each chunk names its own
 * sample rate. Scribe accepts `ulaw_8000` and PCM at 8kHz and 16kHz, so Twilio,
 * Plivo, Telnyx and browser audio all pass through untranscoded; only an unusual
 * rate is converted, to 16kHz PCM.
 *
 * Authentication goes through a single-use token; see `session-token.ts`.
 */

const PROVIDER_ID = "elevenlabs";
const WS_URL = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
const TOKEN_URL = "https://api.elevenlabs.io/v1/single-use-token/realtime_scribe";

// ------------------------------------------------------------ audio format

/** What Scribe is told to expect, and what `write` converts into when needed. */
export type ScribeAudio = {
  /** Scribe's `audio_format` token. */
  readonly format: string;
  readonly encoding: AudioEncoding;
  readonly sampleRate: number;
};

const SCRIBE_PCM_RATES: ReadonlySet<number> = new Set([8000, 16000, 22050, 24000, 44100, 48000]);

/**
 * Picks the format to declare.
 *
 * μ-law is only offered at 8kHz, which is the telephony case. Anything Scribe has no
 * token for becomes 16kHz PCM, its default, and is converted on the way in.
 */
export function scribeAudio(encoding: AudioEncoding, sampleRate: number): ScribeAudio {
  if (encoding === "mulaw" && sampleRate === 8000) {
    return { format: "ulaw_8000", encoding, sampleRate };
  }
  if (encoding === "linear16" && SCRIBE_PCM_RATES.has(sampleRate)) {
    return { format: `pcm_${sampleRate}`, encoding, sampleRate };
  }
  return { format: "pcm_16000", encoding: "linear16", sampleRate: 16000 };
}

// -------------------------------------------------------------- query building

export function buildSocketUrl(params: {
  readonly config: TranscriberConfig;
  readonly audio: ScribeAudio;
  readonly token: string;
}): string {
  const { config } = params;
  const query = new URLSearchParams({
    model_id: config.model,
    audio_format: params.audio.format,
    // Scribe's own VAD decides when to commit. `manual` would leave the turn open
    // until we committed, and Bulbula has no client-side VAD to decide when.
    commit_strategy: "vad",
    vad_silence_threshold_secs: String(config.endpointingMs / 1000),
    vad_threshold: String(config.vadThreshold),
    token: params.token,
  });

  // Omitted for a multilingual agent so Scribe detects the language itself.
  if (config.language !== undefined && config.languageHints.length === 0) {
    query.set("language_code", primaryLanguage(config.language));
  }
  for (const keyword of config.keywords) {
    query.append("keyterms", keyword);
  }

  return `${WS_URL}?${query.toString()}`;
}

// -------------------------------------------------------------- wire schemas

/**
 * The error `message_type`s Scribe documents, each carrying an `error` string.
 *
 * Listed so a new one is caught by the generic branch rather than ignored: every
 * documented error type ends with the session unusable, so an unknown one probably
 * does too.
 */
const credentialErrors: ReadonlySet<string> = new Set(["auth_error", "unaccepted_terms"]);
const rateErrors: ReadonlySet<string> = new Set([
  "quota_exceeded",
  "rate_limited",
  "commit_throttled",
  "resource_exhausted",
]);

const serverMessageSchema = z.object({
  message_type: z.string(),
  text: z.string().optional(),
  language_code: z.string().nullish(),
  error: z.string().optional(),
});

export type ScribeServerMessage = z.infer<typeof serverMessageSchema>;

export type ParsedMessage =
  | { readonly kind: "partial"; readonly text: string }
  | { readonly kind: "committed"; readonly text: string; readonly language: string | undefined }
  | { readonly kind: "error"; readonly code: ErrorCode; readonly message: string }
  | { readonly kind: "ignore" }
  | { readonly kind: "malformed"; readonly cause: unknown };

/**
 * Classifies one server frame.
 *
 * Only `committed_transcript` is read as final. `committed_transcript_with_timestamps`
 * repeats the same text when timestamps are on, and reading both would report every
 * turn twice; this adapter does not ask for timestamps, and ignores that frame if it
 * arrives anyway.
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
  const message = parsed.data;

  switch (message.message_type) {
    case "partial_transcript":
      return { kind: "partial", text: message.text ?? "" };
    case "committed_transcript":
      return {
        kind: "committed",
        text: message.text ?? "",
        language: message.language_code ?? undefined,
      };
    case "session_started":
    case "committed_transcript_with_timestamps":
    case "committed_transcript_entities":
    case "edited_transcript":
    case "warning":
      return { kind: "ignore" };
  }

  if (message.error !== undefined) {
    const code: ErrorCode = credentialErrors.has(message.message_type)
      ? "credential_missing"
      : rateErrors.has(message.message_type)
        ? "rate_limited"
        : "provider_error";
    return { kind: "error", code, message: `${message.message_type}: ${message.error}` };
  }

  return { kind: "ignore" };
}

// ------------------------------------------------------------------ session

/**
 * Turns server frames into transcript events.
 *
 * Scribe reports no timeline, so the clock is the audio written so far, read through
 * `audioMs` at the moment each frame arrives.
 */
export async function* scribeEvents(
  frames: AsyncIterable<string | ArrayBuffer>,
  audioMs: () => number,
): AsyncIterable<TranscriptEvent> {
  /** Where the open turn started, or undefined between turns. */
  let turnStartMs: number | undefined;

  for await (const raw of frames) {
    if (raw instanceof ArrayBuffer) continue;
    const parsed = parseServerMessage(raw);
    const now = audioMs();

    switch (parsed.kind) {
      case "ignore":
        break;

      case "malformed":
        yield {
          type: "error",
          error: appError(
            "provider_error",
            "ElevenLabs Scribe sent a frame Bulbula does not recognise. This usually means the provider changed its API.",
            { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.cause },
          ),
        };
        break;

      case "error":
        yield {
          type: "error",
          error: appError(parsed.code, `ElevenLabs Scribe failed: ${parsed.message}`, {
            details: { provider: PROVIDER_ID },
            retryable: parsed.code !== "credential_missing",
          }),
        };
        break;

      case "partial":
        if (parsed.text === "") break;
        if (turnStartMs === undefined) {
          turnStartMs = now;
          // Scribe has no separate onset frame, so the first text of a turn is the
          // earliest signal that the caller is speaking.
          yield { type: "speech_started", timestampMs: now };
        }
        yield partialEvent({ text: parsed.text, timestampMs: now, confidence: undefined });
        break;

      case "committed": {
        const start = turnStartMs ?? now;
        turnStartMs = undefined;
        const text = parsed.text.trim();
        // An empty commit is Scribe closing a turn that was only noise.
        if (text === "") break;
        yield finalEvent({
          text,
          timestampMs: now,
          audioDurationMs: Math.max(0, now - start),
          confidence: undefined,
          language: parsed.language,
        });
        yield turnEndEvent(now, undefined);
        break;
      }
    }
  }
}

export const elevenLabsTranscriberAdapter: TranscriberAdapter = {
  providerId: PROVIDER_ID,

  async open(params: {
    readonly config: TranscriberConfig;
    readonly credentials: Credentials;
    readonly encoding: AudioEncoding;
    readonly sampleRate: number;
    readonly signal: AbortSignal;
  }): Promise<Result<TranscriberSession>> {
    const endpoint = elevenLabsRestEndpoint(params.credentials);
    if (!endpoint.ok) return endpoint;

    const token = await fetchStreamingToken({
      url: TOKEN_URL,
      method: "POST",
      headers: endpoint.value.headers,
      providerId: PROVIDER_ID,
      signal: params.signal,
    });
    if (!token.ok) return token;

    const audio = scribeAudio(params.encoding, params.sampleRate);
    const socket = new WebSocket(
      buildSocketUrl({ config: params.config, audio, token: token.value }),
    );
    socket.binaryType = "arraybuffer";

    const opened = await socketOpen(socket, PROVIDER_ID);
    if (!opened.ok) return opened;

    const frames = socketMessages(socket, params.signal);
    let audioMsWritten = 0;

    const sendChunk = (data: Uint8Array, commit: boolean) => {
      socket.send(
        JSON.stringify({
          message_type: "input_audio_chunk",
          audio_base_64: bytesToBase64(data),
          commit,
          sample_rate: audio.sampleRate,
        }),
      );
    };

    return ok({
      async write(chunk: AudioChunk): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;
        // A no-op for every telephony format; see `scribeAudio`.
        const data = convertAudio({
          data: chunk.data,
          from: { encoding: chunk.encoding, sampleRate: chunk.sampleRate },
          to: { encoding: audio.encoding, sampleRate: audio.sampleRate },
        });
        // Advanced from the source chunk, so the clock tracks call time.
        audioMsWritten +=
          (chunk.data.length / bytesPerSample(chunk.encoding) / chunk.sampleRate) * 1000;
        sendChunk(data, false);
      },

      async finish(): Promise<void> {
        if (socket.readyState !== WebSocket.OPEN) return;
        // An empty chunk with `commit: true` forces Scribe to commit whatever it has,
        // so the caller's last words are transcribed rather than left in its buffer.
        sendChunk(new Uint8Array(0), true);
      },

      events: scribeEvents(frames, () => audioMsWritten),

      async close(): Promise<void> {
        if (socket.readyState === WebSocket.OPEN) socket.close();
      },
    });
  },
};
