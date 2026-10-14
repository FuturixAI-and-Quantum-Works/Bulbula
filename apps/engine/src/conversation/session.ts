import {
  appError,
  err,
  type AgentConfig,
  type AudioProfile,
  type CallStatus,
  type HangupReason,
  type LanguageTag,
  type LiveCallEvent,
  type Result,
  type TransferConfig,
} from "@voxai/core";
import {
  convertAudio,
  durationMsForBytes,
  type AudioChunk,
  type LlmAdapter,
  type MediaEvent,
  type MediaSession,
  type SynthesizerSession,
  type TranscriberSession,
  type TranscriptEvent,
} from "@voxai/providers";
import { log, logError } from "../log.js";
import { appendTurn, type TurnRecord } from "../store/call.js";
import {
  initialBargeInState,
  reduceBargeIn,
  speakDelayMs,
  type BargeInConfig,
  type BargeInEffect,
  type BargeInState,
} from "./barge-in.js";
import {
  initialEndpointingState,
  nextDeadlineMs,
  reduceEndpointing,
  type EndpointingConfig,
  type EndpointingState,
} from "./endpointing.js";
import {
  completeTurnLatency,
  mark,
  noMarks,
  responseTimePercentiles,
  turnLatency,
  type LatencyMarks,
} from "./latency.js";
import {
  buildMessages,
  fillVariables,
  spokenPrefix,
  systemPrompt,
  type Exchange,
} from "./prompt.js";
import { toolsForCall, type CallTool } from "./builtin-tools.js";
import type { CallProviders } from "./providers.js";
import { executeTool, parseToolArguments, toolDefinition, type ToolFetch } from "./tools.js";

/**
 * The conversation loop: one live call, from first audio to final record.
 *
 * ## The shape of the thing
 *
 * Four streams run concurrently for the length of a call — telephony media in, transcriber
 * events, model tokens, synthesised audio — and they are not a pipeline so much as a set of
 * mutually-interrupting processes. The caller can start talking at any point in any of them,
 * and that has to unwind the other three within a couple of hundred milliseconds.
 *
 * Two of those four are long-lived and are consumed by their own pumps, started once:
 * `pumpMedia` and `pumpTranscripts`. The other two are per-turn and live inside
 * `runAgentTurn`, which is cancelled wholesale on barge-in. That split is the central design
 * decision here: a per-turn generation can be abandoned by aborting its signal, whereas the
 * media socket must survive every interruption or the call drops.
 *
 * ## Why the decisions live in pure reducers and the effects live here
 *
 * `barge-in.ts`, `endpointing.ts`, and `latency.ts` own every timing judgement and hold no
 * sockets. This file owns the sockets and makes no judgements. The reason is testability:
 * the decisions are where the bugs are and the effects are where the mocking pain is, so
 * they are kept on opposite sides of a function boundary. Everything in this file that
 * *could* be tested without a network already has been, one module over.
 *
 * ## Ordering that is load-bearing
 *
 * Three places where the sequence matters more than the code suggests, each marked at its
 * site:
 *
 * 1. **Barge-in effects** — stop forwarding, then clear the provider's buffer, then cancel
 *    synthesis. `barge-in.ts` explains why; this file just applies them in the order given.
 * 2. **Turn generation counters** — a turn's generation id is bumped *before* anything is
 *    awaited, so audio from an abandoned turn cannot be written by a callback that was
 *    already in flight.
 * 3. **Transcript writes** — every turn is persisted as it finalises, never buffered to the
 *    end, so a crash mid-call loses at most the turn in progress.
 */

/** How the call ended, and what to record. */
export type SessionOutcome = {
  readonly status: CallStatus;
  readonly hangupReason: HangupReason;
  readonly durationSec: number;
  readonly turnCount: number;
  readonly userInterruptedAgent: number;
  readonly agentInterruptedUser: number;
  readonly medianResponseMs: number;
  readonly p95ResponseMs: number;
  readonly talkToListenRatio: number;
  readonly answeredByVoicemail: boolean;
  /** The number the carrier handed the caller to. Present only when it confirmed. */
  readonly transferredTo?: string;
  readonly errorMessage?: string;
};

/**
 * What the session may ask of the carrier beyond the media stream.
 *
 * Separate from `MediaSession` because these go over the carrier's REST API, which needs
 * credentials and the carrier's call id, neither of which a media socket holds.
 */
export type CallControl = {
  /**
   * Hands the caller to another number. Resolves once the carrier has accepted the
   * request, which is the only confirmation a carrier gives before the stream ends.
   */
  readonly transfer: (params: {
    /** The live call id from the stream's `start` frame, or null if none arrived. */
    readonly providerCallId: string | null;
    readonly to: string;
    readonly mode: TransferConfig["mode"];
  }) => Promise<Result<void>>;
  /** The stream's `start` frame named the live call. */
  readonly mediaStarted: (providerCallId: string) => void;
};

/**
 * Where a transfer stands.
 *
 * `requesting` exists because the carrier ends our media stream the moment it acts on a
 * transfer, which can be before its REST response reaches us. A stream that ends in that
 * window is the transfer taking effect, not the caller hanging up, so it is noted here and
 * judged once the response arrives.
 */
type TransferState =
  | { readonly state: "none" }
  | { readonly state: "requesting"; legEnded: boolean }
  | { readonly state: "transferred"; readonly to: string };

/**
 * Hangup reasons after which the carrier no longer has our leg to hang up. Hanging up anyway
 * would, after a transfer, cut off the caller and the colleague they were handed to.
 */
const carrierAlreadyLetGo: ReadonlySet<HangupReason> = new Set(["caller_hangup", "transferred"]);

/** How long a closing line is given to play before the leg is let go. */
const defaultDrainMs = 2_000;

export type SessionParams = {
  readonly callId: string;
  readonly workspaceId: string;
  readonly direction: "inbound" | "outbound" | "web";
  readonly config: AgentConfig;
  readonly basePrompt: string;
  readonly localizedPrompts: Readonly<Record<string, string>>;
  readonly variables: Readonly<Record<string, string>>;
  /** The workspace tools the agent names. The config's builtins are added to these. */
  readonly tools: readonly CallTool[];
  readonly media: MediaSession;
  /**
   * The media leg's audio format, from the call row's telephony provider rather than the
   * agent's configured one. A browser test call on an agent configured for Twilio carries
   * 16kHz linear16; taking the format from the agent would send 8kHz μ-law into a browser
   * that plays it as noise.
   */
  readonly mediaAudio: AudioProfile;
  readonly providers: CallProviders;
  readonly callControl: CallControl;
  /** Aborted when the process is shutting down or the call must stop now. */
  readonly signal: AbortSignal;
  /** Injected so tools are testable and so a call's own signal reaches them. */
  readonly fetch?: ToolFetch;
  /** How long a farewell or transfer message is given to play. Injected for tests. */
  readonly drainMs?: number;
};

/**
 * A turn's abort controller and generation number.
 *
 * The generation number is what makes cancellation reliable. An `AbortSignal` stops new
 * work but cannot un-schedule a microtask that has already resolved, so a synthesis chunk
 * can arrive *after* the abort and still be written to the caller. Every write checks its
 * generation against the current one, which turns that race into a dropped chunk instead of
 * the agent talking over an interruption.
 */
