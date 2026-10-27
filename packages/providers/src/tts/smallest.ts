import {
  appError,
  err,
  ok,
  type AudioEncoding,
  type LanguageTag,
  type Result,
  type SynthesizerConfig,
} from "@voxai/core";
import { base64ToBytes, createStreamConverter } from "../audio";
import {
  openSocketWithHeaders,
  providerFetchJson,
  requireCredential,
  socketMessages,
  socketOpen,
  type ProviderRequest,
} from "../http";
import { endpointProbe, type CredentialProbe, type RestEndpoint } from "../probe";
import { primaryLanguage } from "../stt/events";
import type {
  Credentials,
  SynthesisEvent,
  SynthesizerAdapter,
  SynthesizerSession,
  Voice,
} from "../types";
import { z } from "zod";

/**
 * Smallest Lightning streaming synthesis over WebSocket.
 *
 * Checked against
 * https://docs.smallest.ai/waves/v-4-0-0/api-reference/api-reference/text-to-speech/tts.md
 * on 2026-10-14. Each utterance is one `context_id`: fragments go with `continue: true`
 * and the utterance ends with `context_close`.
 *
 * **Barge-in reconnects.** There is no cancel message, and the server's frames carry
 * no `context_id`, so late audio from an abandoned utterance cannot be told apart from
 * the next one's on the same socket. `cancel` therefore closes the socket and opens a
 * fresh one straight away, while the caller is still talking, and frames still queued
 * from the old socket are dropped.
 *
 * **Audio is requested as PCM and transcoded here.** The WebSocket reference defines no
 * `output_format`, and its examples return 16-bit PCM at the requested `sample_rate`.
 * A μ-law leg is converted locally rather than trusting an undocumented field, since
 * PCM labelled as μ-law plays as noise with no error anywhere.
 */

const PROVIDER_ID = "smallest";
const WS_URL = "wss://api.smallest.ai/waves/v1/tts/live";
const REST_BASE = "https://api.smallest.ai/waves/v1";

/** The server's ceiling on idle seconds before it closes the socket. */
const IDLE_TIMEOUT_SECONDS = 180;

const SUPPORTED_SAMPLE_RATES: ReadonlySet<number> = new Set([8000, 16000, 24000, 44100]);

/** The rate to request: the leg's own when Smallest serves it, else 24kHz to convert down. */
export function smallestSampleRate(sampleRate: number): number {
  return SUPPORTED_SAMPLE_RATES.has(sampleRate) ? sampleRate : 24000;
}

// -------------------------------------------------------------- wire schemas

const serverMessageSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("chunk"), data: z.object({ audio: z.string() }) }),
  z.object({ status: z.literal("word_timestamp") }),
  z.object({ status: z.literal("complete") }),
  z.object({
    status: z.literal("error"),
    message: z.string().optional(),
    error_code: z.string().optional(),
  }),
]);

export type SmallestServerMessage = z.infer<typeof serverMessageSchema>;

export type ParsedMessage =
  | { readonly kind: "message"; readonly message: SmallestServerMessage }
  | { readonly kind: "ignore" }
  | { readonly kind: "malformed"; readonly cause: unknown };

const modelledStatuses: ReadonlySet<string> = new Set([
  "chunk",
  "word_timestamp",
  "complete",
  "error",
]);
const discriminantSchema = z.object({ status: z.string() });

/**
 * Parses one server frame. A frame with no `status`, such as `{"type":"pong"}`, or an
 * unmodelled status is ignored; a modelled status in the wrong shape is malformed.
 */
export function parseServerMessage(raw: string): ParsedMessage {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    return { kind: "malformed", cause };
  }

  const discriminant = discriminantSchema.safeParse(json);
  if (!discriminant.success || !modelledStatuses.has(discriminant.data.status)) {
    return { kind: "ignore" };
  }

  const parsed = serverMessageSchema.safeParse(json);
  if (!parsed.success) return { kind: "malformed", cause: parsed.error };
  return { kind: "message", message: parsed.data };
}

// ------------------------------------------------------- outbound wire types

