import {
  appError,
  err,
  ok,
  type AudioEncoding,
  type Result,
  type SynthesizerConfig,
} from "@voxai/core";
import { base64ToBytes, createStreamConverter } from "../audio";
import { requireCredential, socketMessages, socketOpen } from "../http";
import { primaryLanguage } from "../stt/events";
import type {
  Credentials,
  SynthesisEvent,
  SynthesizerAdapter,
  SynthesizerSession,
  Voice,
} from "../types";
import { sarvamVoices } from "./sarvam-voices";
import { z } from "zod";

/**
 * Sarvam Bulbul streaming synthesis over WebSocket.
 *
 * Checked against https://docs.sarvam.ai/api-reference/text-to-speech/stream on
 * 2026-10-14. The socket takes a `config` message, then `text` and `flush`, and answers
 * with base64 `audio` and, per flush, an `event` whose `event_type` is `final`.
 *
 * There is no cancel message, so barge-in closes the socket and opens a fresh one, as
 * the ElevenLabs adapter does. The session's event stream outlives each socket, and
 * frames still queued from an abandoned socket are dropped.
 *
 * The reference lists `linear16` and `mulaw` as output codecs while its prose says only
 * MP3 is supported. This adapter asks for raw PCM in the call's format. If Sarvam sends
 * MP3 anyway, the audio is refused with an error rather than played as noise.
 */

const PROVIDER_ID = "sarvam";
const WS_URL = "wss://api.sarvam.ai/text-to-speech/ws";

/** Sarvam's limit on one `text` message. */
const MAX_TEXT_CHARS = 2500;

/** Sarvam closes a socket after a minute with no traffic, and a caller can talk for longer. */
const PING_INTERVAL_MS = 20_000;

const BULBUL_RATES: ReadonlySet<number> = new Set([8000, 16000, 22050, 24000]);

// ------------------------------------------------------------------ language

export const sarvamTtsLanguages = [
  "bn-IN",
  "en-IN",
  "gu-IN",
  "hi-IN",
  "kn-IN",
  "ml-IN",
  "mr-IN",
  "od-IN",
  "pa-IN",
  "ta-IN",
  "te-IN",
] as const;

export type SarvamTtsLanguage = (typeof sarvamTtsLanguages)[number];

/**
 * The agent's language as one of Bulbul's locales.
 *
 * Bulbul refuses to synthesise without a language and accepts only Indian locales, so
 * any region maps to `-IN` (`en-US` becomes `en-IN`), and a language Bulbul does not
 * speak falls back to Indian English. Odia is `or` in BCP 47 and `od` to Sarvam.
 */
export function sarvamTtsLanguage(tag: string | undefined): SarvamTtsLanguage {
  if (tag === undefined) return "en-IN";
  const primary = primaryLanguage(tag);
  const candidate = `${primary === "or" ? "od" : primary}-IN`;
  return sarvamTtsLanguages.find((language) => language === candidate) ?? "en-IN";
}

// --------------------------------------------------------------- wire format

/** What Bulbul is asked to emit, which the session converts from when it differs. */
export type BulbulAudio = { readonly encoding: AudioEncoding; readonly sampleRate: number };

export function bulbulAudio(encoding: AudioEncoding, sampleRate: number): BulbulAudio {
  if (BULBUL_RATES.has(sampleRate)) return { encoding, sampleRate };
  return { encoding: "linear16", sampleRate: 24000 };
}