type Turn = {
  readonly generation: number;
  readonly controller: AbortController;
};

/**
 * Mutable drafts, so optional fields can be assigned one at a time.
 *
 * The only way to leave a property genuinely absent under `exactOptionalPropertyTypes`,
 * where an explicit `undefined` is a different type from a missing key. Same pattern as
 * `appError`'s draft in `@voxai/core`.
 */
type EndpointingConfigDraft = {
  -readonly [Key in keyof EndpointingConfig]: EndpointingConfig[Key];
};
type SessionOutcomeDraft = { -readonly [Key in keyof SessionOutcome]: SessionOutcome[Key] };
type TurnRecordDraft = { -readonly [Key in keyof TurnRecord]: TurnRecord[Key] };

/** One recorded tool invocation, as a turn carries them. */
type RecordedInvocation = NonNullable<TurnRecord["toolCalls"]>[number];

/** A tool call the model asked for, flattened to what the session needs. */
type RequestedToolCall = {
  readonly id: string;
  readonly name: string;
  readonly argumentsJson: string;
};

/** What one pass of generation produced. */
type Generated = {
  readonly marks: LatencyMarks;
  readonly spokenText: string;
  readonly toolCalls: readonly RequestedToolCall[];
};

/**
 * What running a turn's tools produced.
 *
 * `stop` means the turn is over regardless of what the model would have said next — the
 * model ended the call, or asked for a transfer.
 */
type ToolRunResult = {
  readonly invocations: readonly RecordedInvocation[];
  readonly stop: boolean;
};

/**
 * The arguments to `LlmAdapter.generate`, as a draft.
 *
 * Taken off the adapter's own signature rather than restated, so a change to what a
 * generation takes cannot leave this silently dropping a field.
 */
type LlmRequestDraft = {
  -readonly [Key in keyof Parameters<LlmAdapter["generate"]>[0]]: Parameters<
    LlmAdapter["generate"]
  >[0][Key];
};

/** Runs one call to completion. Never throws; every failure becomes an outcome. */
export async function runSession(params: SessionParams): Promise<SessionOutcome> {
  const session = new Session(params);
  return session.run();
}

class Session {
  private readonly params: SessionParams;
  private readonly bargeInConfig: BargeInConfig;
  private readonly endpointingConfig: EndpointingConfig;

  private bargeIn: BargeInState = initialBargeInState();
  private endpointing: EndpointingState = initialEndpointingState();

  private history: Exchange[] = [];
  private responseTimes: number[] = [];

  /** Wall-clock start, so every event timestamp is relative to the call rather than the epoch. */
  private startedAtMs = Date.now();
  private sequence = 0;
  private agentInterruptedUser = 0;
  private answeredByVoicemail = false;

  /** Speech durations, for `talkToListenRatio`. */
  private agentSpeechMs = 0;
  private userSpeechMs = 0;

  private transcriber: TranscriberSession | null = null;
  private synthesizer: SynthesizerSession | null = null;

  private turn: Turn = { generation: 0, controller: new AbortController() };
  /**
   * Whether audio from the current turn may still be forwarded.
   *
   * Set false by the barge-in `stop_forwarding` effect, which must take effect before the
   * provider's buffer is cleared — a chunk written after a clear lands in the freshly
   * emptied buffer and plays over the caller.
   */
  private isForwarding = false;
  /** Numbers marks so each name is unique; an old echo can never pass for the newest. */
  private markSequence = 0;
  /**
   * The newest mark written with no agent audio queued after it, or null.
   *
   * When the carrier echoes this mark, the caller has heard everything the agent queued,
   * and only then is the agent no longer audible. Ending the phase any earlier, when
   * generation finishes, leaves the tail of a reply impossible to interrupt; never ending
   * it after a fixed line makes the caller's next reply count as an interruption.
   */
  private drainMark: string | null = null;
  /**
   * Set when the agent starts an utterance, cleared by its first forwarded chunk.
   *
   * While set, an echoed mark belongs to audio from before this utterance, so it must not
   * end an utterance that has not made a sound yet.
   */
  private isAwaitingAudio = false;

  /**
   * When a turn's first synthesised audio arrived and when it reached the caller.
   *
   * Recorded by the synthesis pump, which is the only place that sees audio, and read when
   * the turn is recorded. Keyed by generation so the greeting's audio, or an abandoned
   * turn's, is never credited to the turn that follows it.
   */
  private firstAudio: {
    readonly generation: number;
    readonly receivedAtMs: number;
    readonly sentAtMs: number;
  } | null = null;

  private language: LanguageTag;
  private hangup: { status: CallStatus; reason: HangupReason; message?: string } | null = null;

  /** Every tool the model is offered: the workspace's, then the config's builtins. */
  private readonly tools: readonly CallTool[];
  /** The carrier's live call id, from the stream's `start` frame. */
  private providerCallId: string | null = null;
  private transfer: TransferState = { state: "none" };

  /** Resolves when the call should stop, whatever the cause. */
  private finished!: () => void;
  private readonly done: Promise<void>;

  private timers = new Set<NodeJS.Timeout>();

  constructor(params: SessionParams) {
    this.params = params;
    this.tools = toolsForCall(params.config, params.tools);
    this.language = params.config.primaryLanguage;

    this.bargeInConfig = {
      interruptionWordCount: params.config.conversation.interruptionWordCount,
      interruptionBackoffMs: params.config.conversation.interruptionBackoffMs,
      discardPreWelcomeUtterance: params.config.conversation.discardPreWelcomeUtterance,
    };

    // Assigned rather than spread conditionally: both end-of-turn fields are genuinely
    // absent on a provider with no end-of-turn model, and `exactOptionalPropertyTypes`
    // treats an explicit `undefined` as a different type from a missing key.
    const endpointing: EndpointingConfigDraft = {
      endpointingMs: params.config.transcriber.endpointingMs,
      incrementalDelayMs: params.config.conversation.incrementalDelayMs,
    };
    if (params.config.transcriber.endOfTurnTimeoutMs !== undefined) {
      endpointing.endOfTurnTimeoutMs = params.config.transcriber.endOfTurnTimeoutMs;
    }
    if (params.config.transcriber.endOfTurnThreshold !== undefined) {
      endpointing.endOfTurnThreshold = params.config.transcriber.endOfTurnThreshold;
    }
    this.endpointingConfig = endpointing;

    this.done = new Promise<void>((resolve) => {
      this.finished = resolve;
    });
  }

  /** Milliseconds since the call's media stream opened. */
  private nowMs(): number {
    return Date.now() - this.startedAtMs;
  }

