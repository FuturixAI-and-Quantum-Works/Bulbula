import {
  appError,
  err,
  ok,
  type AudioEncoding,
  type Result,
  type SynthesizerConfig,
} from "@voxai/core";
import { base64ToBytes, cartesiaOutputFormat } from "../audio";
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
 * Cartesia streaming synthesis over WebSocket.
 *
 * Cartesia's `context_id` is the cleanest barge-in primitive of any TTS provider
 * here: one `{context_id, cancel: true}` message abandons an utterance and the
 * connection stays up, so unlike the ElevenLabs adapter this one never reconnects
 * mid-call. Each utterance gets a fresh context, and `continue: true` keeps a
 * context open while text is still arriving from the model.
 */

const PROVIDER_ID = "cartesia";
const WS_URL = "wss://api.cartesia.ai/tts/websocket";
const REST_BASE = "https://api.cartesia.ai";

/**
 * The API version Cartesia pins responses to.
 *
 * Sent on every request. Pinned rather than tracking latest, because Cartesia uses
 * it to keep wire shapes stable and moving it is a deliberate migration with a
 * schema change here.
 */
const API_VERSION = "2026-08-14";

/**
 * Cartesia's REST base URL and the headers every REST request carries.
 *
 * Shared by `listVoices` and the credential probe below, so the probe authenticates
 * exactly as `listVoices` does. The streaming socket cannot send headers and puts the
 * same key in its query instead; the probe must not, so this is the closest auth path
 * a probe may test.
 */
export function cartesiaRestEndpoint(credentials: Credentials): Result<RestEndpoint> {
  const apiKey = requireCredential(credentials, PROVIDER_ID, "apiKey");
  if (!apiKey.ok) return apiKey;
  return ok({
    baseUrl: REST_BASE,
    headers: { authorization: `Bearer ${apiKey.value}`, "Cartesia-Version": API_VERSION },
  });
}

/** Cartesia: the voice list, with the same headers `listVoices` sends. */
export const cartesiaCredentialProbe: CredentialProbe = endpointProbe({
  providerId: PROVIDER_ID,
  endpoint: cartesiaRestEndpoint,
  path: "/voices",
});

// -------------------------------------------------------------- wire schemas

const serverMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("chunk"),
    context_id: z.string().optional(),
    /** Base64 audio. Note the field is `data`, not `audio`. */
    data: z.string(),
  }),
  z.object({ type: z.literal("done"), context_id: z.string().optional() }),
  z.object({
    type: z.literal("flush_done"),
    context_id: z.string().optional(),
    flush_id: z.number().optional(),
  }),
  z.object({ type: z.literal("timestamps"), context_id: z.string().optional() }),
  z.object({ type: z.literal("phoneme_timestamps"), context_id: z.string().optional() }),
  z.object({
    type: z.literal("error"),
    context_id: z.string().optional(),
    message: z.string().optional(),
    error_code: z.string().optional(),
  }),
]);

export type CartesiaServerMessage = z.infer<typeof serverMessageSchema>;

export type ParsedMessage =
  | { readonly kind: "message"; readonly message: CartesiaServerMessage }
  | { readonly kind: "ignore" }
  | { readonly kind: "malformed"; readonly cause: unknown };

const modelledTypes: ReadonlySet<string> = new Set([
  "chunk",
  "done",
  "flush_done",
  "timestamps",
  "phoneme_timestamps",
  "error",
]);

const discriminantSchema = z.object({ type: z.string() });

/**
 * Parses one server message.
 *
 * Pure over the raw text, so the audio path is testable without a network. An
 * unmodelled message type is ignored rather than fatal, since Cartesia adds them.
 */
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

// ------------------------------------------------------- outbound wire types

type GenerationRequest = {
  readonly context_id: string;
  readonly model_id: string;
  readonly transcript: string;
  readonly voice: { readonly id: string };
  readonly output_format: ReturnType<typeof cartesiaOutputFormat>;
  readonly language?: string;
  readonly continue?: boolean;
  readonly max_buffer_delay_ms?: number;
  readonly generation_config?: { readonly speed: number };
};

type GenerationRequestDraft = {
  -readonly [Key in keyof GenerationRequest]: GenerationRequest[Key];
};

