import {
  appError,
  err,
  ok,
  type AudioEncoding,
  type Result,
  type SynthesizerConfig,
} from "@voxai/core";
import { convertAudio, deepgramEncoding } from "../audio";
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
 * Deepgram Aura streaming synthesis over WebSocket.
 *
 * Checked against https://developers.deepgram.com/reference/text-to-speech/speak-streaming
 * on 2026-10-13.
 *
 * Aura's socket is the simplest of the TTS protocols here. Text goes in as `Speak`
 * messages, `Flush` makes Deepgram synthesise what it has and answer `Flushed`, and
 * audio comes back as raw binary frames with no envelope. Barge-in is `Clear`, which
 * discards buffered text and answers `Cleared`, and the socket stays up across turns.
 *
 * **The voice is the model.** Aura has no separate voice parameter: `model` takes a
 * voice's canonical name such as `aura-2-thalia-en`. The agent's `voiceId` is that
 * canonical name, which is what the builder's hint asks for and what `listVoices`
 * returns. A bare voice name is joined onto the agent's model as a convenience.
 *
 * **Telephony audio comes back ready to play.** Aura emits μ-law and linear16 at 8kHz
 * and 16kHz, so every leg Bulbula has is served without transcoding. An unusual rate is
 * requested at 24kHz linear16 and converted.
 */

const PROVIDER_ID = "deepgram";
const WS_URL = "wss://api.deepgram.com/v1/speak";
const REST_BASE = "https://api.deepgram.com";

/**
 * The longest text sent in one `Speak` message.
 *
 * Deepgram's documented per-message limit is 2000 characters. A fragment from the
 * LLM is far shorter, but a welcome message pasted into the builder need not be.
 */
const MAX_SPEAK_CHARS = 2000;

const AURA_RATES: ReadonlySet<number> = new Set([8000, 16000, 24000, 32000, 48000]);

/**
 * Deepgram's REST base URL and the header that authenticates against it.
 *
 * The one implementation of Deepgram's REST auth, shared by `listVoices` and the
 * credential probe. The streaming sockets authenticate with a subprotocol instead.
 */
export function deepgramRestEndpoint(credentials: Credentials): Result<RestEndpoint> {
  const apiKey = requireCredential(credentials, PROVIDER_ID, "apiKey");
  if (!apiKey.ok) return apiKey;
  return ok({
    baseUrl: REST_BASE,
    // Deepgram's own scheme name, not `Bearer`. It answers 401 to a bearer token
    // carrying a perfectly valid key.
    headers: { Authorization: `Token ${apiKey.value}` },
  });
}

/**
 * Deepgram, for both transcription and Aura synthesis.
 *
 * One probe for both kinds because a Deepgram key is one key: the registry lists the
 * provider under `stt` and `tts`, but the credential and the account behind it are
 * the same. `/v1/projects` is the cheapest thing that key can reach.
 */
export const deepgramCredentialProbe: CredentialProbe = endpointProbe({
  providerId: PROVIDER_ID,
  endpoint: deepgramRestEndpoint,
  path: "/v1/projects",
});

// ------------------------------------------------------------ socket url

/** What Aura is asked to emit, which `events` converts from when it differs. */
export type AuraAudio = { readonly encoding: AudioEncoding; readonly sampleRate: number };

export function auraAudio(encoding: AudioEncoding, sampleRate: number): AuraAudio {
  // μ-law is only offered at telephony rates; linear16 at the full set.
  if (encoding === "mulaw" && (sampleRate === 8000 || sampleRate === 16000)) {
    return { encoding, sampleRate };
  }
  if (encoding === "linear16" && AURA_RATES.has(sampleRate)) return { encoding, sampleRate };
  return { encoding: "linear16", sampleRate: 24000 };
}

/** The `model` parameter: the voice's canonical name, which carries the model. */
export function auraModel(config: SynthesizerConfig): string {
  if (config.voiceId.startsWith("aura")) return config.voiceId;
  return `${config.model}-${config.voiceId}`;
}

export function buildSocketUrl(config: SynthesizerConfig, audio: AuraAudio): string {
  const query = new URLSearchParams({
    model: auraModel(config),
    encoding: deepgramEncoding(audio.encoding),
    sample_rate: String(audio.sampleRate),
  });
  return `${WS_URL}?${query.toString()}`;
}