type SpeakMessage = {
  readonly text: string;
  readonly voice_id: string;
  readonly model: string;
  readonly sample_rate: number;
  readonly speed: number;
  readonly context_id: string;
  readonly continue: true;
  readonly language?: string;
};

type SpeakMessageDraft = { -readonly [Key in keyof SpeakMessage]: SpeakMessage[Key] };

/**
 * Ends an utterance, speaking whatever the context still buffers.
 *
 * `continue: true` even here, because the server closes the socket after a request
 * that does not continue, and the socket is meant to outlive the utterance.
 */
type CloseContextMessage = {
  readonly context_id: string;
  readonly context_close: true;
  readonly continue: true;
};

type ClientMessage = SpeakMessage | CloseContextMessage;

export function buildSpeakMessage(params: {
  readonly config: SynthesizerConfig;
  readonly contextId: string;
  readonly text: string;
  readonly sampleRate: number;
  readonly language: LanguageTag | undefined;
}): SpeakMessage {
  const { config } = params;
  const message: SpeakMessageDraft = {
    text: params.text,
    voice_id: config.voiceId,
    model: config.model,
    sample_rate: params.sampleRate,
    speed: config.speed,
    context_id: params.contextId,
    continue: true,
  };
  // Absent rather than defaulted, so Smallest's own default applies to an agent with
  // no language set.
  if (params.language !== undefined) message.language = primaryLanguage(params.language);
  return message;
}

export function buildCloseContextMessage(contextId: string): CloseContextMessage {
  return { context_id: contextId, context_close: true, continue: true };
}

// ------------------------------------------------------------------- voices

const voiceSchema = z.object({
  voiceId: z.string(),
  displayName: z.string(),
  tags: z
    .object({
      language: z.array(z.string()).nullish(),
      gender: z.string().nullish(),
    })
    .nullish(),
});

const voicesResponseSchema = z.object({ voices: z.array(voiceSchema).nullish() });

export type SmallestVoicesResponse = z.infer<typeof voicesResponseSchema>;

/** The voice pools, in the path's hyphenated spelling. Pro voices are listed separately. */
const VOICE_POOLS = ["lightning-v3.1", "lightning-v3.1-pro"] as const;

type VoiceDraft = { -readonly [Key in keyof Voice]: Voice[Key] };

/** Maps the pools' voice lists onto ours, keeping the first of any id listed twice. */
export function mapVoices(responses: readonly SmallestVoicesResponse[]): readonly Voice[] {
  const byId = new Map<string, Voice>();
  for (const entry of responses.flatMap((response) => response.voices ?? [])) {
    if (byId.has(entry.voiceId)) continue;
    const voice: VoiceDraft = { id: entry.voiceId, name: entry.displayName };
    const gender = entry.tags?.gender;
    if (gender === "male" || gender === "female") voice.gender = gender;
    const languages = entry.tags?.language;
    if (languages !== null && languages !== undefined && languages.length > 0) {
      voice.languages = languages;
    }
    byId.set(entry.voiceId, voice);
  }
  return [...byId.values()];
}

/** A `ProviderRequest` under construction, so `signal` can be left absent. */
type ProviderRequestDraft = { -readonly [Key in keyof ProviderRequest]: ProviderRequest[Key] };

/**
 * Smallest's REST base URL and the header that authenticates against it.
 *
 * The one implementation of Smallest's REST auth, shared by `listVoices` and the
 * credential probe.
 */
export function smallestRestEndpoint(credentials: Credentials): Result<RestEndpoint> {
  const apiKey = requireCredential(credentials, PROVIDER_ID, "apiKey");
  if (!apiKey.ok) return apiKey;
  return ok({ baseUrl: REST_BASE, headers: { Authorization: `Bearer ${apiKey.value}` } });
}

/** Smallest, for both Pulse and Lightning: the voice list is free and needs the key. */
export const smallestCredentialProbe: CredentialProbe = endpointProbe({
  providerId: PROVIDER_ID,
  endpoint: smallestRestEndpoint,
  path: `/${VOICE_POOLS[0]}/get_voices`,
});