/** A message that abandons a context mid-generation. The barge-in primitive. */
type CancelRequest = { readonly context_id: string; readonly cancel: true };

/** A message that forces Cartesia to synthesise whatever is buffered. */
type FlushRequest = { readonly context_id: string; readonly flush: true };

/** A `ProviderRequest` under construction, so `signal` can be left absent. */
type ProviderRequestDraft = { -readonly [Key in keyof ProviderRequest]: ProviderRequest[Key] };

type ClientMessage = GenerationRequest | CancelRequest | FlushRequest;

/**
 * Builds a generation request.
 *
 * `continue: true` while the model is still producing text keeps the context open,
 * so Cartesia treats the whole utterance as one piece of speech and intones it
 * correctly rather than restarting its prosody at every fragment.
 */
export function buildGenerationRequest(params: {
  readonly config: SynthesizerConfig;
  readonly contextId: string;
  readonly transcript: string;
  readonly encoding: AudioEncoding;
  readonly sampleRate: number;
  readonly isContinuation: boolean;
}): GenerationRequest {
  const { config } = params;
  const request: GenerationRequestDraft = {
    context_id: params.contextId,
    model_id: config.model,
    transcript: params.transcript,
    voice: { id: config.voiceId },
    output_format: cartesiaOutputFormat(params.encoding, params.sampleRate),
  };

  if (params.isContinuation) request.continue = true;

  // `bufferSize` is a character count, and Cartesia's only buffering control is a
  // time budget. Converted at a rough speaking rate of 15 characters per second,
  // and capped at Cartesia's 5000ms ceiling.
  request.max_buffer_delay_ms = Math.min(5000, Math.round((config.bufferSize / 15) * 1000));

  // Only on sonic-3; ignored elsewhere, so it is sent whenever the speed is not
  // the voice's natural pace rather than gated on the model name.
  if (config.speed !== 1) {
    request.generation_config = { speed: Math.min(1.5, Math.max(0.6, config.speed)) };
  }

  return request;
}

// ------------------------------------------------------------------- voices

const voiceSchema = z.object({
  id: z.string(),
  name: z.string(),
  language: z.string().nullish(),
  accents: z.array(z.object({ locale: z.string() })).nullish(),
});

/** Cartesia paginates, so the list may be wrapped or bare depending on the version. */
const voicesResponseSchema = z.union([
  z.object({ data: z.array(voiceSchema) }),
  z.array(voiceSchema),
]);

type VoiceDraft = { -readonly [Key in keyof Voice]: Voice[Key] };

export function mapVoices(response: z.infer<typeof voicesResponseSchema>): readonly Voice[] {
  const entries = Array.isArray(response) ? response : response.data;

  return entries.map((entry) => {
    const voice: VoiceDraft = { id: entry.id, name: entry.name };

    // Prefer the accent locales (`en-US`) over the deprecated bare `language`,
    // since a voice trained on one region sounds wrong reading another's.
    const locales = entry.accents?.map((accent) => accent.locale);
    if (locales !== undefined && locales.length > 0) {
      voice.languages = locales;
    } else if (entry.language !== null && entry.language !== undefined) {
      voice.languages = [entry.language];
    }

    // Cartesia reports no gender or preview on the list endpoint, so neither is
    // claimed rather than guessed from the name.
    return voice;
  });
}

// ------------------------------------------------------------------ session

/** A fresh context id per utterance, so a cancel cannot affect the next turn. */
function newContextId(): string {
  return crypto.randomUUID();
}