/** Splits text into `Speak`-sized pieces, preferring to break at a space. */
export function splitForSpeak(text: string): readonly string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > MAX_SPEAK_CHARS) {
    const space = rest.lastIndexOf(" ", MAX_SPEAK_CHARS);
    const cut = space > 0 ? space + 1 : MAX_SPEAK_CHARS;
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest !== "") pieces.push(rest);
  return pieces;
}

// -------------------------------------------------------------- wire schemas

const serverMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("Metadata"), request_id: z.string().optional() }),
  z.object({ type: z.literal("Flushed"), sequence_id: z.number().optional() }),
  z.object({ type: z.literal("Cleared"), sequence_id: z.number().optional() }),
  /** Deepgram reports problems as warnings; there is no separate error frame. */
  z.object({
    type: z.literal("Warning"),
    description: z.string().optional(),
    code: z.string().optional(),
  }),
]);

export type AuraServerMessage = z.infer<typeof serverMessageSchema>;

export type ParsedMessage =
  | { readonly kind: "message"; readonly message: AuraServerMessage }
  | { readonly kind: "ignore" }
  | { readonly kind: "malformed"; readonly cause: unknown };

const modelledTypes: ReadonlySet<string> = new Set(["Metadata", "Flushed", "Cleared", "Warning"]);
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

// ------------------------------------------------------------------- voices

const voiceSchema = z.object({
  name: z.string().optional(),
  canonical_name: z.string(),
  architecture: z.string().optional(),
  languages: z.array(z.string()).nullish(),
  metadata: z
    .object({
      sample: z.string().nullish(),
      tags: z.array(z.string()).nullish(),
    })
    .nullish(),
});

const modelsResponseSchema = z.object({ tts: z.array(voiceSchema).default([]) });

type VoiceDraft = { -readonly [Key in keyof Voice]: Voice[Key] };

/** Reads gender from Aura's descriptive tags, which say "masculine" or "feminine". */
function genderFromTags(tags: readonly string[]): Voice["gender"] | undefined {
  const lowered = new Set(tags.map((tag) => tag.toLowerCase()));
  if (lowered.has("feminine")) return "female";
  if (lowered.has("masculine")) return "male";
  return undefined;
}

export function mapVoices(response: z.infer<typeof modelsResponseSchema>): readonly Voice[] {
  return response.tts.map((entry) => {
    // The canonical name is the id, because it is what `model` takes. The bare name
    // ("thalia") is the readable one.
    const name =
      entry.name === undefined || entry.name === ""
        ? entry.canonical_name
        : `${entry.name.charAt(0).toUpperCase()}${entry.name.slice(1)}`;
    const voice: VoiceDraft = { id: entry.canonical_name, name };

    if (entry.languages !== null && entry.languages !== undefined && entry.languages.length > 0) {
      voice.languages = entry.languages;
    }
    const gender = genderFromTags(entry.metadata?.tags ?? []);
    if (gender !== undefined) voice.gender = gender;
    const sample = entry.metadata?.sample;
    if (sample !== null && sample !== undefined && sample !== "") voice.previewUrl = sample;

    return voice;
  });
}

// ------------------------------------------------------------------ session

/** A `ProviderRequest` under construction, so `signal` can be left absent. */
type ProviderRequestDraft = { -readonly [Key in keyof ProviderRequest]: ProviderRequest[Key] };

/** Session state the event loop and the control methods share. */
export type AuraState = {
  characterCount: number;
  /** Set by `cancel` until `Cleared` arrives, while in-flight audio is dropped. */
  clearing: boolean;
};

/**
 * Turns server frames into synthesis events.
 *
 * Separate from the socket so recorded frames can drive it in a test.
 */
