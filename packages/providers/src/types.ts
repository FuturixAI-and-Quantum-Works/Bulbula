import type {
  AppError,
  AudioEncoding,
  JsonValue,
  LanguageTag,
  LlmConfig,
  Result,
  SynthesizerConfig,
  TranscriberConfig,
} from "@voxai/core";

/**
 * The contracts every provider adapter implements.
 *
 * ## Why these interfaces are shaped the way they are
 *
 * A voice call is a pipeline where every stage is streaming and every stage can
 * fail mid-sentence. That forces two decisions that a request/response API would
 * not need:
 *
 * **Everything is an async iterable, not a callback.** A callback API for
 * transcription looks simpler until you need backpressure — and you do, because a
 * caller can talk faster than a model generates. An async iterable gives
 * backpressure for free (the producer waits at `yield`), makes cancellation a
 * `break` rather than a deregistration protocol, and turns "the stream ended" into
 * the ordinary end of a `for await` loop instead of a separate terminal callback
 * that some providers forget to send.
 *
 * **Failures mid-stream are values, not exceptions.** An adapter that throws
 * halfway through a call unwinds the whole pipeline, and the engine cannot tell a
 * recoverable provider hiccup from a bug in our own code. So a stream yields
 * events, one variant of which is an error, and the engine decides whether to
 * retry, fall back, or end the call. `@voxai/core`'s `Result` covers the
 * one-shot operations; the streams carry their errors as events.
 *
 * ## What an adapter is responsible for, and what it is not
 *
 * An adapter owns exactly one thing: translating between a provider's wire
 * protocol and these types. It does not own retry policy, credential storage,
 * cost accounting, or any decision about the conversation. Those belong to the
 * engine, which can see the whole call; an adapter that retries on its own turns
 * one slow turn into two and has no idea the caller already hung up.
 *
 * Every adapter must, without exception:
 * - stop all network activity when its `AbortSignal` fires, because a call that
 *   ended must not keep billing a provider
 * - never log a credential, not even truncated
 * - report the model and provider on every event that costs money, so usage can be
 *   attributed without the engine tracking it separately
 */

// ------------------------------------------------------------------- audio

/**
 * A chunk of PCM audio, in the encoding the telephony leg negotiated.
 *
 * `encoding` and `sampleRate` travel with every chunk rather than being fixed once
 * at stream open. Twilio streams 8kHz μ-law and Plivo streams 8kHz linear16, and
 * an agent can be transferred between legs mid-call, so a chunk that carries its
 * own format is the only version that cannot be silently misinterpreted. Passing
 * μ-law to a decoder expecting linear16 produces audio that is technically flowing
 * and completely unintelligible, with nothing raising an error.
 */
export type AudioChunk = {
  readonly data: Uint8Array;
  readonly encoding: AudioEncoding;
  readonly sampleRate: number;
  /**
   * Milliseconds since the call's media stream opened. Used to align the
   * transcript with the recording, and to measure the latency the caller
   * experienced rather than the latency we spent.
   */
  readonly timestampMs: number;
};

// -------------------------------------------------------------- credentials

/**
 * A provider's resolved credentials, keyed by the `CredentialField.key` values in
 * the registry.
 *
 * Decrypted by the caller, so an adapter never touches ciphertext or the key that
 * would decrypt it. A plain record rather than a typed-per-provider shape because
 * the registry is data: adding a provider must not require a new type here.
 * Adapters validate what they need on construction and fail fast with
 * `credential_missing`, which tells the user to reconnect the provider rather than
 * to retry.
 */
export type Credentials = Readonly<Record<string, string>>;

// ------------------------------------------------------- speech recognition

/**
 * Something the transcriber observed.
 *
 * `partial` transcripts matter as much as final ones: they are how the engine
 * detects that the caller has started talking over the agent, which has to happen
 * within a couple of hundred milliseconds to feel like a real interruption. Waiting
 * for a final transcript to detect speech makes barge-in unusable.
 */