export const cartesiaSynthesizerAdapter: SynthesizerAdapter = {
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
          "This agent has no Cartesia voice selected. Pick one in the agent's Voice settings.",
          { details: { provider: PROVIDER_ID }, retryable: false },
        ),
      );
    }

    // Both travel in the query because a `WebSocket` cannot set headers, and
    // Cartesia reads the version as a query parameter on this endpoint.
    const query = new URLSearchParams({
      api_key: apiKey.value,
      cartesia_version: API_VERSION,
    });

    const socket = new WebSocket(`${WS_URL}?${query.toString()}`);
    socket.binaryType = "arraybuffer";

    const opened = await socketOpen(socket, PROVIDER_ID);
    if (!opened.ok) return opened;

    const messages = socketMessages(socket, params.signal);

    let contextId = newContextId();
    /** Whether the current context has had any text, so `continue` is set right. */
    let contextStarted = false;
    let characterCount = 0;
    /** Contexts abandoned by a cancel, whose late audio must not be forwarded. */
    const abandoned = new Set<string>();

    const send = (payload: ClientMessage): void => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(payload));
      }
    };

    async function* events(): AsyncIterable<SynthesisEvent> {
      for await (const raw of messages) {
        if (raw instanceof ArrayBuffer) continue;

        const parsed = parseServerMessage(raw);
        if (parsed.kind === "ignore") continue;

        if (parsed.kind === "malformed") {
          yield {
            type: "error",
            error: appError(
              "provider_error",
              "Cartesia sent a message Bulbula does not recognise. This usually means the provider changed its API.",
              { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.cause },
            ),
          };
          continue;
        }

        const message = parsed.message;

        // Audio from a cancelled context is dropped rather than forwarded. Cartesia
        // stops generating promptly, but frames already in flight would otherwise
        // reach the caller after they interrupted — the "agent keeps talking" bug.
        if (message.context_id !== undefined && abandoned.has(message.context_id)) {
          if (message.type === "done") abandoned.delete(message.context_id);
          continue;
        }

        switch (message.type) {
          case "chunk":
            yield {
              type: "audio",
              chunk: {
                data: base64ToBytes(message.data),
                encoding: params.encoding,
                sampleRate: params.sampleRate,
                // Cartesia reports no timeline; the engine stamps outbound audio
                // against the call's own clock, which is what the caller heard.
                timestampMs: 0,
              },
            };
            break;

          case "done":
            yield { type: "done", characterCount };
            characterCount = 0;
            break;

          case "error":
            yield {
              type: "error",
              error: appError(
                "provider_error",
                `Cartesia refused the request: ${message.message ?? message.error_code ?? "no detail given"}`,
                { details: { provider: PROVIDER_ID }, retryable: false },
              ),
            };
            break;

          case "flush_done":
          case "timestamps":
          case "phoneme_timestamps":
            break;
        }
      }
    }

    return ok({
      async speak(text: string): Promise<void> {
        if (text === "") return;
        characterCount += text.length;

        send(
          buildGenerationRequest({
            config: params.config,
            contextId,
            transcript: text,
            encoding: params.encoding,
            sampleRate: params.sampleRate,
            // Every message but the first in an utterance continues the context, so
            // Cartesia intones the whole thing rather than restarting per fragment.
            isContinuation: true,
          }),
        );
        contextStarted = true;
      },

      async flush(): Promise<void> {
        if (!contextStarted) return;
        // Forces synthesis of whatever is buffered, then the context stays open for
        // the `done` that follows. A new context starts on the next turn.
        send({ context_id: contextId, flush: true });
        contextId = newContextId();
        contextStarted = false;
      },

      async cancel(): Promise<void> {
        if (!contextStarted) return;
        // The clean barge-in path: the context is abandoned and the socket stays
        // up, so the next turn pays no handshake.
        abandoned.add(contextId);
        send({ context_id: contextId, cancel: true });
        contextId = newContextId();
        contextStarted = false;
        characterCount = 0;
      },

      events: events(),

      async close(): Promise<void> {
        if (socket.readyState === WebSocket.OPEN) socket.close();
      },
    });
  },

  async listVoices(params: {
    readonly credentials: Credentials;
    readonly signal?: AbortSignal;
  }): Promise<Result<readonly Voice[]>> {
    const endpoint = cartesiaRestEndpoint(params.credentials);
    if (!endpoint.ok) return endpoint;

    const request: ProviderRequestDraft = {
      url: `${endpoint.value.baseUrl}/voices`,
      headers: endpoint.value.headers,
      providerId: PROVIDER_ID,
    };
    if (params.signal !== undefined) request.signal = params.signal;

    const response = await providerFetchJson<unknown>(request);
    if (!response.ok) return response;

    const parsed = voicesResponseSchema.safeParse(response.value);
    if (!parsed.success) {
      return err(
        appError(
          "provider_error",
          "Cartesia returned a voice list Bulbula does not recognise. This usually means the provider changed its API.",
          { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.error },
        ),
      );
    }

    return ok(mapVoices(parsed.data));
  },
};