async function fetchVoicePool(params: {
  readonly pool: (typeof VOICE_POOLS)[number];
  readonly endpoint: RestEndpoint;
  readonly signal: AbortSignal | undefined;
}): Promise<Result<SmallestVoicesResponse>> {
  const request: ProviderRequestDraft = {
    url: `${params.endpoint.baseUrl}/${params.pool}/get_voices`,
    headers: params.endpoint.headers,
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
        "Smallest returned a voice list Bulbula does not recognise. This usually means the provider changed its API.",
        { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.error },
      ),
    );
  }
  return ok(parsed.data);
}

// ------------------------------------------------------------------ session

/** A fresh context id per utterance. UUIDs fit Smallest's `[a-zA-Z0-9_.-]` pattern. */
function newContextId(): string {
  return crypto.randomUUID();
}

type Connection = {
  readonly socket: WebSocket;
  readonly frames: AsyncIterable<string | ArrayBuffer>;
};

function sendOn(socket: WebSocket, payload: ClientMessage): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
}

export const smallestSynthesizerAdapter: SynthesizerAdapter = {
  providerId: PROVIDER_ID,

  async open(params: {
    readonly config: SynthesizerConfig;
    readonly credentials: Credentials;
    readonly encoding: AudioEncoding;
    readonly sampleRate: number;
    readonly language?: LanguageTag;
    readonly signal: AbortSignal;
  }): Promise<Result<SynthesizerSession>> {
    const apiKey = requireCredential(params.credentials, PROVIDER_ID, "apiKey");
    if (!apiKey.ok) return apiKey;

    if (params.config.voiceId === "") {
      return err(
        appError(
          "invalid_input",
          "This agent has no Smallest voice selected. Pick one in the agent's Voice settings.",
          { details: { provider: PROVIDER_ID }, retryable: false },
        ),
      );
    }

    const requestRate = smallestSampleRate(params.sampleRate);
    const authorization = `Bearer ${apiKey.value}`;

    let closed = false;

    const ended = () =>
      err(
        appError("provider_error", "The call ended before Smallest connected.", {
          details: { provider: PROVIDER_ID },
          retryable: false,
        }),
      );

    async function connect(): Promise<Result<Connection>> {
      if (closed) return ended();
      const socket = openSocketWithHeaders(`${WS_URL}?timeout=${IDLE_TIMEOUT_SECONDS}`, {
        Authorization: authorization,
      });
      socket.binaryType = "arraybuffer";
      const opened = await socketOpen(socket, PROVIDER_ID);
      if (!opened.ok) return opened;
      // `socketMessages` only hears an abort that happens after it subscribes, so a
      // session that ended during the handshake closes the socket here.
      if (closed || params.signal.aborted) {
        socket.close();
        return ended();
      }
      return ok({ socket, frames: socketMessages(socket, params.signal) });
    }

    const first = await connect();
    if (!first.ok) return first;

    /** The newest connection. Kept after the server closes it, so its last frames are read. */
    let connection: Promise<Result<Connection>> = Promise.resolve(first);
    /** Connections `cancel` walked away from, whose queued frames must not be forwarded. */
    const abandoned = new WeakSet<Promise<Result<Connection>>>();
    let contextId = newContextId();
    let contextStarted = false;
    let charactersSinceDone = 0;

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

    /** An open connection to send on, reconnecting if the server hung up or a connect failed. */
    const currentConnection = async (): Promise<Result<Connection>> => {
      const pending = connection;
      const settled = await pending;
      if (connection !== pending) return currentConnection();
      if (settled.ok && settled.value.socket.readyState === WebSocket.OPEN) return settled;
      return use(connect());
    };

    const send = async (payload: ClientMessage): Promise<void> => {
      const current = await currentConnection();
      // A failed connection is reported once, by the event loop.
      if (current.ok) sendOn(current.value.socket, payload);
    };

    const newConverter = () =>
      createStreamConverter(
        { encoding: "linear16", sampleRate: requestRate },
        { encoding: params.encoding, sampleRate: params.sampleRate },
      );
    /** One per socket and per segment, so a held byte never joins unrelated audio. */
    let convert = newConverter();

    function toEvent(message: SmallestServerMessage): SynthesisEvent | undefined {
      switch (message.status) {
        case "chunk": {
          const data = convert(base64ToBytes(message.data.audio));
          if (data.length === 0) return undefined;
          return {
            type: "audio",
            chunk: {
              data,
              encoding: params.encoding,
              sampleRate: params.sampleRate,
              // No timeline from Smallest; the engine stamps against the call's clock.
              timestampMs: 0,
            },
          };
        }

        case "complete": {
          // One `complete` per released segment, so an utterance can produce several.
          // Each reports the characters since the last, which keeps the sum exact.
          const characterCount = charactersSinceDone;
          charactersSinceDone = 0;
          convert = newConverter();
          return { type: "done", characterCount };
        }

        case "error":
          return {
            type: "error",
            error: appError(
              "provider_error",
              `Smallest refused the request: ${message.message ?? message.error_code ?? "no detail given"}`,
              { details: { provider: PROVIDER_ID }, retryable: false },
            ),
          };

        case "word_timestamp":
          return undefined;
      }
    }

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
          yield { type: "error", error: current.error };
          continue;
        }
        convert = newConverter();

        for await (const raw of current.value.frames) {
          // Queued frames of a socket `cancel` abandoned: the interrupted utterance.
          if (abandoned.has(pending)) continue;
          if (raw instanceof ArrayBuffer) continue;

          const parsed = parseServerMessage(raw);
          if (parsed.kind === "ignore") continue;
          if (parsed.kind === "malformed") {
            yield {
              type: "error",
              error: appError(
                "provider_error",
                "Smallest sent a message Bulbula does not recognise. This usually means the provider changed its API.",
                { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.cause },
              ),
            };
            continue;
          }
          const event = toEvent(parsed.message);
          if (event !== undefined) yield event;
        }
      }
    }

    return ok({
      async speak(text: string): Promise<void> {
        if (text === "") return;
        charactersSinceDone += text.length;
        contextStarted = true;
        await send(
          buildSpeakMessage({
            config: params.config,
            contextId,
            text,
            sampleRate: requestRate,
            language: params.language,
          }),
        );
      },

      async flush(): Promise<void> {
        if (!contextStarted) return;
        const ending = contextId;
        contextId = newContextId();
        contextStarted = false;
        await send(buildCloseContextMessage(ending));
      },

      async cancel(): Promise<void> {
        const interrupted = connection;
        const interruptedContext = contextId;
        contextId = newContextId();
        contextStarted = false;
        charactersSinceDone = 0;
        // Marked and replaced before anything is awaited, so the event loop drops the
        // old socket's frames from this moment, and the handshake overlaps the caller's
        // speech.
        abandoned.add(interrupted);
        use(connect());

        const previous = await interrupted;
        if (!previous.ok) return;
        sendOn(previous.value.socket, buildCloseContextMessage(interruptedContext));
        previous.value.socket.close();
      },

      events: events(),

      async close(): Promise<void> {
        closed = true;
        notify();
        const settled = await connection;
        if (settled.ok) settled.value.socket.close();
      },
    });
  },

  async listVoices(params: {
    readonly credentials: Credentials;
    readonly signal?: AbortSignal;
  }): Promise<Result<readonly Voice[]>> {
    const endpoint = smallestRestEndpoint(params.credentials);
    if (!endpoint.ok) return endpoint;

    const results = await Promise.all(
      VOICE_POOLS.map((pool) =>
        fetchVoicePool({ pool, endpoint: endpoint.value, signal: params.signal }),
      ),
    );
    const listed = results.flatMap((result) => (result.ok ? [result.value] : []));
    // One pool failing (an account without Pro access, say) still leaves a usable list.
    const [firstFailure] = results.flatMap((result) => (result.ok ? [] : [result]));
    if (listed.length === 0 && firstFailure !== undefined) return firstFailure;
    return ok(mapVoices(listed));
  },
};