export type TranscriptEvent =
  | {
      readonly type: "partial";
      readonly text: string;
      /** 0 to 1, where the provider reports it. */
      readonly confidence?: number;
      readonly timestampMs: number;
    }
  | {
      readonly type: "final";
      readonly text: string;
      readonly confidence?: number;
      /** Detected language, on a provider doing its own detection. */
      readonly language?: string;
      readonly timestampMs: number;
      /** Milliseconds of audio this transcript covers, for usage accounting. */
      readonly audioDurationMs: number;
    }
  /**
   * The caller started speaking. Separate from `partial` because some providers
   * signal speech onset before they have any text, and that signal is the earliest
   * possible moment to stop the agent talking.
   */
  | { readonly type: "speech_started"; readonly timestampMs: number }
  /**
   * The provider believes the turn is complete. Only emitted by providers with
   * their own end-of-turn model; otherwise the engine's silence timer decides.
   */
  | {
      readonly type: "turn_end";
      readonly timestampMs: number;
      /** The provider's confidence that the sentence sounded finished. */
      readonly confidence?: number;
    }
  | { readonly type: "error"; readonly error: AppError };

/**
 * A live transcription session.
 *
 * The audio sink and the event source are separate members rather than one duplex
 * object, because they are driven by different halves of the engine: telephony
 * pushes audio in, and the conversation loop pulls events out. Modelling it as a
 * single stream would force one of them to poll.
 */
export type TranscriberSession = {
  /**
   * Sends caller audio to the provider. Resolves once the chunk is handed off, not
   * once it is transcribed.
   */
  readonly write: (chunk: AudioChunk) => Promise<void>;
  /**
   * Signals that no more audio is coming, so the provider flushes its final
   * transcript. Without this the last few words of a call are routinely lost, since
   * most providers hold a buffer waiting for more audio.
   */
  readonly finish: () => Promise<void>;
  /** The event stream. Ends when the session closes, for any reason. */
  readonly events: AsyncIterable<TranscriptEvent>;
  /**
   * Tears the session down immediately, without flushing. For a call that has
   * already ended, where a final transcript is worth nothing and an open socket
   * still costs money.
   */
  readonly close: () => Promise<void>;
};

export type TranscriberAdapter = {
  readonly providerId: string;
  /**
   * Opens a session. The returned `Result` covers failures that happen before any
   * audio flows — a bad key, an unsupported model — because those are worth
   * surfacing to the user as configuration problems rather than as call failures.
   */
  readonly open: (params: {
    readonly config: TranscriberConfig;
    readonly credentials: Credentials;
    /** Format of the audio that will be written, from the telephony leg. */
    readonly encoding: AudioEncoding;
    readonly sampleRate: number;
    readonly signal: AbortSignal;
  }) => Promise<Result<TranscriberSession>>;
};

// ------------------------------------------------------------ language model

/** One message in the conversation, as the model sees it. */
export type LlmMessage =
  | { readonly role: "system"; readonly content: string }
  | { readonly role: "user"; readonly content: string }
  | {
      readonly role: "assistant";
      readonly content: string;
      readonly toolCalls?: readonly LlmToolCall[];
    }
  | {
      readonly role: "tool";
      readonly toolCallId: string;
      readonly toolName: string;
      /** Serialised result. Providers differ on shape, so adapters send a string. */
      readonly content: string;
    };

export type LlmToolCall = {
  readonly id: string;
  readonly name: string;
  /**
   * Raw JSON text, not a parsed object. Models emit malformed JSON often enough
   * that parsing belongs where the failure can be handled — the engine can ask the
   * model to try again, whereas an adapter can only throw.
   */
  readonly argumentsJson: string;
};

/** A tool offered to the model, in the shape every provider's function calling expects. */
export type LlmToolDefinition = {
  readonly name: string;
  readonly description: string;
  /**
   * JSON Schema for the parameters, as `JsonValue` rather than `unknown`.
   *
   * `unknown` would hand every adapter a value it has to re-narrow before it can
   * serialise it. This comes from `toolSchema`'s already-validated
   * `jsonSchemaObjectSchema`, so the contract is established at the boundary and
   * the adapters can just serialise it.
   */
  readonly parameters: Readonly<Record<string, JsonValue>>;
};

/**
 * A token, a tool call, or the end of a reply.
 *
 * Deltas rather than whole messages because synthesis starts before generation
 * finishes. Waiting for a complete reply adds its entire generation time to every
 * turn, which on a phone call is the difference between conversational and
 * obviously robotic.
 */