/** `config.speed` held inside the pace range of the model: 0.3-3 on v2, 0.5-2 after. */
export function bulbulPace(model: string, speed: number): number {
  const [min, max] = model === "bulbul:v2" ? [0.3, 3] : [0.5, 2];
  return Math.min(max, Math.max(min, speed));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export type ConfigMessage = {
  readonly type: "config";
  readonly data: {
    readonly language_code: SarvamTtsLanguage;
    readonly speaker: string;
    readonly pace: number;
    readonly speech_sample_rate: string;
    readonly output_audio_codec: "linear16" | "mulaw";
    readonly min_buffer_size: number;
    readonly max_chunk_length: number;
  };
};

export function buildConfigMessage(params: {
  readonly config: SynthesizerConfig;
  readonly language: string | undefined;
  readonly audio: BulbulAudio;
}): ConfigMessage {
  const { config, audio } = params;
  // `min_buffer_size` is the character count Sarvam waits for before synthesising. When
  // streaming it is Sarvam's floor of 30: the engine already sends whole sentences, and a
  // larger buffer held a short first sentence back until the reply grew past it, which
  // the caller heard as a pause before every answer. With `stream` off the engine wants
  // whole utterances, so both are pushed to their ceilings for the best prosody.
  const minBuffer = config.stream ? 30 : 200;
  const maxChunk = config.stream ? clamp(config.bufferSize * 2, 50, 500) : 500;
  return {
    type: "config",
    data: {
      language_code: sarvamTtsLanguage(params.language),
      // Speaker ids are lowercase and case-sensitive.
      speaker: config.voiceId.toLowerCase(),
      pace: bulbulPace(config.model, config.speed),
      speech_sample_rate: String(audio.sampleRate),
      output_audio_codec: audio.encoding === "mulaw" ? "mulaw" : "linear16",
      min_buffer_size: minBuffer,
      max_chunk_length: Math.max(minBuffer, maxChunk),
    },
  };
}

export function buildSocketUrl(model: string): string {
  const query = new URLSearchParams({ model, send_completion_event: "true" });
  return `${WS_URL}?${query.toString()}`;
}

/** Splits text into `text`-message-sized pieces, preferring to break at a space. */
export function splitForText(text: string): readonly string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > MAX_TEXT_CHARS) {
    const space = rest.lastIndexOf(" ", MAX_TEXT_CHARS);
    const cut = space > 0 ? space + 1 : MAX_TEXT_CHARS;
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest !== "") pieces.push(rest);
  return pieces;
}

type ClientMessage =
  | ConfigMessage
  | { readonly type: "text"; readonly data: { readonly text: string } }
  | { readonly type: "flush" }
  | { readonly type: "ping" };

// -------------------------------------------------------------- wire schemas

const serverMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("audio"),
    data: z.object({ audio: z.string(), content_type: z.string() }),
  }),
  z.object({ type: z.literal("event"), data: z.object({ event_type: z.string() }) }),
  z.object({ type: z.literal("error"), data: z.object({ message: z.string() }) }),
]);

export type SarvamTtsMessage = z.infer<typeof serverMessageSchema>;

export type ParsedMessage =
  | { readonly kind: "message"; readonly message: SarvamTtsMessage }
  | { readonly kind: "ignore" }
  | { readonly kind: "malformed"; readonly cause: unknown };

const modelledTypes: ReadonlySet<string> = new Set(["audio", "event", "error"]);
const discriminantSchema = z.object({ type: z.string() });

export function parseServerMessage(raw: string): ParsedMessage {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    return { kind: "malformed", cause };
  }

  const discriminant = discriminantSchema.safeParse(json);
  if (discriminant.success && !modelledTypes.has(discriminant.data.type)) {
    return { kind: "ignore" };
  }

  const parsed = serverMessageSchema.safeParse(json);
  if (!parsed.success) return { kind: "malformed", cause: parsed.error };
  return { kind: "message", message: parsed.data };
}

/** Whether a `content_type` says the audio is compressed, which a phone leg cannot play. */
export function isCompressedAudio(contentType: string): boolean {
  return /mp3|mpeg|opus|aac|flac/i.test(contentType);
}

// ------------------------------------------------------------------ session

type Connection = {
  readonly socket: WebSocket;
  readonly frames: AsyncIterable<string | ArrayBuffer>;
  /** Closes the socket, stops its keepalive, and ends `frames`. */
  readonly stop: () => void;
};