  private setTimer(delayMs: number, run: () => void): NodeJS.Timeout {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      run();
    }, delayMs);
    this.timers.add(timer);
    return timer;
  }

  private clearTimers(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }

  async run(): Promise<SessionOutcome> {
    const { params } = this;

    // The process is shutting down, or the call was cancelled. Either way this is not a
    // failure of the conversation.
    params.signal.addEventListener(
      "abort",
      () => {
        this.stop("completed", "stopped_by_user");
      },
      { once: true },
    );

    const opened = await this.openProviderSessions();
    if (!opened) {
      await this.teardown();
      return this.outcome();
    }

    // Both pumps run for the life of the call. They are deliberately not awaited here:
    // `this.done` is what decides when the call is over, and awaiting a pump would tie the
    // call's lifetime to whichever stream happened to end first — a transcriber that drops
    // its socket would then end a call the caller is still on.
    void this.pumpMedia();
    void this.pumpTranscripts();

    this.armCallTimers();
    await this.greet();

    await this.done;
    await this.teardown();
    return this.outcome();
  }

  /**
   * Opens the transcriber and synthesizer.
   *
   * Both are opened per call rather than per turn, which `SynthesizerSession` documents:
   * "the connection handshake costs real latency — a couple of hundred milliseconds on some
   * providers — and paying it on every turn is audible."
   */
  private async openProviderSessions(): Promise<boolean> {
    const { params } = this;

    const transcriber = await params.providers.transcriber.adapter.open({
      config: params.config.transcriber,
      credentials: params.providers.transcriber.credentials,
      // The telephony leg's format, not the transcriber's preference: the provider
      // transcodes rather than us. Getting this wrong yields audio that flows and is
      // unintelligible, with nothing raising an error.
      encoding: params.mediaAudio.encoding,
      sampleRate: params.mediaAudio.sampleRate,
      signal: params.signal,
    });

    if (!transcriber.ok) {
      logError("The transcriber could not be opened.", transcriber.error, {
        callId: params.callId,
      });
      this.stop("failed", "provider_failure", transcriber.error.message);
      return false;
    }
    this.transcriber = transcriber.value;

    const synthesizer = await params.providers.synthesizer.adapter.open({
      config: params.config.synthesizer,
      credentials: params.providers.synthesizer.credentials,
      encoding: params.mediaAudio.encoding,
      sampleRate: params.mediaAudio.sampleRate,
      language: params.config.primaryLanguage,
      signal: params.signal,
    });

    if (!synthesizer.ok) {
      logError("The synthesizer could not be opened.", synthesizer.error, {
        callId: params.callId,
      });
      this.stop("failed", "provider_failure", synthesizer.error.message);
      return false;
    }
    this.synthesizer = synthesizer.value;

    // Started after both are open, so a failed handshake does not leave a pump reading a
    // session that will never produce anything.
    void this.pumpSynthesis();
    return true;
  }

  /** `maxDurationSec` and the silence watchdogs. */
  private armCallTimers(): void {
    const { conversation } = this.params.config;

    // A hard ceiling, and "both a cost control and a safety net: a stuck agent in a loop
    // with a voicemail system will otherwise talk until the carrier gives up".
    this.setTimer(conversation.maxDurationSec * 1_000, () => {
      log.info("The call hit its maximum duration.", { callId: this.params.callId });
      this.stop("completed", "max_duration");
    });

    this.armSilenceWatchdog();
  }

  /**
   * Restarts the silence watchdog.
   *
   * Two stages rather than one, because `checkIfUserOnline` exists so we do not hang up on
   * "someone who stepped away": at `userOnlineAfterSec` the agent asks whether they are
   * still there, and only at `hangupAfterSilenceSec` does it give up. Called on every piece
   * of caller audio, so the timers always measure *unbroken* silence.
   */
  private armSilenceWatchdog(): void {
    const { conversation } = this.params.config;

    if (conversation.checkIfUserOnline) {
      this.setTimer(conversation.userOnlineAfterSec * 1_000, () => {
        const message = this.localized(conversation.userOnlineMessage) ?? "Are you still there?";
        void this.speak(message);
      });
    }

    this.setTimer(conversation.hangupAfterSilenceSec * 1_000, () => {
      log.info("The call ended after unbroken silence.", { callId: this.params.callId });
      void this.farewellThenStop("silence_timeout");
    });
  }

  /** Picks the caller's language out of a localized text map. */
  private localized(text: Readonly<Record<string, string>> | undefined): string | undefined {
    if (text === undefined) return undefined;
    const bare = this.language.split("-")[0] ?? this.language;
    return text[this.language] ?? text[bare];
  }

  /**
   * Speaks the welcome message.
   *
   * `welcomeMessageDelayMs` is honoured because "many carriers connect the media path a beat
   * before the callee actually hears anything, so a greeting at 0ms gets its first word
   * clipped."
   */
  private async greet(): Promise<void> {
    const { conversation } = this.params.config;
    const message = fillVariables(conversation.welcomeMessage, this.params.variables);
    if (message.trim() === "") return;

    if (conversation.welcomeMessageDelayMs > 0) {
      await new Promise<void>((resolve) => {
        this.setTimer(conversation.welcomeMessageDelayMs, resolve);
      });
    }
    if (this.hangup !== null) return;

    await this.speak(message, "welcome");
  }

  // ------------------------------------------------------------------ media

  /**
   * Consumes the telephony media stream for the life of the call.
   *
   * Caller audio goes straight to the transcriber, transcoded only if the two disagree on
   * format. Everything else on this stream is a control event.
   */
  private async pumpMedia(): Promise<void> {
    try {
      for await (const event of this.params.media.events) {
        if (this.hangup !== null) break;
        await this.onMediaEvent(event);
      }
    } catch (cause) {
      // A media stream that throws is a dropped call rather than a bug. `disconnected` is
      // the right status: "the transcript is truncated and the recording may be incomplete,
      // which changes how the call should be reported."
      logError(
        "The media stream failed.",
        appError("provider_error", "The media stream ended unexpectedly.", {
          details: { callId: this.params.callId },
          retryable: false,
          cause,
        }),
      );
      this.stop("disconnected", "network_failure");
      return;
    }

    // The stream ended cleanly. For an ordinary hangup this is how we learn about it, since
    // there is no hangup frame in most media protocols.
    if (this.hangup === null) this.onCarrierLegEnded();
  }

  /** The carrier closed our leg: the caller hung up, unless a transfer is taking effect. */
  private onCarrierLegEnded(): void {
    if (this.transfer.state === "requesting") {
      this.transfer.legEnded = true;
      return;
    }
    this.stop("completed", "caller_hangup");
  }

  private async onMediaEvent(event: MediaEvent): Promise<void> {
    switch (event.type) {
      case "start":
        // The `start` frame is when the media path really opened, so the call's clock is
        // rebased here. Timestamps on transcriber events are relative to this, and using
        // process start instead would offset every latency measurement by however long
        // setup took.
        this.startedAtMs = Date.now();
        // Vonage leaves this empty on an outbound call, whose id we already hold.
        if (event.providerCallId !== "") {
          this.providerCallId = event.providerCallId;
          this.params.callControl.mediaStarted(event.providerCallId);
        }
        log.info("The media stream opened.", {
          callId: this.params.callId,
          encoding: event.audio.encoding,
          sampleRate: event.audio.sampleRate,
        });
        return;

      case "audio":
        await this.onCallerAudio(event.chunk);
        return;

      case "dtmf":
        if (this.params.config.conversation.dtmfEnabled) {
          // Fed to the model as a user turn: an IVR digit is the caller telling us
          // something, and the model is what decides what it means.
          this.history.push({ role: "user", text: `[keypad: ${event.digit}]` });
        }
        return;

      case "mark_reached":
        // The only reliable signal that the caller *heard* something, and what ends the
        // agent's speaking phase when it echoes the mark behind the last queued audio. A
        // `clear` also flushes pending marks, so this means "no longer queued" rather than
        // strictly "played" — either way there is no longer audio in flight, which is what
        // the agent phase tracks.
        this.onAgentAudioDrained(event.name);
        return;

      case "stop":
        this.onCarrierLegEnded();
        return;

      case "error":
        logError("The media stream reported an error.", event.error, {
          callId: this.params.callId,
        });
        return;
    }
  }

  private async onCallerAudio(chunk: AudioChunk): Promise<void> {
    const transcriber = this.transcriber;
    if (transcriber === null) return;

    // Silence is measured from caller audio rather than from transcripts, so a caller who
    // is audibly there but unintelligible does not get hung up on.
    this.clearSilenceTimers();
    this.armSilenceWatchdog();

    this.userSpeechMs += durationMsForBytes(
      chunk.data.byteLength,
      chunk.encoding,
      chunk.sampleRate,
    );

    try {
      await transcriber.write(this.toTelephonyFormat(chunk, this.params.mediaAudio));
    } catch (cause) {
      // A transcriber that has gone away must not take the call down with it. The caller is
      // still on the line, and the agent can still speak.
      logError(
        "Caller audio could not be sent to the transcriber.",
        appError("provider_error", "The transcriber stopped accepting audio.", {
          details: { callId: this.params.callId },
          retryable: false,
          cause,
        }),
      );
      this.transcriber = null;
    }
  }

  /**
   * Transcodes a chunk if its format differs from the target.
   *
   * `convertAudio` returns the input untouched when the formats already match, so this is
   * free on the common path — Twilio streams μ-law and Deepgram is told to expect μ-law.
   */
  private toTelephonyFormat(chunk: AudioChunk, to: AudioProfile): AudioChunk {
    if (chunk.encoding === to.encoding && chunk.sampleRate === to.sampleRate) return chunk;
    return {
      data: convertAudio({
        data: chunk.data,
        from: { encoding: chunk.encoding, sampleRate: chunk.sampleRate },
        to,
      }),
      encoding: to.encoding,
      sampleRate: to.sampleRate,
      timestampMs: chunk.timestampMs,
    };
  }

  private clearSilenceTimers(): void {
    // Every timer is cleared and the call-duration ceiling is re-armed below, because the
    // silence timers and the duration ceiling live in the same set. Tracking them
    // separately would mean two sets to keep in sync on every audio frame; re-arming the
    // ceiling from its original deadline keeps it honest.
    const remainingMs = this.params.config.conversation.maxDurationSec * 1_000 - this.nowMs();
    this.clearTimers();
    if (remainingMs > 0) {
      this.setTimer(remainingMs, () => {
        log.info("The call hit its maximum duration.", { callId: this.params.callId });
        this.stop("completed", "max_duration");
      });
    }
  }

  // ------------------------------------------------------------- transcripts

  private async pumpTranscripts(): Promise<void> {
    const transcriber = this.transcriber;
    if (transcriber === null) return;

    try {
      for await (const event of transcriber.events) {
        if (this.hangup !== null) break;
        await this.onTranscriptEvent(event);
      }
    } catch (cause) {
      logError(
        "The transcriber stream failed.",
        appError("provider_error", "The transcriber stream ended unexpectedly.", {
          details: { callId: this.params.callId },
          retryable: false,
          cause,
        }),
      );
    }
  }

  private async onTranscriptEvent(event: TranscriptEvent): Promise<void> {
    if (event.type === "error") {
      logError("The transcriber reported an error.", event.error, {
        callId: this.params.callId,
      });
      return;
    }

    // Barge-in and endpointing both see every event, and in that order. Barge-in first
    // because it is the one with a deadline: stopping the agent talking is worth doing
    // before working out whether the turn has ended.
    this.applyBargeIn(event);
    this.applyEndpointing(event);

    if ((event.type === "partial" || event.type === "final") && event.text.trim() !== "") {
      void this.publish({ event: "user_speech", text: event.text });
    }
  }

  private applyBargeIn(event: Exclude<TranscriptEvent, { type: "error" }>): void {
    // Caller-audio time, not the session clock; see the note on `BargeInEvent`.
    const atMs = event.timestampMs;

    const decision = reduceBargeIn(
      this.bargeInConfig,
      this.bargeIn,
      event.type === "speech_started"
        ? { type: "speech_started", atMs }
        : event.type === "partial"
          ? { type: "partial", text: event.text, atMs }
          : event.type === "final"
            ? { type: "final", text: event.text, atMs }
            : // A `turn_end` is not a barge-in signal: it means the caller *stopped*. Fed
              // through as a no-op event so the reducer stays the only thing that decides.
              { type: "partial", text: "", atMs },
    );

    this.bargeIn = decision.state;
    if (!decision.interrupted) return;

    log.debug("The caller interrupted the agent.", { callId: this.params.callId });
    void this.applyEffects(decision.effects);
  }

  /**
   * Applies barge-in effects in the order the reducer returned them.
   *
   * The order is load-bearing and explained in `barge-in.ts`. This method must not reorder
   * them, batch them, or run them concurrently — `Promise.all` here would let a queued
   * audio write land after the clear.
   */
  private async applyEffects(effects: readonly BargeInEffect[]): Promise<void> {
    // The generation bump happens first and synchronously, before any await. That is what
    // stops a synthesis chunk already in flight from being written to the caller after the
    // interruption: every write checks its generation.
    this.abandonTurn();
    // The interruption already set the phase to idle, and the clear below flushes every
    // pending mark back. Forgetting them here means those echoes change nothing.
    this.drainMark = null;
    this.isAwaitingAudio = false;

    for (const effect of effects) {
      switch (effect) {
        case "stop_forwarding":
          this.isForwarding = false;
          break;

        case "clear_playback":
          // eslint-disable-next-line no-await-in-loop -- the sequence *is* the semantics
          await this.safely("clear buffered audio", () => this.params.media.clear());
          break;

        case "cancel_synthesis":
          // eslint-disable-next-line no-await-in-loop -- see above
          await this.safely("cancel synthesis", async () => {
            await this.synthesizer?.cancel();
          });
          break;
      }
    }
  }

  private applyEndpointing(event: Exclude<TranscriptEvent, { type: "error" }>): void {
    const atMs = event.timestampMs;

    const decision = reduceEndpointing(
      this.endpointingConfig,
      this.endpointing,
      event.type === "speech_started"
        ? { type: "speech_started", atMs }
        : event.type === "partial"
          ? { type: "partial", text: event.text, atMs }
          : event.type === "final"
            ? { type: "final", text: event.text, atMs }
            : event.confidence === undefined
              ? { type: "turn_end", atMs }
              : { type: "turn_end", atMs, confidence: event.confidence },
    );

    this.endpointing = decision.state;

    if (decision.turnEnded) {
      const confidence = event.type === "final" ? event.confidence : undefined;
      void this.onUserTurn(decision.text, atMs, confidence);
      return;
    }

    this.armEndpointingTimer();
  }

  /**
   * Arms one timer for whichever endpointing deadline comes first.
   *
   * One rather than two, because two means two cancellations to get right on every barge-in
   * and a leaked handle per turn when one is forgotten.
   */
  private endpointingTimer: NodeJS.Timeout | null = null;

  private armEndpointingTimer(): void {
    if (this.endpointingTimer !== null) {
      clearTimeout(this.endpointingTimer);
      this.endpointingTimer = null;
    }

    const deadline = nextDeadlineMs(this.endpointing);
    if (deadline === null) return;

    const delay = Math.max(0, deadline - this.nowMs());
    this.endpointingTimer = setTimeout(() => {
      this.endpointingTimer = null;
      const atMs = this.nowMs();
      const decision = reduceEndpointing(this.endpointingConfig, this.endpointing, {
        type: "deadline",
        atMs,
      });
      this.endpointing = decision.state;
      if (decision.turnEnded) void this.onUserTurn(decision.text, atMs, undefined);
    }, delay);
  }

  /** The caller finished a turn. Persist it, then answer. */
  private async onUserTurn(
    text: string,
    endedAtMs: number,
    confidence: number | undefined,
  ): Promise<void> {
    if (text.trim() === "") return;

    this.history.push({ role: "user", text });

    // Written before the agent replies, not after. A crash during generation must still
    // leave the caller's question in the transcript.
    const turn: TurnRecordDraft = {
      callId: this.params.callId,
      sequence: this.sequence,
      role: "user",
      text,
      startMs: Math.max(0, endedAtMs - 1),
      endMs: endedAtMs,
      interrupted: false,
    };
    if (confidence !== undefined) turn.confidence = confidence;
    // Recorded only when the caller switched, so the column stays null on the ordinary
    // single-language call rather than repeating the agent's own primary language.
    if (this.language !== this.params.config.primaryLanguage) turn.language = this.language;
    this.sequence += 1;
    await appendTurn(turn);
    await this.publish({
      event: "turn",
      turn: { sequence: turn.sequence, role: "user", text, interrupted: false },
    });

    if (this.params.config.conversation.voicemailDetection) this.checkVoicemail(text);
    if (this.hangup !== null) return;

    await this.runAgentTurn(endedAtMs);
  }

  /**
   * Decides whether the caller is an answering machine.
   *
   * `voicemailMinWords` exists because "voicemail greetings are long and uninterrupted, so
   * a few words is not enough to tell one from a person saying hello", and the window
   * because a human who monologues at the start of a call is not a machine.
   */
  private checkVoicemail(text: string): void {
    const { conversation } = this.params.config;
    if (this.nowMs() > conversation.voicemailDetectionWindowSec * 1_000) return;

    const words = text.split(/\s+/).filter((word) => word !== "").length;
    if (words < conversation.voicemailMinWords) return;

    // A single uninterrupted utterance this long, this early, with the agent having said
    // only its greeting, is a recording rather than a person.
    if (this.history.filter((entry) => entry.role === "user").length > 1) return;

    log.info("An answering machine was detected.", { callId: this.params.callId });
    this.answeredByVoicemail = true;
    this.stop("completed", "voicemail_detected");
  }

  // -------------------------------------------------------------- agent turn

  /**
   * Generates and speaks one reply.
   *
   * Everything here is per-turn and abandonable. The turn's own `AbortController` is what
   * the model and tool calls are given, so a barge-in stops generation at the provider
   * rather than merely ignoring what comes back.
   */
  private async runAgentTurn(speechEndedAtMs: number): Promise<void> {
    // Honour the interruption backoff before speaking again. Zero lets it answer
    // immediately, "which can produce a rapid back-and-forth where both parties keep
    // cutting each other off".
    const backoff = speakDelayMs(this.bargeIn, this.nowMs());
    if (backoff > 0) {
      await new Promise<void>((resolve) => {
        this.setTimer(backoff, resolve);
      });
      if (this.hangup !== null) return;
    }

    const generation = this.beginTurn();
    let marks = mark(noMarks(), "speechEndedAtMs", speechEndedAtMs);
    marks = mark(marks, "transcriptAtMs", this.nowMs());

    const toolsForModel = this.tools.map(toolDefinition);
    let spokenText = "";
    let requestedTools = false;
    const invocations: RecordedInvocation[] = [];
    const startedAtMs = this.nowMs();

    // A turn can take two passes: one to call tools, one to answer with their results.
    // Bounded rather than looped freely, because a model that keeps calling tools would
    // hold the caller in silence indefinitely.
    for (let pass = 0; pass < 2; pass += 1) {
      if (this.isStale(generation) || this.hangup !== null) return;

      marks = mark(marks, "llmRequestedAtMs", this.nowMs());

      // eslint-disable-next-line no-await-in-loop -- pass two answers with pass one's results
      const generated = await this.generate({
        generation,
        tools: toolsForModel,
        marks,
        alreadySpoken: spokenText,
      });

      if (generated === null) return;
      marks = generated.marks;
      spokenText = generated.spokenText;

      if (generated.toolCalls.length === 0) break;
      requestedTools = true;

      // The assistant turn that requested the tools has to be in history before their
      // results, or the `tool` messages reference a call the model cannot see.
      this.history.push({
        role: "agent",
        text: generated.spokenText,
        interrupted: false,
        toolCalls: generated.toolCalls,
      });

      // eslint-disable-next-line no-await-in-loop -- pass two depends on pass one's results
      const executed = await this.runTools(generated.toolCalls, generation);
      invocations.push(...executed.invocations);
      if (executed.stop || this.isStale(generation) || this.hangup !== null) {
        // eslint-disable-next-line no-await-in-loop -- the turn ends here; nothing follows
        await this.recordAgentTurn({
          text: spokenText,
          startedAtMs,
          marks: this.withFirstAudio(marks, generation),
          interrupted: false,
          toolCalls: invocations,
          alreadyInHistory: true,
        });
        return;
      }
    }

    const interrupted = this.isStale(generation);
    await this.recordAgentTurn({
      text: spokenText,
      startedAtMs,
      marks: this.withFirstAudio(marks, generation),
      interrupted,
      toolCalls: invocations,
      alreadyInHistory: requestedTools,
    });
  }

  /**
   * Streams one model reply into the synthesizer.
   *
   * Text is handed to synthesis as it arrives rather than after generation completes, which
   * is the whole reason `LlmEvent` is a delta stream: "waiting for a complete reply adds its
   * entire generation time to every turn, which on a phone call is the difference between
   * conversational and obviously robotic."
   */
  private async generate(params: {
    readonly generation: number;
    readonly tools: readonly ReturnType<typeof toolDefinition>[];
    readonly marks: LatencyMarks;
    readonly alreadySpoken: string;
  }): Promise<Generated | null> {
    const { providers, config } = this.params;
    let marks = params.marks;
    let text = params.alreadySpoken;
    const toolCalls: RequestedToolCall[] = [];
    let buffered = "";
    let sawFirstToken = false;

    const messages = buildMessages({
      systemPrompt: systemPrompt({
        basePrompt: this.params.basePrompt,
        localizedPrompts: this.params.localizedPrompts,
        language: this.language,
        config,
        variables: this.params.variables,
      }),
      history: this.history,
    });

    // `tools` is assigned only when the agent has some. An empty array is not the same as
    // an absent one: several providers reject `tools: []`, and one of them 400s the whole
    // turn rather than ignoring it.
    const request: LlmRequestDraft = {
      config: config.llm,
      credentials: providers.llm.credentials,
      messages,
      signal: this.turn.controller.signal,
    };
    if (params.tools.length > 0) request.tools = params.tools;

    const stream = providers.llm.adapter.generate(request);

    try {
      for await (const event of stream) {
        if (this.isStale(params.generation) || this.hangup !== null) return null;

        switch (event.type) {
          case "text_delta": {
            if (!sawFirstToken) {
              sawFirstToken = true;
              marks = mark(marks, "firstTokenAtMs", this.nowMs());
              this.beginSpeaking();
            }
            text += event.text;
            buffered += event.text;

            // Buffered to roughly a clause before synthesis starts. `bufferSize` is
            // documented as "the direct tradeoff between latency and prosody. Small buffers
            // start speaking sooner but split sentences into fragments the model cannot
            // intone correctly."
            if (buffered.length >= config.synthesizer.bufferSize) {
              const chunk = buffered;
              buffered = "";
              await this.safely("send text to the synthesizer", async () => {
                await this.synthesizer?.speak(chunk);
              });
            }
            break;
          }

          case "tool_call":
            toolCalls.push({
              id: event.call.id,
              name: event.call.name,
              argumentsJson: event.call.argumentsJson,
            });
            break;

          case "done":
            break;

          case "error":
            logError("The model failed mid-reply.", event.error, {
              callId: this.params.callId,
            });
            // A model failure ends the call rather than retrying: the caller is waiting in
            // silence, and a second attempt doubles that wait for something that usually
            // fails the same way.
            this.stop("completed", "provider_failure", event.error.message);
            return null;
        }
      }
    } catch (cause) {
      logError(
        "The model stream failed.",
        appError("provider_error", "The model stream ended unexpectedly.", {
          details: { callId: this.params.callId },
          retryable: false,
          cause,
        }),
      );
      this.stop("completed", "provider_failure");
      return null;
    }

    // An adapter may end its stream quietly when the turn's signal aborts, rather than
    // yielding anything the loop above could check. Recording that as a finished reply
    // would write an empty agent turn after the call ended.
    if (this.isStale(params.generation) || this.hangup !== null) return null;

    if (buffered !== "") {
      await this.safely("send trailing text to the synthesizer", async () => {
        await this.synthesizer?.speak(buffered);
      });
    }

    // Flush marks the end of the utterance, so the provider synthesises what it is holding
    // rather than waiting for more text. Without it the last clause of every reply is lost.
    await this.safely("flush the synthesizer", async () => {
      await this.synthesizer?.flush();
    });

    return { marks, spokenText: text, toolCalls };
  }

  /** Runs the tools a model asked for, in order. */
  private async runTools(
    calls: readonly RequestedToolCall[],
    generation: number,
  ): Promise<ToolRunResult> {
    const invocations: RecordedInvocation[] = [];

    for (const call of calls) {
      if (this.isStale(generation) || this.hangup !== null) return { invocations, stop: true };

      const tool = this.tools.find((candidate) => candidate.name === call.name);
      if (tool === undefined) {
        // The model invented a tool. Told rather than ignored: silence here makes it retry
        // the same invented call.
        this.history.push({
          role: "tool",
          toolCallId: call.id,
          toolName: call.name,
          content: `There is no tool called ${call.name}.`,
        });
        continue;
      }

      const args = parseToolArguments(call.argumentsJson);
      if (args === null) {
        this.history.push({
          role: "tool",
          toolCallId: call.id,
          toolName: call.name,
          content: "The arguments were not valid JSON. Call the tool again with valid arguments.",
        });
        continue;
      }

      // Spoken before the tool runs, so the caller hears "let me check that" instead of
      // silence. Worth it on anything slow, and `preCallMessage` exists for exactly this.
      if (tool.preCallMessage !== undefined && tool.preCallMessage !== "") {
        // eslint-disable-next-line no-await-in-loop -- must be spoken before its own tool runs
        await this.speak(fillVariables(tool.preCallMessage, this.params.variables));
      }

      // eslint-disable-next-line no-await-in-loop -- tools run in the order the model asked
      const execution = await executeTool({
        tool,
        toolArguments: args,
        config: this.params.config,
        variables: this.params.variables,
        fetch: this.params.fetch ?? defaultFetch,
        signal: this.turn.controller.signal,
      });

      invocations.push(execution.invocation);

      const outcome = execution.outcome;
      switch (outcome.kind) {
        case "result":
          this.history.push({
            role: "tool",
            toolCallId: call.id,
            toolName: call.name,
            content: outcome.content,
          });
          break;

        case "end_call":
          log.info("The model ended the call.", {
            callId: this.params.callId,
            // The reason is the model's own words about the conversation, not caller
            // content, so it is safe and useful to log.
            reason: outcome.reason,
          });
          // eslint-disable-next-line no-await-in-loop -- the farewell must play before hangup
          await this.farewellThenStop("agent_completed");
          return { invocations, stop: true };

        case "transfer": {
          // eslint-disable-next-line no-await-in-loop -- the leg is handed over before anything else runs
          const transferred = await this.transferCall(outcome.transfer);
          if (transferred.ok) return { invocations, stop: true };
          // Recorded as failed, so the transcript does not show a transfer that never happened.
          invocations[invocations.length - 1] = {
            ...execution.invocation,
            errorMessage: transferred.error.message,
          };
          // Told to the model, which answers in its next pass: the caller hears that the
          // transfer did not go through and the conversation carries on.
          this.history.push({
            role: "tool",
            toolCallId: call.id,
            toolName: call.name,
            content: `The transfer failed: ${transferred.error.message} Tell the caller you could not connect them, and keep helping them yourself.`,
          });
          break;
        }

        case "dtmf":
          // No media-level DTMF in `MediaSession`, so this is reported rather than silently
          // dropped. See the contract gaps noted in the module docs.
          this.history.push({
            role: "tool",
            toolCallId: call.id,
            toolName: call.name,
            content: "Sending keypad tones is not supported on this call.",
          });
          break;

        case "switch_language":
          this.language = outcome.language;
          this.history.push({
            role: "tool",
            toolCallId: call.id,
            toolName: call.name,
            content: `Now speaking ${outcome.language}.`,
          });
          break;
      }
    }

    return { invocations, stop: false };
  }

  /**
   * Speaks the caller message, then asks the carrier to hand the caller over.
   *
   * The call ends as `transferred` only once the carrier accepts. Ending it on the model's
   * say-so would record a transfer that never happened and hang up on the caller.
   */
  private async transferCall(transfer: TransferConfig): Promise<Result<void>> {
    await this.speakAndDrain(transfer.callerMessage);
    if (this.hangup !== null) {
      return err(
        appError("invalid_state", "The call ended before the transfer started.", {
          retryable: false,
        }),
      );
    }

    const pending = { state: "requesting" as const, legEnded: false };
    this.transfer = pending;
    const result = await this.params.callControl.transfer({
      providerCallId: this.providerCallId,
      to: transfer.destination,
      mode: transfer.mode,
    });

    if (result.ok) {
      this.transfer = { state: "transferred", to: transfer.destination };
      log.info("The caller was transferred.", { callId: this.params.callId, mode: transfer.mode });
      this.stop("completed", "transferred");
      return result;
    }

    this.transfer = { state: "none" };
    logError("A transfer was refused by the carrier.", result.error, {
      callId: this.params.callId,
    });
    // The stream closed while the request was out and the carrier then refused it: the
    // caller is gone, and that is how the call ended.
    if (pending.legEnded) this.stop("completed", "caller_hangup");
    return result;
  }

  /**
   * Adds the synthesis pump's first-audio instants for this turn, when it has seen any.
   *
   * Absent when the turn ends before its first chunk is forwarded, which leaves the latency
   * incomplete and therefore unrecorded rather than wrong.
   */
  private withFirstAudio(marks: LatencyMarks, generation: number): LatencyMarks {
    const firstAudio = this.firstAudio;
    if (firstAudio?.generation !== generation) return marks;
    return mark(
      mark(marks, "firstAudioAtMs", firstAudio.receivedAtMs),
      "firstAudioSentAtMs",
      firstAudio.sentAtMs,
    );
  }

  /** Records an agent turn, with its latency and any tool calls. */
  private async recordAgentTurn(params: {
    readonly text: string;
    readonly startedAtMs: number;
    readonly marks: LatencyMarks;
    readonly interrupted: boolean;
    readonly toolCalls: NonNullable<TurnRecord["toolCalls"]>[number][];
    readonly alreadyInHistory: boolean;
  }): Promise<void> {
    const endMs = this.nowMs();

    // What the caller actually heard, not what was generated. Telling the model it said
    // something the caller never heard makes it decline to repeat itself — the single most
    // common cause of an agent that appears to ignore a question after an interruption.
    const heard = params.interrupted
      ? spokenPrefix({
          text: params.text,
          spokenMs: endMs - params.startedAtMs,
          speed: this.params.config.synthesizer.speed,
        })
      : params.text;

    if (!params.alreadyInHistory) {
      this.history.push({ role: "agent", text: heard, interrupted: params.interrupted });
    }

    const latency = turnLatency(params.marks);
    const complete = completeTurnLatency(latency);
    if (complete !== null) this.responseTimes.push(complete.totalMs);

    this.agentSpeechMs += Math.max(0, endMs - params.startedAtMs);

    const record: TurnRecordDraft = {
      callId: this.params.callId,
      sequence: this.sequence,
      role: "agent",
      text: heard,
      startMs: params.startedAtMs,
      endMs,
      interrupted: params.interrupted,
    };
    // Only a complete latency record is attached: `transcriptTurnSchema` validates all four
    // stages when `latency` is present, so a turn interrupted before the first token is
    // persisted without it rather than rejected.
    if (complete !== null) record.latency = latency;
    if (params.toolCalls.length > 0) record.toolCalls = params.toolCalls;
    this.sequence += 1;
    await appendTurn(record);
    await this.publish({
      event: "turn",
      turn:
        complete === null
          ? {
              sequence: record.sequence,
              role: "agent",
              text: heard,
              interrupted: params.interrupted,
            }
          : {
              sequence: record.sequence,
              role: "agent",
              text: heard,
              interrupted: params.interrupted,
              latency: complete,
            },
    });
  }

  // ---------------------------------------------------------------- speaking

  /**
   * Speaks a fixed line, outside a model turn.
   *
   * Used for the greeting, the are-you-there prompt, farewells, and `preCallMessage`. Goes
   * through the same synthesizer session so a barge-in cancels it identically.
   */
  private async speak(text: string, phase: "welcome" | "speaking" = "speaking"): Promise<void> {
    if (text.trim() === "" || this.synthesizer === null) return;

    this.beginSpeaking(phase);
    await this.safely("speak", async () => {
      await this.synthesizer?.speak(text);
      await this.synthesizer?.flush();
    });
  }

  private beginSpeaking(phase: "welcome" | "speaking" = "speaking"): void {
    // The agent starting from silence while the caller is still mid-utterance is the agent
    // cutting in: `agentInterruptedUser`, "almost always a sign that endpointing is too
    // aggressive". Only from silence, so the second pass of a tool-using turn is not counted
    // twice, and never for the greeting, which no endpointing decision started.
    if (phase === "speaking" && this.bargeIn.phase === "idle" && this.endpointing.isSpeaking) {
      this.agentInterruptedUser += 1;
    }
    this.isForwarding = true;
    this.isAwaitingAudio = true;
    const decision = reduceBargeIn(this.bargeInConfig, this.bargeIn, {
      type: phase === "welcome" ? "welcome_started" : "agent_started",
      atMs: this.nowMs(),
    });
    this.bargeIn = decision.state;
  }

  private endSpeaking(): void {
    const decision = reduceBargeIn(this.bargeInConfig, this.bargeIn, {
      type: "agent_stopped",
      atMs: this.nowMs(),
    });
    this.bargeIn = decision.state;
  }

  private onAgentAudioDrained(name: string): void {
    log.debug("The caller finished hearing queued audio.", {
      callId: this.params.callId,
      mark: name,
    });
    if (name !== this.drainMark || this.isAwaitingAudio) return;
    this.drainMark = null;
    this.endSpeaking();
  }

  /**
   * Consumes synthesised audio and forwards it to the caller.
   *
   * The forwarding check is what makes barge-in audible rather than theoretical: a chunk
   * that arrives after the interruption is dropped here rather than written into a buffer
   * that was just cleared.
   */
  private async pumpSynthesis(): Promise<void> {
    const synthesizer = this.synthesizer;
    if (synthesizer === null) return;

    try {
      for await (const event of synthesizer.events) {
        if (this.hangup !== null) break;

        if (event.type === "error") {
          logError("The synthesizer reported an error.", event.error, {
            callId: this.params.callId,
          });
          continue;
        }

        if (event.type === "done") {
          // A marker behind the audio just queued, so `mark_reached` tells us when the
          // caller has actually heard it. Named before it is sent, because a carrier echoes
          // a mark at once when nothing is queued.
          this.markSequence += 1;
          const name = `utterance-${this.markSequence}`;
          this.drainMark = name;
          await this.safely("mark the end of an utterance", () => this.params.media.mark(name));
          continue;
        }

        if (!this.isForwarding) continue;

        // Before the write is awaited: an echo that arrives during the write is for audio
        // queued ahead of this chunk, and must not end the utterance this chunk belongs to.
        this.drainMark = null;
        this.isAwaitingAudio = false;

        const generation = this.turn.generation;
        const receivedAtMs = this.nowMs();
        await this.safely("write audio to the caller", () =>
          this.params.media.writeAudio(this.toTelephonyFormat(event.chunk, this.params.mediaAudio)),
        );
        if (this.firstAudio?.generation !== generation) {
          this.firstAudio = { generation, receivedAtMs, sentAtMs: this.nowMs() };
        }
      }
    } catch (cause) {
      logError(
        "The synthesizer stream failed.",
        appError("provider_error", "The synthesizer stream ended unexpectedly.", {
          details: { callId: this.params.callId },
          retryable: false,
          cause,
        }),
      );
    }
  }

  // ------------------------------------------------------------- turn state

  /** Starts a new turn, invalidating anything still in flight from the last one. */
  private beginTurn(): number {
    this.turn.controller.abort();
    const generation = this.turn.generation + 1;
    this.turn = { generation, controller: new AbortController() };
    return generation;
  }

  /**
   * Abandons the current turn.
   *
   * Bumps the generation *before* aborting, and both synchronously. An `AbortSignal` stops
   * new work but cannot un-schedule an already-resolved microtask, so the generation check
   * is what actually prevents a stale chunk reaching the caller.
   */
  private abandonTurn(): void {
    const controller = this.turn.controller;
    this.turn = { generation: this.turn.generation + 1, controller: new AbortController() };
    controller.abort();
  }

  private isStale(generation: number): boolean {
    return this.turn.generation !== generation;
  }

  // ---------------------------------------------------------------- stopping

  /**
   * Speaks the farewell, then ends the call.
   *
   * `farewellMessage` exists "so the call does not end abruptly", which means the audio has
   * to reach the caller before the socket closes. There is no signal for "the caller heard
   * it" that arrives reliably in time, so this waits a bounded moment rather than racing
   * `mark_reached` — a farewell cut off mid-word is worse than a slightly late hangup.
   */
  private async farewellThenStop(reason: HangupReason): Promise<void> {
    await this.speakAndDrain(this.localized(this.params.config.conversation.farewellMessage));
    this.stop("completed", reason);
  }

  /**
   * Speaks a closing line and gives it a bounded moment to play.
   *
   * The wait is a plain timeout rather than one of `this.timers`: caller audio clears that
   * set to re-arm the silence watchdog, and a caller saying "bye" over the farewell would
   * otherwise cancel the wait and leave the call open until its maximum duration.
   */
  private async speakAndDrain(text: string | undefined): Promise<void> {
    if (text === undefined || text.trim() === "" || this.hangup !== null) return;
    await this.speak(text);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, this.params.drainMs ?? defaultDrainMs);
    });
  }

  /**
   * Ends the call.
   *
   * Idempotent: the first cause wins. Several paths can fire at once — the caller hangs up
   * as the duration ceiling fires — and the *first* one is the true reason. Letting a later
   * one overwrite it would report `max_duration` for a call the caller ended.
   */
  private stop(status: CallStatus, reason: HangupReason, message?: string): void {
    if (this.hangup !== null) return;
    this.hangup = message === undefined ? { status, reason } : { status, reason, message };
    this.clearTimers();
    if (this.endpointingTimer !== null) {
      clearTimeout(this.endpointingTimer);
      this.endpointingTimer = null;
    }
    this.finished();
  }

  /**
   * Closes everything, in an order chosen so nothing is billed after the call ends.
   *
   * `close` rather than `finish` on the transcriber: a final transcript is worth nothing on
   * a call that has ended, and an open socket still costs money.
   */
  private async teardown(): Promise<void> {
    this.turn.controller.abort();
    this.clearTimers();

    await this.safely("close the synthesizer", async () => {
      await this.synthesizer?.close();
    });
    await this.safely("close the transcriber", async () => {
      await this.transcriber?.close();
    });

    // Before the hangup, which closes the browser's socket: after it there is nowhere to say
    // why the call ended.
    const hangup = this.hangup ?? { status: "completed" as const, reason: "unknown" as const };
    await this.publish({
      event: "ended",
      ended:
        hangup.message === undefined
          ? { status: hangup.status, hangupReason: hangup.reason }
          : { status: hangup.status, hangupReason: hangup.reason, message: hangup.message },
    });

    // The media session last: closing it is what hangs up on most providers, so it happens
    // after the others have stopped generating anything to send.
    if (this.hangup === null || !carrierAlreadyLetGo.has(this.hangup.reason)) {
      await this.safely("hang up", () => this.params.media.hangup());
    }
    await this.safely("close the media session", () => this.params.media.close());
  }

  /** Shows the caller what is happening, on a media session that has a client to show it. */
  private async publish(event: LiveCallEvent): Promise<void> {
    await this.safely("publish a live call event", async () => {
      await this.params.media.publish?.(event);
    });
  }

  /**
   * Runs a provider call that has no error channel.
   *
   * Every `MediaSession` and `SynthesizerSession` method returns `Promise<void>`, so a
   * rejection has nowhere to go but up — and up is the conversation loop, which would
   * unwind the whole call over a socket that closed a moment early. Logged and swallowed,
   * with the operation named so the log says which one failed.
   */
  private async safely(what: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (cause) {
      log.debug(`Could not ${what}.`, {
        callId: this.params.callId,
        reason: cause instanceof Error ? cause.name : "unknown",
      });
    }
  }

  private outcome(): SessionOutcome {
    const durationMs = this.nowMs();
    const { medianMs, p95Ms } = responseTimePercentiles(this.responseTimes);
    const hangup = this.hangup ?? { status: "completed" as const, reason: "unknown" as const };

    log.info("The call ended.", {
      callId: this.params.callId,
      status: hangup.status,
      hangupReason: hangup.reason,
      durationSec: Math.round(durationMs / 1_000),
      turns: this.sequence,
    });

    const outcome: SessionOutcomeDraft = {
      status: hangup.status,
      hangupReason: hangup.reason,
      durationSec: Math.round(durationMs / 1_000),
      turnCount: this.sequence,
      userInterruptedAgent: this.bargeIn.interruptionCount,
      agentInterruptedUser: this.agentInterruptedUser,
      medianResponseMs: medianMs,
      p95ResponseMs: p95Ms,
      // Guarded against a zero denominator: a caller who never spoke would otherwise
      // produce Infinity, which fails the numeric column on write.
      talkToListenRatio: this.userSpeechMs === 0 ? 0 : this.agentSpeechMs / this.userSpeechMs,
      answeredByVoicemail: this.answeredByVoicemail,
    };
    if (hangup.message !== undefined) outcome.errorMessage = hangup.message;
    if (this.transfer.state === "transferred") outcome.transferredTo = this.transfer.to;

    return outcome;
  }
}

/**
 * The real `fetch`, adapted to the narrow shape `executeTool` takes.
 *
 * Wrapped rather than passed directly so the tool path depends on four members instead of
 * the whole `Response` type, which is what lets a test fake it without implementing
 * `RequestInit`.
 */
const defaultFetch: ToolFetch = async (url, init) => {
  // Assigned rather than spread conditionally: a GET has no body, and `fetch` on some
  // runtimes treats a present-but-undefined `body` differently from an absent one.
  const request: RequestInit = {
    method: init.method,
    headers: { ...init.headers },
    signal: init.signal,
  };
  if (init.body !== undefined) request.body = init.body;

  const response = await fetch(url, request);
  return {
    ok: response.ok,
    status: response.status,
    text: () => response.text(),
  };
};