export type LlmEvent =
  | { readonly type: "text_delta"; readonly text: string }
  /**
   * A complete tool call. Not streamed as deltas: partial arguments are unusable,
   * and every provider buffers them internally anyway.
   */
  | { readonly type: "tool_call"; readonly call: LlmToolCall }
  | {
      readonly type: "done";
      /** Why generation stopped. `length` means `maxTokens` truncated the reply. */
      readonly reason: "stop" | "length" | "tool_calls" | "content_filter";
      readonly usage?: LlmUsage;
    }
  | { readonly type: "error"; readonly error: AppError };

export type LlmUsage = {
  readonly promptTokens: number;
  readonly completionTokens: number;
  /**
   * Prompt tokens served from the provider's cache, where reported. Worth tracking
   * separately: a voice agent resends a long system prompt on every turn, so cache
   * hits are most of the cost difference between a cheap agent and an expensive one.
   */
  readonly cachedPromptTokens?: number;
};

export type LlmAdapter = {
  readonly providerId: string;
  readonly generate: (params: {
    readonly config: LlmConfig;
    readonly credentials: Credentials;
    readonly messages: readonly LlmMessage[];
    readonly tools?: readonly LlmToolDefinition[];
    readonly signal: AbortSignal;
  }) => AsyncIterable<LlmEvent>;
};

// ---------------------------------------------------------------- synthesis

export type SynthesisEvent =
  | { readonly type: "audio"; readonly chunk: AudioChunk }
  | {
      readonly type: "done";
      /** Characters synthesised, which is how every TTS provider bills. */
      readonly characterCount: number;
    }
  | { readonly type: "error"; readonly error: AppError };

/**
 * A synthesis session that stays open across turns.
 *
 * Open per call rather than per utterance because the connection handshake costs
 * real latency — a couple of hundred milliseconds on some providers — and paying
 * it on every turn is audible. The session also lets `cancel()` stop audio
 * mid-word, which is what barge-in requires: when the caller interrupts, whatever
 * the agent was saying has to stop immediately, and audio already queued at the
 * provider has to be abandoned rather than played out.
 */
export type SynthesizerSession = {
  /**
   * Queues text for synthesis. Text is streamed in as the model generates it, so
   * this is called many times per turn with fragments.
   */
  readonly speak: (text: string) => Promise<void>;
  /** Marks the end of an utterance, so the provider flushes any buffered text. */
  readonly flush: () => Promise<void>;
  /**
   * Abandons everything queued and stops the current utterance. The barge-in path.
   * Audio already sent to the caller cannot be recalled, so the engine also stops
   * forwarding, but this stops the provider generating more.
   */
  readonly cancel: () => Promise<void>;
  readonly events: AsyncIterable<SynthesisEvent>;
  readonly close: () => Promise<void>;
};

export type SynthesizerAdapter = {
  readonly providerId: string;
  readonly open: (params: {
    readonly config: SynthesizerConfig;
    readonly credentials: Credentials;
    /** Format the telephony leg needs, so the provider transcodes rather than us. */
    readonly encoding: AudioEncoding;
    readonly sampleRate: number;
    /**
     * The agent's primary language. Some providers refuse to synthesise without a
     * language code, and others pronounce better with one than by guessing from text.
     */
    readonly language?: LanguageTag;
    readonly signal: AbortSignal;
  }) => Promise<Result<SynthesizerSession>>;
  /**
   * The provider's available voices, for the agent builder's voice picker.
   *
   * Separate from `open` because it needs no call context, and the UI calls it
   * while nobody is on a call.
   */
  readonly listVoices: (params: {
    readonly credentials: Credentials;
    readonly signal?: AbortSignal;
  }) => Promise<Result<readonly Voice[]>>;
};

export type Voice = {
  readonly id: string;
  readonly name: string;
  /** BCP 47 tags the voice is trained for, where the provider says. */
  readonly languages?: readonly string[];
  readonly gender?: "male" | "female" | "neutral";
  /** A sample the UI can play, so a user hears the voice before choosing it. */
  readonly previewUrl?: string;
};