function send(socket: WebSocket, message: ClientMessage): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function sarvamError(message: string, cause?: unknown) {
  return appError("provider_error", message, {
    details: { provider: PROVIDER_ID },
    retryable: false,
    cause,
  });
}

export const sarvamSynthesizerAdapter: SynthesizerAdapter = {
  providerId: PROVIDER_ID,

  async open(params: {
    readonly config: SynthesizerConfig;
    readonly credentials: Credentials;
    readonly encoding: AudioEncoding;
    readonly sampleRate: number;
    readonly language?: string;
    readonly signal: AbortSignal;
  }): Promise<Result<SynthesizerSession>> {
    const apiKey = requireCredential(params.credentials, PROVIDER_ID, "apiKey");
    if (!apiKey.ok) return apiKey;

    if (params.config.voiceId === "") {
      return err(
        appError(
          "invalid_input",
          "This agent has no Sarvam voice selected. Pick one in the agent's Voice settings.",
          { details: { provider: PROVIDER_ID }, retryable: false },
        ),
      );
    }

    const wanted: BulbulAudio = { encoding: params.encoding, sampleRate: params.sampleRate };
    const emitted = bulbulAudio(params.encoding, params.sampleRate);
    const configMessage = buildConfigMessage({
      config: params.config,
      language: params.language,
      audio: emitted,
    });

    let closed = false;

    const connect = async (): Promise<Result<Connection>> => {
      if (closed) return err(sarvamError("The Sarvam session is closed."));
      // The key as a subprotocol, which Sarvam documents for clients that cannot set
      // the `Api-Subscription-Key` header. It keeps the key out of the URL.
      const socket = new WebSocket(buildSocketUrl(params.config.model), [
        `api-subscription-key.${apiKey.value}`,
      ]);
      socket.binaryType = "arraybuffer";

      const opened = await socketOpen(socket, PROVIDER_ID);
      if (!opened.ok) return opened;
      // `socketMessages` only hears an abort after it subscribes, so a session that
      // closed during the handshake closes the socket here.
      if (closed || params.signal.aborted) {
        socket.close();
        return err(sarvamError("The Sarvam session closed before the socket opened."));
      }

      send(socket, configMessage);

      const controller = new AbortController();
      const frames = socketMessages(socket, AbortSignal.any([params.signal, controller.signal]));
      const ping = setInterval(() => send(socket, { type: "ping" }), PING_INTERVAL_MS);
      socket.addEventListener("close", () => clearInterval(ping));

      return ok({
        socket,
        frames,
        stop: () => {
          clearInterval(ping);
          controller.abort();
        },
      });
    };

    const first = await connect();
    if (!first.ok) return first;

    /** The newest connection. Kept after the server closes it, so its last frames are read. */
    let connection: Promise<Result<Connection>> = Promise.resolve(first);
    /** Connections `cancel` walked away from, whose queued frames must not be forwarded. */
    const abandoned = new WeakSet<Promise<Result<Connection>>>();
    /** Characters sent since the last `final`, which is also whether an utterance is open. */
    let characterCount = 0;

    /** Wakes the event loop while it waits for a connection. */
    let wake: (() => void) | undefined;
    const notify = () => {
      const resolve = wake;
      wake = undefined;
      resolve?.();
    };
    params.signal.addEventListener("abort", notify, { once: true });

    const use = (pending: Promise<Result<Connection>>): Promise<Result<Connection>> => {
      connection = pending;
      notify();
      return pending;
    };

    /** An open connection to send on, reconnecting if Sarvam hung up or a connect failed. */
    const currentConnection = async (): Promise<Result<Connection>> => {
      const pending = connection;
      const settled = await pending;
      if (connection !== pending) return currentConnection();
      if (settled.ok && settled.value.socket.readyState === WebSocket.OPEN) return settled;
      return use(connect());
    };

    async function* events(): AsyncIterable<SynthesisEvent> {
      let drained: Promise<Result<Connection>> | undefined;
      while (true) {
        if (closed || params.signal.aborted) return;
        const pending = connection;
        if (pending === drained) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          continue;
        }
        drained = pending;

        const current = await pending;
        if (!current.ok) {
          // Reported once; the next `speak` tries a fresh socket.
          yield { type: "error", error: current.error };
          continue;
        }

        let refusedCodec = false;
        let convert = createStreamConverter(emitted, wanted);

        for await (const frame of current.value.frames) {
          // Queued frames of a socket `cancel` abandoned: the interrupted utterance.
          if (abandoned.has(pending)) continue;
          if (frame instanceof ArrayBuffer) continue;

          const parsed = parseServerMessage(frame);
          if (parsed.kind === "ignore") continue;
          if (parsed.kind === "malformed") {
            yield {
              type: "error",
              error: sarvamError(
                "Sarvam sent a message Bulbula does not recognise. This usually means the provider changed its API.",
                parsed.cause,
              ),
            };
            continue;
          }

          const message = parsed.message;
          switch (message.type) {
            case "audio": {
              if (isCompressedAudio(message.data.content_type)) {
                if (!refusedCodec) {
                  refusedCodec = true;
                  yield {
                    type: "error",
                    error: sarvamError(
                      `Sarvam sent ${message.data.content_type} audio instead of raw PCM, which Bulbula cannot play on a call yet.`,
                    ),
                  };
                }
                break;
              }
              const data = convert(base64ToBytes(message.data.audio));
              if (data.length === 0) break;
              yield {
                type: "audio",
                chunk: {
                  data,
                  encoding: wanted.encoding,
                  sampleRate: wanted.sampleRate,
                  timestampMs: 0,
                },
              };
              break;
            }

            case "event":
              if (message.data.event_type === "final") {
                yield { type: "done", characterCount };
                characterCount = 0;
                convert = createStreamConverter(emitted, wanted);
              }
              break;

            case "error":
              yield {
                type: "error",
                error: sarvamError(`Sarvam refused the request: ${message.data.message}`),
              };
              break;
          }
        }

        if (closed || params.signal.aborted) return;
        if (!abandoned.has(pending)) {
          // Whatever was mid-utterance on that socket will never finish.
          characterCount = 0;
          yield {
            type: "error",
            error: appError("provider_error", "Sarvam closed the speech connection.", {
              details: { provider: PROVIDER_ID },
              retryable: true,
            }),
          };
        }
      }
    }

    return ok({
      async speak(text: string): Promise<void> {
        if (text === "") return;
        let current = await currentConnection();
        // One refused handshake used to drop the line it was carrying: on a live call the
        // farewell was never heard and the call simply went dead. A fresh socket is tried
        // once more. Each failure is reported once, by the event loop.
        if (!current.ok) current = await currentConnection();
        if (!current.ok) return;
        characterCount += text.length;
        for (const piece of splitForText(text)) {
          send(current.value.socket, { type: "text", data: { text: piece } });
        }
      },

      async flush(): Promise<void> {
        const current = await connection;
        if (current.ok) send(current.value.socket, { type: "flush" });
      },

      async cancel(): Promise<void> {
        // Nothing is being synthesised, so there is nothing to stop and no reason to pay
        // for a new handshake.
        if (characterCount === 0) return;
        characterCount = 0;
        const interrupted = connection;
        // Marked and replaced before anything is awaited, so the event loop drops the
        // old socket's frames from this moment.
        abandoned.add(interrupted);
        use(connect());
        const previous = await interrupted;
        if (previous.ok) previous.value.stop();
      },

      events: events(),

      async close(): Promise<void> {
        closed = true;
        notify();
        const current = await connection;
        if (current.ok) current.value.stop();
      },
    });
  },

  async listVoices(): Promise<Result<readonly Voice[]>> {
    // No network call: Sarvam has no endpoint that lists its built-in speakers.
    return ok(sarvamVoices);
  },
};