export async function* auraEvents(params: {
  readonly frames: AsyncIterable<string | ArrayBuffer>;
  readonly state: AuraState;
  readonly emitted: AuraAudio;
  readonly wanted: AuraAudio;
}): AsyncIterable<SynthesisEvent> {
  const { state } = params;

  for await (const frame of params.frames) {
    if (frame instanceof ArrayBuffer) {
      // Audio from the utterance the caller interrupted. Deepgram stops promptly,
      // but frames already in flight would otherwise reach the caller after the
      // barge-in — the "agent keeps talking" bug.
      if (state.clearing || frame.byteLength === 0) continue;
      yield {
        type: "audio",
        chunk: {
          data: convertAudio({
            data: new Uint8Array(frame),
            from: params.emitted,
            to: params.wanted,
          }),
          encoding: params.wanted.encoding,
          sampleRate: params.wanted.sampleRate,
          // Aura reports no timeline; the engine stamps outbound audio against the
          // call's own clock.
          timestampMs: 0,
        },
      };
      continue;
    }

    const parsed = parseServerMessage(frame);
    if (parsed.kind === "ignore") continue;
    if (parsed.kind === "malformed") {
      yield {
        type: "error",
        error: appError(
          "provider_error",
          "Deepgram Aura sent a message Bulbula does not recognise. This usually means the provider changed its API.",
          { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.cause },
        ),
      };
      continue;
    }

    const message = parsed.message;
    switch (message.type) {
      case "Flushed":
        // The utterance is fully synthesised.
        if (state.clearing) break;
        yield { type: "done", characterCount: state.characterCount };
        state.characterCount = 0;
        break;

      case "Cleared":
        // The interrupted utterance is gone; audio from here on is the next turn's.
        state.clearing = false;
        break;

      case "Warning":
        yield {
          type: "error",
          error: appError(
            "provider_error",
            `Deepgram Aura reported a problem: ${message.description ?? message.code ?? "no detail given"}`,
            { details: { provider: PROVIDER_ID }, retryable: false },
          ),
        };
        break;

      case "Metadata":
        break;
    }
  }
}

export const deepgramSynthesizerAdapter: SynthesizerAdapter = {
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
          "This agent has no Deepgram voice selected. Pick one in the agent's Voice settings.",
          { details: { provider: PROVIDER_ID }, retryable: false },
        ),
      );
    }

    const wanted: AuraAudio = { encoding: params.encoding, sampleRate: params.sampleRate };
    const emitted = auraAudio(params.encoding, params.sampleRate);

    // The key as a subprotocol, as on the Deepgram transcriber: a `WebSocket` cannot
    // send Deepgram's `Authorization: Token …` header.
    const socket = new WebSocket(buildSocketUrl(params.config, emitted), ["token", apiKey.value]);
    socket.binaryType = "arraybuffer";

    const opened = await socketOpen(socket, PROVIDER_ID);
    if (!opened.ok) return opened;

    const frames = socketMessages(socket, params.signal);
    const state: AuraState = { characterCount: 0, clearing: false };

    const send = (payload: Readonly<Record<string, string>>): void => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
    };

    return ok({
      async speak(text: string): Promise<void> {
        if (text === "") return;
        state.characterCount += text.length;
        for (const piece of splitForSpeak(text)) {
          send({ type: "Speak", text: piece });
        }
      },

      async flush(): Promise<void> {
        // Without it Aura holds the tail of a reply waiting for more text.
        send({ type: "Flush" });
      },

      async cancel(): Promise<void> {
        // Deepgram discards the buffered text and the socket stays up, so the next
        // turn pays no handshake.
        state.clearing = true;
        state.characterCount = 0;
        send({ type: "Clear" });
      },

      events: auraEvents({ frames, state, emitted, wanted }),

      async close(): Promise<void> {
        if (socket.readyState === WebSocket.OPEN) socket.close();
      },
    });
  },

  async listVoices(params: {
    readonly credentials: Credentials;
    readonly signal?: AbortSignal;
  }): Promise<Result<readonly Voice[]>> {
    const endpoint = deepgramRestEndpoint(params.credentials);
    if (!endpoint.ok) return endpoint;

    const request: ProviderRequestDraft = {
      url: `${endpoint.value.baseUrl}/v1/models`,
      headers: endpoint.value.headers,
      providerId: PROVIDER_ID,
    };
    if (params.signal !== undefined) request.signal = params.signal;

    const response = await providerFetchJson<unknown>(request);
    if (!response.ok) return response;

    const parsed = modelsResponseSchema.safeParse(response.value);
    if (!parsed.success) {
      return err(
        appError(
          "provider_error",
          "Deepgram returned a voice list Bulbula does not recognise. This usually means the provider changed its API.",
          { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.error },
        ),
      );
    }

    return ok(mapVoices(parsed.data));
  },
};
