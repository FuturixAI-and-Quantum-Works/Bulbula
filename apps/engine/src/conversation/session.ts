import {
  appError,
  err,
  fillVariables,
  type AgentConfig,
  type AppError,
  type CallUsage,
  type CampaignBrief,
  type AudioProfile,
  type CallStatus,
  type HangupReason,
  type LanguageTag,
  type LiveCallEvent,
  type Result,
  type TranscriberConfig,
  type TransferConfig,
} from "@voxai/core";
import {
  durationMsForBytes,
  guardedMcpTransport,
  isReasoningModel,
  type AudioChunk,
  type LlmAdapter,
  type McpTransport,
  type MediaEvent,
  type MediaSession,
  type TranscriberSession,
  type TranscriptEvent,
} from "@voxai/providers";
import { log, logError } from "../log.js";
import { appendTurn, type TurnRecord } from "../store/call.js";
import { AgentVoice, type UtteranceKind, type VoiceTurn } from "./agent-voice.js";
import { isAcknowledgement, isPickupHello } from "./barge-in.js";
import { toAudioProfile } from "./audio-format.js";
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
  agentTimeZone,
  buildMessages,
  currentDateLine,
  spokenPrefix,
  spokenStyleRules,
  systemPrompt,
  type Exchange,
} from "./prompt.js";
import { calendarTools, toolsForCall, webSearchTool, type CallTool } from "./builtin-tools.js";
import { normalizePhone } from "./calendar-tools.js";
import type { PreparedAudio } from "./greeting-audio.js";
import { takeSpeakable, toSpokenText } from "./speech-text.js";
import { isLookupTool, lookupFiller } from "./lookup-filler.js";
import { McpConnections } from "./mcp-connections.js";
import { recoveryLine, withStallTimeout, type StallTiming } from "./model-recovery.js";
import { mcpToolsForCall } from "./mcp-tools.js";
import { noToolSources, type ToolSources } from "./tool-sources.js";
import type { CallProviders } from "./providers.js";
import { guardedToolFetch } from "./tool-fetch.js";
import {
  executeTool,
  parseToolArguments,
  toolDefinition,
  WEB_SEARCH_RESULTS,
  type ToolFetch,
  type ToolRuntime,
} from "./tools.js";

/** Caller audio held while the transcriber opens: about five seconds of 20ms frames. */
const MAX_EARLY_CHUNKS = 250;

/** How many times one call reopens a transcriber that closed mid-call before giving up. */
const MAX_TRANSCRIBER_REOPENINGS = 5;

/**
 * Model requests in one turn: up to three rounds of tools, then the answer.
 *
 * Two used to be the cap, and a model that needed a second lookup (search, then search
 * again; check a slot, then book it) had its second request dropped and said nothing at
 * all. Still bounded, because a model that keeps calling tools holds the caller in silence.
 */
const MAX_MODEL_PASSES = 4;

/**
 * Turns in a row the model may fail before the call is ended. One failure is answered with
 * `recoveryLine` and the call goes on; a provider that keeps failing is not going to recover
 * while the caller waits.
 */
const MAX_CONSECUTIVE_MODEL_FAILURES = 3;

/**
 * How long a reply may go silent before it is retried. A first token normally arrives within
 * a second or two; eight leaves room for a slow provider without leaving the caller wondering
 * whether anyone is there. A model told to reason sends nothing while it thinks, so it is
 * given longer before its first event.
 */
const defaultStallTiming: StallTiming = { firstEventMs: 8_000, idleMs: 8_000 };
const reasoningStallTiming: StallTiming = { firstEventMs: 20_000, idleMs: 8_000 };

/**
 * How close to the end of the agent's audio an acknowledgement is taken as an answer at
 * once, rather than held until the agent finishes. «हाँ» over the last word of a question
 * is the answer to it; over the middle of a sentence, it is the caller listening.
 */
const ACKNOWLEDGEMENT_TAIL_MS = 1_500;

/** How long after its estimated end a held acknowledgement waits for the mark echo. */
const ACKNOWLEDGEMENT_GRACE_MS = 1_000;

/**
 * How long a caller who finished speaking may hear nothing before the reply is started again.
 *
 * Every stage of a reply has its own bound, yet a live Sarvam call answered nothing for the
 * last 80 seconds after the caller's turn at 52 seconds, logged nothing, and ended on the
 * silence timeout. This is the bound on the whole: it says which stage the reply was stuck
 * in, and gives the caller an answer either way.
 */
const REPLY_WATCHDOG_MS = 15_000;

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
 * The effects of barge-in are the exception: the agent's audio output, its marks, and the
 * clear-then-cancel on an interruption live in `agent-voice.ts`, which is tested against a
 * fake synthesizer and carrier. Session owns the call's lifecycle, transcription,
 * endpointing, the model loop and tools.
 *
 * ## Ordering that is load-bearing
 *
 * Three places where the sequence matters more than the code suggests, each marked at its
 * site:
 *
 * 1. **Barge-in effects** — stop forwarding, then clear the provider's buffer, then cancel
 *    synthesis. `barge-in.ts` explains why; `AgentVoice.interrupt` in `agent-voice.ts`
 *    applies them in the order given.
 * 2. **Turn generation counters** — a turn's generation id is bumped *before* anything is
 *    awaited, so audio from an abandoned turn cannot be written by a callback that was
 *    already in flight. That happens in `AgentVoice`'s `beginTurn` and `abandonTurn`.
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
  /** What the call used, by provider, for pricing. See `callUsageSchema`. */
  readonly usage: CallUsage;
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

/**
 * How long a finished reply's transcript row waits for the voice's first audio, so its
 * latency is complete. Longer than any synthesizer takes when it is working; past it the
 * row is written without latency rather than held.
 */
const firstAudioWaitMs = 5_000;

export type SessionParams = {
  readonly callId: string;
  readonly workspaceId: string;
  readonly direction: "inbound" | "outbound" | "web";
  /**
   * The number of the person on the other end: who called in, or who was called. Null on
   * a browser call. Kept on a booking when the caller gives no other number.
   */
  readonly callerNumber?: string | null;
  readonly config: AgentConfig;
  readonly basePrompt: string;
  readonly localizedPrompts: Readonly<Record<string, string>>;
  readonly variables: Readonly<Record<string, string>>;
  /** The brief of the campaign that placed the call, added to the agent's instructions. */
  readonly campaign?: CampaignBrief | null;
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
  /** The web search key and MCP servers this call may use. None when absent. */
  readonly toolSources?: ToolSources;
  /** How the call reaches its MCP servers. Injected for tests; the guarded one otherwise. */
  readonly mcpTransport?: McpTransport;
  /** How long a farewell or transfer message is given to play. Injected for tests. */
  readonly drainMs?: number;
  /** How long a model reply may go silent before it is retried. Injected for tests. */
  readonly modelStallTiming?: StallTiming;
  /** How long a caller's turn may go unanswered before it is retried. Injected for tests. */
  readonly replyWatchdogMs?: number;
  /**
   * The greeting, synthesised ahead (while an outbound call rang, or for an earlier call),
   * so it plays the moment the call connects instead of after the voice provider opens.
   * Absent or failed, the greeting is spoken live.
   */
  readonly preparedGreeting?: PreparedAudio | null;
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
type CalendarRuntime = NonNullable<ToolRuntime["calendar"]>;
type CalendarRuntimeDraft = { -readonly [Key in keyof CalendarRuntime]: CalendarRuntime[Key] };

/** One recorded tool invocation, as a turn carries them. */
type RecordedInvocation = NonNullable<TurnRecord["toolCalls"]>[number];

/** A tool call the model asked for, flattened to what the session needs. */
type RequestedToolCall = {
  readonly id: string;
  readonly name: string;
  readonly argumentsJson: string;
};

/** What one pass of generation produced. `spokenText` is the reply so far, as sent. */
type Generated =
  | {
      readonly kind: "complete";
      readonly marks: LatencyMarks;
      readonly spokenText: string;
      readonly toolCalls: readonly RequestedToolCall[];
    }
  /** The caller cut the reply off before it finished. */
  | { readonly kind: "abandoned"; readonly marks: LatencyMarks; readonly spokenText: string }
  /**
   * The model failed, went silent, or answered with nothing. Whatever it said before that
   * has been flushed to the voice.
   */
  | {
      readonly kind: "failed";
      readonly marks: LatencyMarks;
      readonly spokenText: string;
      readonly error: AppError;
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
  private readonly endpointingConfig: EndpointingConfig;

  private endpointing: EndpointingState = initialEndpointingState();

  private history: Exchange[] = [];
  /**
   * The newest finished reply, while the caller may still be hearing it.
   *
   * A reply is recorded as soon as generation ends, which is seconds before it finishes
   * playing. An interruption after that point must still shorten it in `history` to what
   * the caller heard, or the model believes it said everything and does not repeat it.
   */
  private lastReply: { readonly index: number; audioStartedAtMs: number } | null = null;
  private responseTimes: number[] = [];
  /** Turns in a row the model gave no reply to. See `MAX_CONSECUTIVE_MODEL_FAILURES`. */
  private consecutiveModelFailures = 0;
  /**
   * An acknowledgement the caller made while the agent was mid-reply, waiting for the
   * agent to finish. See `holdAcknowledgement`. Its timer is not one of `timers`, which
   * every frame of caller audio clears.
   */
  private heldAcknowledgement: {
    readonly text: string;
    readonly timer: NodeJS.Timeout;
  } | null = null;

  /** Wall-clock start, so every event timestamp is relative to the call rather than the epoch. */
  private startedAtMs = Date.now();
  private sequence = 0;
  private agentInterruptedUser = 0;
  private answeredByVoicemail = false;

  /** Speech durations, for `talkToListenRatio`. */
  private agentSpeechMs = 0;
  /** All caller audio sent on, which is also what the transcriber bills by. */
  private userSpeechMs = 0;

  /** Model tokens this call, as the provider reported them, for pricing. */
  private llmInputTokens = 0;
  private llmOutputTokens = 0;
  /** A greeting synthesised ahead of time, which `AgentVoice` never saw as text. */
  private preparedCharacters = 0;

  private transcriber: TranscriberSession | null = null;
  /**
   * What the transcriber is opened with: the agent's, until the caller switches language
   * and it is opened again listening for theirs. A reopen after a drop uses this too, so
   * it does not go back to the first language.
   */
  private transcriberConfig: TranscriberConfig;
  /** The language the voice was last opened in, which a switch back to it need not redo. */
  private voiceLanguage: LanguageTag;
  /**
   * Caller audio that arrived before the transcriber opened, held so a "hello?" said over
   * Caller audio that arrived before the transcriber opened, held so a "hello?" said over
   * a greeting that started early is still heard. Null once the transcriber has it.
   */
  private earlyCallerAudio: AudioChunk[] | null = [];

  private readonly voice: AgentVoice;

  private language: LanguageTag;
  private hangup: { status: CallStatus; reason: HangupReason; message?: string } | null = null;

  /**
   * Every tool the model is offered: the workspace's, the config's builtins, web search
   * when the workspace has a key, then the MCP servers' tools.
   */
  private readonly tools: readonly CallTool[];
  /** The call's MCP sessions, or null when the agent names no servers. */
  private readonly mcp: McpConnections | null;
  /**
   * Whether any tool looks something up over the network, which takes long enough that
   * the agent should say so first. The platform's own call controls do not.
   */
  private get hasLookupTools(): boolean {
    return this.tools.some(isLookupTool);
  }

  /** Whether the agent can search the web on this call. */
  private get hasWebSearch(): boolean {
    return this.tools.some((tool) => tool.kind === "builtin" && tool.builtin === "web_search");
  }

  /** What web search and MCP tools run through. */
  private readonly toolRuntime: ToolRuntime;
  /** The carrier's live call id, from the stream's `start` frame. */
  private providerCallId: string | null = null;
  private transfer: TransferState = { state: "none" };

  /** Resolves when the call should stop, whatever the cause. */
  private finished!: () => void;
  private readonly done: Promise<void>;

  private timers = new Set<NodeJS.Timeout>();

  /** Watches the newest caller turn until the caller hears an answer. See `REPLY_WATCHDOG_MS`. */
  private replyWatchdog: NodeJS.Timeout | null = null;
  /** Where the newest reply has got to, for the watchdog's log line. */
  private replyStage = "not started";

  constructor(params: SessionParams) {
    this.params = params;
    this.language = params.config.primaryLanguage;
    this.transcriberConfig = params.config.transcriber;
    this.voiceLanguage = params.config.primaryLanguage;

    const sources = params.toolSources ?? noToolSources;
    const ownTools = [
      ...toolsForCall(params.config, params.tools),
      ...(sources.webSearch === null ? [] : [webSearchTool]),
      ...(sources.calendar === null ? [] : calendarTools),
    ];
    this.tools = [
      ...ownTools,
      ...mcpToolsForCall(
        sources.mcpServers,
        ownTools.map((tool) => tool.name),
        params.config.mcpToolChoices,
      ),
    ];
    this.mcp =
      sources.mcpServers.length === 0
        ? null
        : new McpConnections({
            servers: sources.mcpServers,
            transport: params.mcpTransport ?? guardedMcpTransport({ allowsPrivateNetworks: false }),
            signal: params.signal,
          });
    this.toolRuntime = this.runtimeFor(sources);

    this.voice = new AgentVoice({
      callId: params.callId,
      media: params.media,
      mediaAudio: params.mediaAudio,
      bargeIn: {
        interruptionWordCount: params.config.conversation.interruptionWordCount,
        interruptionBackoffMs: params.config.conversation.interruptionBackoffMs,
        discardPreWelcomeUtterance: params.config.conversation.discardPreWelcomeUtterance,
      },
      now: () => this.nowMs(),
      isCallOver: () => this.hangup !== null,
      safely: (what, run) => this.safely(what, run),
      onAgentStarted: (kind) => {
        this.onAgentStarted(kind);
      },
      onInterrupted: () => {
        this.onAgentInterrupted();
      },
      onFinishedSpeaking: () => {
        this.releaseAcknowledgement();
      },
    });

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

  /** Web search and MCP, bound to this call's key and connections. */
  private runtimeFor(sources: ToolSources): ToolRuntime {
    const runtime: { -readonly [Key in keyof ToolRuntime]: ToolRuntime[Key] } = {};
    const search = sources.webSearch;
    if (search !== null) {
      runtime.webSearch = ({ query, timeoutMs, signal }) =>
        search.adapter.search({
          credentials: search.credentials,
          query,
          maxResults: WEB_SEARCH_RESULTS,
          timeoutMs,
          signal,
        });
    }
    const mcp = this.mcp;
    if (mcp !== null) runtime.mcp = (call) => mcp.callTool(call);
    const calendar = sources.calendar;
    if (calendar !== null) {
      const bound: CalendarRuntimeDraft = {
        timeZone: calendar.timeZone,
        availableTimes: ({ fromDate, toDate, timeoutMs, signal }) =>
          calendar.adapter.availableTimes({
            credentials: calendar.credentials,
            eventTypeId: calendar.eventTypeId,
            fromDate,
            toDate,
            timeZone: calendar.timeZone,
            schedule: calendar.schedule,
            timeoutMs,
            signal,
          }),
        book: ({ start, attendee, notes, timeoutMs, signal }) => {
          const request = {
            credentials: calendar.credentials,
            eventTypeId: calendar.eventTypeId,
            schedule: calendar.schedule,
            start,
            attendee: { ...attendee, timeZone: calendar.timeZone },
            timeoutMs,
            signal,
          };
          return calendar.adapter.book(notes === undefined ? request : { ...request, notes });
        },
      };
      const callerPhone = normalizePhone(this.params.callerNumber);
      if (callerPhone !== undefined) bound.callerPhone = callerPhone;
      runtime.calendar = bound;
    }
    return runtime;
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

  /**
   * Waits `delayMs`, on a timer caller audio does not clear.
   *
   * Not one of `this.timers`: every frame of caller audio clears those to restart the
   * silence watchdog, and carriers send frames all through a call, silence included. A wait
   * kept there never ended, so the reply behind it was never spoken: on a live call the
   * caller said «सर» over the agent and heard nothing until they spoke again.
   */
  private pause(delayMs: number): Promise<void> {
    return new Promise<void>((resolve) => {
      setTimeout(resolve, delayMs);
    });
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

    const opening = this.openProviderSessions();

    // A greeting synthesised ahead plays now, while the transcriber and synthesizer are
    // still opening, so the caller hears it the moment they answer rather than after both
    // handshakes. The media pump starts with it, because the media stream is what carries
    // the `start` frame, a hangup, and caller audio, which is held until the transcriber
    // is ready.
    const prepared = await this.usablePreparedGreeting();
    let greeting: Promise<void> | undefined;
    if (prepared !== null) {
      void this.pumpMedia();
      greeting = this.greet(prepared);
    }

    const opened = await opening;
    if (!opened) {
      await this.teardown();
      return this.outcome();
    }

    // Both pumps run for the life of the call. They are deliberately not awaited here:
    // `this.done` is what decides when the call is over, and awaiting a pump would tie the
    // call's lifetime to whichever stream happened to end first — a transcriber that drops
    // its socket would then end a call the caller is still on.
    if (prepared === null) void this.pumpMedia();
    void this.pumpTranscripts();
    // In the background: the handshakes finish while the greeting plays, so the first tool
    // call does not pay for them.
    this.mcp?.warm();

    this.armCallTimers();
    await (greeting ?? this.greet(null));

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

    // Opened together: each is a WebSocket handshake of about half a second, and opening
    // them one after the other put both in front of the greeting.
    const [transcriber, synthesizer] = await Promise.all([
      params.providers.transcriber.adapter.open({
        config: this.transcriberConfig,
        credentials: params.providers.transcriber.credentials,
        // The telephony leg's format, not the transcriber's preference: the provider
        // transcodes rather than us. Getting this wrong yields audio that flows and is
        // unintelligible, with nothing raising an error.
        encoding: params.mediaAudio.encoding,
        sampleRate: params.mediaAudio.sampleRate,
        signal: params.signal,
      }),
      params.providers.synthesizer.adapter.open({
        config: params.config.synthesizer,
        credentials: params.providers.synthesizer.credentials,
        encoding: params.mediaAudio.encoding,
        sampleRate: params.mediaAudio.sampleRate,
        language: params.config.primaryLanguage,
        signal: params.signal,
      }),
    ]);

    if (!transcriber.ok) {
      logError("The transcriber could not be opened.", transcriber.error, {
        callId: params.callId,
      });
      if (synthesizer.ok)
        await this.safely("close the synthesizer", () => synthesizer.value.close());
      this.stop("failed", "provider_failure", transcriber.error.message);
      return false;
    }

    if (!synthesizer.ok) {
      logError("The synthesizer could not be opened.", synthesizer.error, {
        callId: params.callId,
      });
      await this.safely("close the transcriber", () => transcriber.value.close());
      this.stop("failed", "provider_failure", synthesizer.error.message);
      return false;
    }

    // Caller audio that arrived during the handshake, in order, before live audio flows.
    // Anything arriving while these are written is queued behind them, because the
    // transcriber is not assigned until the queue is empty.
    while (this.earlyCallerAudio !== null && this.earlyCallerAudio.length > 0) {
      const chunk = this.earlyCallerAudio.shift();
      if (chunk === undefined) break;
      // eslint-disable-next-line no-await-in-loop -- order matters to the transcriber
      await this.safely("send early caller audio", () =>
        transcriber.value.write(toAudioProfile(chunk, params.mediaAudio)),
      );
    }
    this.earlyCallerAudio = null;
    this.transcriber = transcriber.value;
    // Started after both are open, so a failed handshake does not leave a pump reading a
    // session that will never produce anything.
    this.voice.start(synthesizer.value);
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
        // A fixed line follows the last reply, so cutting it off says nothing about that reply.
        this.lastReply = null;
        void this.voice.say(message, "speaking");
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
  /**
   * The prepared greeting, once its first audio is in, or null when there is none or it
   * failed before making any. Waiting here is never longer than synthesising live would
   * be, since the prepared synthesis started earlier.
   */
  private async usablePreparedGreeting(): Promise<PreparedAudio | null> {
    const prepared = this.params.preparedGreeting;
    if (prepared === undefined || prepared === null) return null;
    if (this.params.config.conversation.welcomeMessage.trim() === "") return null;
    await prepared.firstChunkOrEnd();
    return prepared.isEmpty ? null : prepared;
  }

  private async greet(prepared: PreparedAudio | null): Promise<void> {
    const { conversation } = this.params.config;
    const message = fillVariables(conversation.welcomeMessage, this.params.variables);
    if (message.trim() === "") return;

    if (conversation.welcomeMessageDelayMs > 0) {
      await this.pause(conversation.welcomeMessageDelayMs);
    }
    if (this.hangup !== null) return;

    // In the model's history before it plays, so a caller answering the greeting is
    // answered as a reply to it. Left out, the model never knew it had greeted, and its
    // first reply greeted the caller a second time. Shortened like any reply if the
    // caller talks over it.
    this.history.push({ role: "agent", text: message, interrupted: false });
    this.lastReply = { index: this.history.length - 1, audioStartedAtMs: this.nowMs() };

    const turn: TurnRecordDraft = {
      callId: this.params.callId,
      sequence: this.sequence,
      role: "agent",
      text: message,
      startMs: this.nowMs(),
      endMs: this.nowMs(),
      interrupted: false,
    };
    this.sequence += 1;

    // Started before the write is awaited, so the transcript row never delays the greeting.
    if (prepared !== null) this.preparedCharacters += message.length;
    const speaking =
      prepared === null
        ? this.voice.say(message, "welcome")
        : this.voice.playPrepared(prepared.stream(), "welcome");
    await appendTurn(turn);
    await this.publish({
      event: "turn",
      turn: { sequence: turn.sequence, role: "agent", text: message, interrupted: false },
    });
    await speaking;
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
        this.voice.markReached(event.name);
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
    if (transcriber === null) {
      // Held while the transcriber opens, up to a few seconds' worth, which is longer
      // than any handshake that has not already failed.
      if (this.earlyCallerAudio !== null && this.earlyCallerAudio.length < MAX_EARLY_CHUNKS) {
        this.earlyCallerAudio.push(chunk);
      }
      return;
    }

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
      await transcriber.write(toAudioProfile(chunk, this.params.mediaAudio));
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

  /**
   * Feeds transcript events to the call, reopening the transcriber if it drops mid-call.
   *
   * A transcriber's stream ending while the caller is still on the line is not the end of
   * the call: Sarvam closes its realtime socket with an ordinary close code now and then,
   * and its adapter, rightly, reports that as a quiet end. Before this reopened it, the
   * call carried on deaf: caller audio went to a closed socket, nothing was transcribed,
   * and on a live call the agent answered nothing for the last 85 seconds while the caller
   * kept talking. Reopening is bounded, so a provider that keeps refusing does not spin.
   */
  private async pumpTranscripts(): Promise<void> {
    let reopenings = 0;
    for (;;) {
      const transcriber = this.transcriber;
      if (transcriber === null) return;

      try {
        // eslint-disable-next-line no-await-in-loop -- one transcriber at a time, in order
        for await (const event of transcriber.events) {
          if (this.hangup !== null) break;
          // eslint-disable-next-line no-await-in-loop -- events are handled in order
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

      if (this.hangup !== null) return;
      // Replaced on purpose, by a language switch: read the new one. Not a drop, so it is
      // neither logged as one nor counted against the reopening limit.
      if (this.transcriber !== null && this.transcriber !== transcriber) continue;
      if (reopenings >= MAX_TRANSCRIBER_REOPENINGS) {
        log.error("The transcriber kept closing, so the agent can no longer hear the caller.", {
          callId: this.params.callId,
          reopenings,
        });
        return;
      }
      reopenings += 1;
      log.warn("The transcriber closed mid-call. Reopening it.", { callId: this.params.callId });
      // eslint-disable-next-line no-await-in-loop -- the next pass reads the reopened one
      if (!(await this.reopenTranscriber(transcriber))) return;
    }
  }

  /**
   * Replaces a transcriber that closed mid-call with a fresh one.
   *
   * Caller audio arriving meanwhile is held, as during the first handshake, and written to
   * the new session before live audio, so a reply the caller starts during the reconnect
   * is not lost.
   */
  private async reopenTranscriber(closed: TranscriberSession): Promise<boolean> {
    const { params } = this;
    this.transcriber = null;
    this.earlyCallerAudio = [];
    await this.safely("close the closed transcriber", () => closed.close());

    const reopened = await params.providers.transcriber.adapter.open({
      config: this.transcriberConfig,
      credentials: params.providers.transcriber.credentials,
      encoding: params.mediaAudio.encoding,
      sampleRate: params.mediaAudio.sampleRate,
      signal: params.signal,
    });
    if (!reopened.ok) {
      this.earlyCallerAudio = null;
      logError("The transcriber could not be reopened.", reopened.error, {
        callId: params.callId,
      });
      return false;
    }
    if (this.hangup !== null) {
      await this.safely("close the reopened transcriber", () => reopened.value.close());
      return false;
    }

    while (this.earlyCallerAudio !== null && this.earlyCallerAudio.length > 0) {
      const chunk = this.earlyCallerAudio.shift();
      if (chunk === undefined) break;
      // eslint-disable-next-line no-await-in-loop -- order matters to the transcriber
      await this.safely("send held caller audio", () =>
        reopened.value.write(toAudioProfile(chunk, params.mediaAudio)),
      );
    }
    this.earlyCallerAudio = null;
    this.transcriber = reopened.value;
    return true;
  }

  /**
   * Opens the voice and the transcriber again in `language`, after the model switched to it.
   *
   * Both are opened with a fixed language at the start of the call. Without this, a
   * switch changed only what the model wrote: the voice went on reading English with a
   * Hindi voice, or Tamil with an English one, and the transcriber went on listening for
   * Hindi. Each new session replaces the old one only once it is open, so a handshake
   * that fails leaves the call speaking and hearing as before rather than silent or deaf.
   * A transcriber left to detect the language itself is not touched: it already follows.
   */
  private async followLanguage(language: LanguageTag): Promise<void> {
    const { params } = this;
    const revoice = this.voiceLanguage !== language;
    const listening = this.transcriberConfig;
    const relisten = listening.language !== undefined && listening.language !== language;
    if (!revoice && !relisten) return;
    const nextListening: TranscriberConfig = {
      ...listening,
      language,
      languageHints: [language, ...listening.languageHints.filter((hint) => hint !== language)],
    };

    const [synthesizer, transcriber] = await Promise.all([
      revoice
        ? params.providers.synthesizer.adapter.open({
            config: params.config.synthesizer,
            credentials: params.providers.synthesizer.credentials,
            encoding: params.mediaAudio.encoding,
            sampleRate: params.mediaAudio.sampleRate,
            language,
            signal: params.signal,
          })
        : null,
      relisten
        ? params.providers.transcriber.adapter.open({
            config: nextListening,
            credentials: params.providers.transcriber.credentials,
            encoding: params.mediaAudio.encoding,
            sampleRate: params.mediaAudio.sampleRate,
            signal: params.signal,
          })
        : null,
    ]);

    if (synthesizer === null) {
      // The voice already speaks it.
    } else if (synthesizer.ok) {
      if (this.hangup === null) {
        this.voice.replace(synthesizer.value);
        this.voiceLanguage = language;
      } else {
        await this.safely("close the unused synthesizer", () => synthesizer.value.close());
      }
    } else {
      logError("The voice could not be opened in the new language.", synthesizer.error, {
        callId: params.callId,
        language,
      });
    }

    if (transcriber === null) return;
    if (!transcriber.ok) {
      logError("The transcriber could not be opened in the new language.", transcriber.error, {
        callId: params.callId,
        language,
      });
      return;
    }
    const previous = this.transcriber;
    if (this.hangup !== null || previous === null) {
      // Ended, or mid-reopen after a drop, which opens its own in `transcriberConfig`.
      this.transcriberConfig = nextListening;
      await this.safely("close the unused transcriber", () => transcriber.value.close());
      return;
    }
    this.transcriberConfig = nextListening;
    this.transcriber = transcriber.value;
    // Ends the old one's stream, and `pumpTranscripts` moves on to the new one.
    await this.safely("close the replaced transcriber", () => previous.close());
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
    void this.voice.hearCaller(event);
    this.applyEndpointing(event);

    if ((event.type === "partial" || event.type === "final") && event.text.trim() !== "") {
      void this.publish({ event: "user_speech", text: event.text });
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

    // The callee's «हेलो» as they pick up, said over the greeting, which already answers it.
    // Answered as a turn, it got the introduction a second time straight after the first.
    if (this.voice.isGreeting() && isPickupHello(text)) {
      log.debug("The caller said hello over the greeting, so it is not answered.", {
        callId: this.params.callId,
      });
      return;
    }

    if (isAcknowledgement(text) && this.voice.remainingPlaybackMs() > ACKNOWLEDGEMENT_TAIL_MS) {
      this.holdAcknowledgement(text);
      return;
    }
    // Whatever the caller acknowledged earlier leads into what they say now.
    const held = this.takeHeldAcknowledgement();
    if (held !== null) text = `${held} ${text}`;

    // Before anything is awaited: the rest of the previous reply must stop now, not play
    // out ahead of the answer to what the caller just said.
    await this.voice.yieldToCaller(endedAtMs);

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

    this.armReplyWatchdog(this.nowMs(), false);
    await this.runAgentTurn(endedAtMs);
  }

  /**
   * Starts the reply again, or says `recoveryLine`, if the caller hears nothing in time.
   *
   * A newer caller turn replaces the watch, since that turn's reply answers both. Once
   * retried, the next lapse says the recovery line rather than retrying forever.
   */
  private armReplyWatchdog(sinceMs: number, retried: boolean): void {
    this.clearReplyWatchdog();
    // Never shorter than a reasoning model's own allowance for its first token, so a slow
    // but working model is not abandoned while it thinks.
    const waitMs =
      this.params.replyWatchdogMs ??
      Math.max(REPLY_WATCHDOG_MS, this.stallTiming().firstEventMs + 5_000);
    this.replyWatchdog = setTimeout(() => {
      this.replyWatchdog = null;
      if (this.hangup !== null || this.voice.hasSpokenSince(sinceMs)) return;
      log.warn("The caller's turn got no reply in time.", {
        callId: this.params.callId,
        stage: this.replyStage,
        waitedMs: waitMs,
        retried,
      });
      if (!retried) {
        // `runAgentTurn` begins a new turn, which abandons the stuck one.
        this.armReplyWatchdog(this.nowMs(), true);
        void this.runAgentTurn(this.nowMs());
        return;
      }
      this.voice.beginTurn();
      this.lastReply = null;
      void this.voice.say(recoveryLine(this.language), "speaking");
    }, waitMs);
  }

  private clearReplyWatchdog(): void {
    if (this.replyWatchdog === null) return;
    clearTimeout(this.replyWatchdog);
    this.replyWatchdog = null;
  }

  /**
   * Lets the agent finish a reply the caller is only acknowledging.
   *
   * «हाँ जी» halfway through a sentence used to stop the agent there and be answered as a
   * turn of its own, so the caller heard the agent cut itself off over and over. It is not
   * dropped, though: once the agent has finished, an acknowledgement nothing has followed
   * is answered, since the reply may have ended on a question it was the answer to.
   */
  private holdAcknowledgement(text: string): void {
    const earlier = this.takeHeldAcknowledgement();
    log.debug("The caller acknowledged the agent mid-reply, so the agent carries on.", {
      callId: this.params.callId,
    });
    // A fallback for a carrier whose mark echo is lost; the echo normally comes first.
    const timer = setTimeout(
      () => this.releaseAcknowledgement(),
      this.voice.remainingPlaybackMs() + ACKNOWLEDGEMENT_GRACE_MS,
    );
    this.heldAcknowledgement = { text: earlier === null ? text : `${earlier} ${text}`, timer };
  }

  /** Answers a held acknowledgement, now that the agent has finished. */
  private releaseAcknowledgement(): void {
    if (this.hangup !== null) return;
    const text = this.takeHeldAcknowledgement();
    if (text === null) return;
    // More audio was queued meanwhile, such as a second sentence: wait for that too.
    if (this.voice.remainingPlaybackMs() > ACKNOWLEDGEMENT_TAIL_MS) {
      this.holdAcknowledgement(text);
      return;
    }
    void this.onUserTurn(text, this.nowMs(), undefined);
  }

  private takeHeldAcknowledgement(): string | null {
    const held = this.heldAcknowledgement;
    if (held === null) return null;
    clearTimeout(held.timer);
    this.heldAcknowledgement = null;
    return held.text;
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
    // Capped at the configured backoff: the interruption is stamped in caller-audio time,
    // which runs ahead of the session clock, so the raw delay held every reply after an
    // interruption by that gap even with no backoff configured.
    const backoff = Math.min(
      this.voice.speakDelayMs(),
      this.params.config.conversation.interruptionBackoffMs,
    );
    if (backoff > 0) {
      this.replyStage = "waiting out the interruption backoff";
      await this.pause(backoff);
      if (this.hangup !== null) return;
    }

    this.replyStage = "starting";
    const turn = this.voice.beginTurn();
    // The previous reply can no longer be cut off: this turn's own reply replaces it.
    this.lastReply = null;
    let marks = mark(noMarks(), "speechEndedAtMs", speechEndedAtMs);
    marks = mark(marks, "transcriptAtMs", this.nowMs());

    const toolsForModel = this.tools.map(toolDefinition);
    let spokenText = "";
    /**
     * How much of `spokenText` the history already holds, in the agent entries that asked
     * for tools. What the model said after its last tool call is added when the turn is
     * recorded, so the model knows it answered.
     */
    let inHistoryUpTo = 0;
    const invocations: RecordedInvocation[] = [];
    const startedAtMs = this.nowMs();

    // Passes that call tools, then one that answers with their results; see
    // `MAX_MODEL_PASSES`. A failed pass that said nothing is asked once more before the
    // caller is told, since a stalled or empty reply is usually a one-off.
    let pass = 0;
    let hasRetried = false;
    while (pass < MAX_MODEL_PASSES) {
      if (turn.isStale() || this.hangup !== null) return;

      marks = mark(marks, "llmRequestedAtMs", this.nowMs());
      this.replyStage = `waiting for the model (pass ${pass + 1})`;

      // eslint-disable-next-line no-await-in-loop -- each pass answers with the last one's results
      const generated = await this.generate({
        turn,
        tools: toolsForModel,
        marks,
        alreadySpoken: spokenText,
      });

      if (generated === null) return;
      marks = generated.marks;
      const saidMore = generated.spokenText !== spokenText;
      spokenText = generated.spokenText;

      if (generated.kind === "failed") {
        if (!saidMore && generated.error.retryable && !hasRetried) {
          hasRetried = true;
          log.warn("The model gave no reply, so it was asked again.", {
            callId: this.params.callId,
            code: generated.error.code,
          });
          continue;
        }
        if (saidMore) {
          // Part of a reply reached the caller, so it stands as the answer. Asking again
          // would repeat it.
          logError("The model failed partway through a reply.", generated.error, {
            callId: this.params.callId,
          });
        } else {
          // eslint-disable-next-line no-await-in-loop -- the call may end here
          if (!(await this.onModelFailure(generated.error))) return;
          // eslint-disable-next-line no-await-in-loop -- said in place of the reply
          spokenText = await this.sayRecoveryLine(turn, spokenText);
        }
        break;
      }

      if (generated.kind === "abandoned") {
        // Cut off mid-generation. The part already spoken is kept, marked interrupted, so
        // the model knows what the caller heard. A reply cut off before any text was
        // spoken leaves nothing to record, so it is logged instead: otherwise a caller's
        // question that went unanswered leaves no trace of why.
        if (spokenText === "") {
          log.info("A reply was abandoned before the caller heard any of it.", {
            callId: this.params.callId,
          });
        } else {
          // eslint-disable-next-line no-await-in-loop -- the turn ends here; nothing follows
          await this.recordAgentTurn({
            text: spokenText,
            startedAtMs,
            marks: turn.withFirstAudio(marks),
            interrupted: true,
            toolCalls: invocations,
            inHistoryUpTo,
          });
        }
        return;
      }

      this.consecutiveModelFailures = 0;
      if (generated.toolCalls.length === 0) break;
      if (pass === MAX_MODEL_PASSES - 1) {
        // Out of passes with the model still asking for tools. Its request is not run, and
        // a caller who has heard nothing this turn is asked to go on rather than left waiting.
        log.warn("The model asked for more tool rounds than one turn allows.", {
          callId: this.params.callId,
        });
        if (spokenText === "") {
          // eslint-disable-next-line no-await-in-loop -- said in place of the reply
          spokenText = await this.sayRecoveryLine(turn, spokenText);
        }
        break;
      }

      // The assistant turn that requested the tools has to be in history before their
      // results, or the `tool` messages reference a call the model cannot see. Only this
      // pass's words go in it: the earlier passes' are in their own entries already.
      this.history.push({
        role: "agent",
        text: spokenText.slice(inHistoryUpTo).trim(),
        interrupted: false,
        toolCalls: generated.toolCalls,
      });
      inHistoryUpTo = spokenText.length;

      this.replyStage = `running ${generated.toolCalls.map((call) => call.name).join(", ")}`;
      // eslint-disable-next-line no-await-in-loop -- the next pass depends on these results
      const executed = await this.runTools(generated.toolCalls, turn, spokenText !== "");
      invocations.push(...executed.invocations);
      if (executed.stop || turn.isStale() || this.hangup !== null) {
        // eslint-disable-next-line no-await-in-loop -- the turn ends here; nothing follows
        await this.recordAgentTurn({
          text: spokenText,
          startedAtMs,
          marks: turn.withFirstAudio(marks),
          interrupted: false,
          toolCalls: invocations,
          inHistoryUpTo,
        });
        return;
      }
      pass += 1;
    }

    const interrupted = turn.isStale();
    this.replyStage = "waiting for the voice's first audio";
    await this.recordAgentTurn({
      text: spokenText,
      startedAtMs,
      // The model has finished, but the voice's first audio usually has not arrived yet.
      marks: interrupted
        ? turn.withFirstAudio(marks)
        : turn.awaitFirstAudio(marks, firstAudioWaitMs),
      interrupted,
      toolCalls: invocations,
      inHistoryUpTo,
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
    readonly turn: VoiceTurn;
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
      systemPrompt: `${spokenStyleRules(this.language, config.synthesizer.voiceGender, {
        hasLookupTools: this.hasLookupTools,
        hasWebSearch: this.hasWebSearch,
      })}\n\n${systemPrompt({
        basePrompt: this.params.basePrompt,
        localizedPrompts: this.params.localizedPrompts,
        language: this.language,
        config,
        variables: this.params.variables,
        campaign: this.params.campaign ?? null,
      })}\n\n${currentDateLine(agentTimeZone(config), new Date())}`,
      history: this.history,
    });

    // `tools` is assigned only when the agent has some. An empty array is not the same as
    // an absent one: several providers reject `tools: []`, and one of them 400s the whole
    // turn rather than ignoring it.
    // Its own abort as well as the turn's, so a stalled request can be given up on without
    // abandoning the turn, which goes on to ask again.
    const attempt = new AbortController();
    const request: LlmRequestDraft = {
      config: config.llm,
      credentials: providers.llm.credentials,
      messages,
      signal: AbortSignal.any([params.turn.signal, attempt.signal]),
    };
    if (params.tools.length > 0) request.tools = params.tools;

    const stream = withStallTimeout(
      providers.llm.adapter.generate(request),
      this.stallTiming(),
      () => attempt.abort(),
    );

    // The caller interrupted, or a newer turn replaced this one. Not a failure: the call
    // goes on, and whatever was already spoken is reported so it can be recorded.
    const abandon = (): Generated | null =>
      this.hangup !== null ? null : { kind: "abandoned", marks, spokenText: text };

    // The model let the turn down. What it said so far is flushed, so the voice speaks it
    // rather than holding it, and the turn decides whether to ask again.
    const fail = async (error: AppError): Promise<Generated> => {
      if (buffered !== "") text = await this.speakPiece(params.turn, text, buffered);
      if (text !== params.alreadySpoken) await params.turn.finish();
      return { kind: "failed", marks, spokenText: text, error };
    };

    let finishReason: string | undefined;
    try {
      for await (const event of stream) {
        if (params.turn.isStale() || this.hangup !== null) return abandon();

        switch (event.type) {
          case "text_delta": {
            if (!sawFirstToken) {
              sawFirstToken = true;
              marks = mark(marks, "firstTokenAtMs", this.nowMs());
              params.turn.startSpeaking();
            }
            buffered += event.text;

            // Handed over a sentence at a time, the smallest piece a voice can intone
            // correctly; `bufferSize` only caps a sentence that never ends. See
            // `speech-text.ts`.
            const { speak, rest } = takeSpeakable(buffered, config.synthesizer.bufferSize);
            if (speak !== "") {
              buffered = rest;
              text = await this.speakPiece(params.turn, text, speak);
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
            finishReason = event.reason;
            if (event.usage !== undefined) {
              this.llmInputTokens += event.usage.promptTokens;
              this.llmOutputTokens += event.usage.completionTokens;
            }
            if (event.reason === "length" || event.reason === "content_filter") {
              // A reply cut off by the token ceiling or a filter is spoken as far as it
              // got, which a caller hears as the agent stopping mid-sentence. Logged so
              // that is traceable: a live call had replies ending at «मेरा नाम».
              log.warn("The model's reply was cut short.", {
                callId: this.params.callId,
                reason: event.reason,
              });
            }
            break;

          case "stalled":
            return await fail(
              appError("provider_timeout", `The model sent nothing for ${event.afterMs}ms.`, {
                details: { callId: this.params.callId },
                retryable: true,
              }),
            );

          case "error":
            // An interruption aborts the request, and an adapter whose request was
            // aborted before the response arrived reports that as an error event. Ending
            // the call for it would hang up on a caller for talking.
            if (params.turn.isStale()) return abandon();
            return await fail(event.error);
        }
      }
    } catch (cause) {
      // Aborting the turn's signal mid-stream makes the response body throw. That is the
      // interruption working, not the model failing.
      if (params.turn.isStale() || this.hangup !== null) return abandon();
      return await fail(
        appError("provider_error", "The model stream ended unexpectedly.", {
          details: { callId: this.params.callId },
          retryable: true,
          cause,
        }),
      );
    }

    // An adapter may end its stream quietly when the turn's signal aborts, rather than
    // yielding anything the loop above could check. Recording that as a finished reply
    // would write an empty agent turn after the call ended.
    if (params.turn.isStale() || this.hangup !== null) return abandon();

    if (buffered !== "") text = await this.speakPiece(params.turn, text, buffered);

    // A reply with nothing to say is silence on the line, and the caller answers it with
    // "hello?". The reason, usually a `length` stop spent on reasoning, goes in the error.
    if (text === params.alreadySpoken && toolCalls.length === 0) {
      return await fail(
        appError("provider_error", "The model returned an empty reply.", {
          details: { callId: this.params.callId, reason: finishReason ?? "none" },
          retryable: true,
        }),
      );
    }

    // Flush marks the end of the utterance, so the provider synthesises what it is holding
    // rather than waiting for more text. Without it the last clause of every reply is lost.
    await params.turn.finish();

    return { kind: "complete", marks, spokenText: text, toolCalls };
  }

  /** How long this agent's model may go silent; see `defaultStallTiming`. */
  private stallTiming(): StallTiming {
    if (this.params.modelStallTiming !== undefined) return this.params.modelStallTiming;
    const { reasoningEffort, model } = this.params.config.llm;
    // Unset means the provider's default: on for OpenAI's reasoning families, off elsewhere
    // (Sarvam's adapter turns its default off; see `sarvamReasoningEffort`).
    const reasons =
      reasoningEffort === undefined
        ? isReasoningModel(model)
        : reasoningEffort !== "none" && reasoningEffort !== "minimal";
    return reasons ? reasoningStallTiming : defaultStallTiming;
  }

  /**
   * The model gave no reply to a turn. Returns whether the call goes on.
   *
   * It used to end the call on the first failure, so one dropped request from the provider
   * hung up on the caller mid-conversation. Now only an error that will recur (a rejected
   * key, a request the provider refuses) ends it at once, and otherwise a run of failed
   * turns does, with the farewell.
   */
  private async onModelFailure(error: AppError): Promise<boolean> {
    this.consecutiveModelFailures += 1;
    logError("The model gave no reply.", error, {
      callId: this.params.callId,
      consecutiveFailures: this.consecutiveModelFailures,
    });
    if (!error.retryable) {
      this.stop("completed", "provider_failure", error.message);
      return false;
    }
    if (this.consecutiveModelFailures >= MAX_CONSECUTIVE_MODEL_FAILURES) {
      await this.speakAndDrain(this.localized(this.params.config.conversation.farewellMessage));
      this.stop("completed", "provider_failure", error.message);
      return false;
    }
    return true;
  }

  /** Says `recoveryLine` within the turn, so an interruption stops it like any reply. */
  private async sayRecoveryLine(turn: VoiceTurn, spokenSoFar: string): Promise<string> {
    if (turn.isStale() || this.hangup !== null) return spokenSoFar;
    turn.startSpeaking();
    const text = await this.speakPiece(turn, spokenSoFar, recoveryLine(this.language));
    await turn.finish();
    return text;
  }

  /**
   * Speaks one piece of a reply, without its markdown, and returns the reply so far.
   *
   * The reply is kept as spoken rather than as generated, so the transcript shows what
   * the caller heard, and the model does not read its own markdown back on the next turn
   * and keep writing it.
   *
   * Pieces end at a sentence end or a space, so they are joined with one space.
   */
  private async speakPiece(turn: VoiceTurn, spokenSoFar: string, piece: string): Promise<string> {
    const spoken = toSpokenText(piece).trim();
    if (spoken === "") return spokenSoFar;
    const stage = this.replyStage;
    this.replyStage = "sending text to the voice";
    await turn.speak(spokenSoFar === "" ? spoken : ` ${spoken}`);
    this.replyStage = stage;
    return spokenSoFar === "" ? spoken : `${spokenSoFar} ${spoken}`;
  }

  /** Runs the tools a model asked for, in order. */
  private async runTools(
    calls: readonly RequestedToolCall[],
    turn: VoiceTurn,
    /** Whether the model said anything before asking for these tools. */
    hasSpoken: boolean,
  ): Promise<ToolRunResult> {
    const invocations: RecordedInvocation[] = [];
    let isGapCovered = hasSpoken;

    for (const call of calls) {
      if (turn.isStale() || this.hangup !== null) return { invocations, stop: true };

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
        await this.voice.say(fillVariables(tool.preCallMessage, this.params.variables), "speaking");
        isGapCovered = true;
      } else if (!isGapCovered && isLookupTool(tool)) {
        // The model went straight to the tool without a word. See `lookup-filler.ts`.
        const filler = lookupFiller(this.language);
        if (filler !== undefined) {
          // eslint-disable-next-line no-await-in-loop -- must be spoken before its own tool runs
          await this.voice.say(filler, "speaking");
        }
        isGapCovered = true;
      }

      // eslint-disable-next-line no-await-in-loop -- tools run in the order the model asked
      const execution = await executeTool({
        tool,
        toolArguments: args,
        config: this.params.config,
        variables: this.params.variables,
        runtime: this.toolRuntime,
        // A caller that passes no fetch gets the safe default, private networks refused.
        fetch:
          this.params.fetch ?? guardedToolFetch({ outbound: { allowsPrivateNetworks: false } }),
        signal: turn.signal,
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
          // Before the reply that follows is spoken, so it is said in the new voice.
          // eslint-disable-next-line no-await-in-loop -- tools act on the call in order
          await this.followLanguage(outcome.language);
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

  /** Records an agent turn, with its latency and any tool calls. */
  private async recordAgentTurn(params: {
    readonly text: string;
    readonly startedAtMs: number;
    /**
     * A promise when the turn's first audio may still be on its way. The reply goes into
     * history at once, so a caller who answers it is answered in order, and only the
     * transcript row waits for the latency to be complete.
     */
    readonly marks: LatencyMarks | Promise<LatencyMarks>;
    readonly interrupted: boolean;
    readonly toolCalls: NonNullable<TurnRecord["toolCalls"]>[number][];
    /**
     * How much of `text` is already in history, in the entries that asked for tools.
     *
     * Only the rest is added. This used to be all or nothing, and a turn that called a
     * tool added nothing: the answer the caller heard after the lookup never reached the
     * model's history, so on the next turn it did not know it had answered, and answered
     * again.
     */
    readonly inHistoryUpTo: number;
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

    let reply: { readonly index: number; audioStartedAtMs: number } | null = null;
    // A reply cut off before the tool entries' words were all heard has nothing to add.
    const unrecorded =
      params.inHistoryUpTo === 0 ? heard : heard.slice(params.inHistoryUpTo).trim();
    if (params.inHistoryUpTo === 0 || unrecorded !== "") {
      this.history.push({ role: "agent", text: unrecorded, interrupted: params.interrupted });
      // Only a reply with no tool entries is shortened on a later interruption, because
      // its entry is the whole reply and `audioStartedAtMs` is where its audio began.
      if (!params.interrupted && params.inHistoryUpTo === 0) {
        reply = { index: this.history.length - 1, audioStartedAtMs: params.startedAtMs };
        this.lastReply = reply;
      }
    }

    // Taken before anything is awaited, so a caller turn recorded meanwhile follows it.
    const sequence = this.sequence;
    this.sequence += 1;
    this.agentSpeechMs += Math.max(0, endMs - params.startedAtMs);

    const marks = await params.marks;
    // A cut-off reply is shortened from when its audio started, once that is known.
    if (reply !== null && marks.firstAudioSentAtMs !== undefined) {
      reply.audioStartedAtMs = marks.firstAudioSentAtMs;
    }

    const latency = turnLatency(marks);
    const complete = completeTurnLatency(latency);
    if (complete !== null) this.responseTimes.push(complete.totalMs);

    const record: TurnRecordDraft = {
      callId: this.params.callId,
      sequence,
      role: "agent",
      text: heard,
      startMs: params.startedAtMs,
      endMs,
      interrupted: params.interrupted,
    };
    // Only a complete latency record is attached: `transcriptTurnSchema` validates all four
    // stages when `latency` is present, so a turn interrupted before the first token is
    // persisted without it rather than rejected.
    if (complete !== null) record.latency = complete;
    if (params.toolCalls.length > 0) record.toolCalls = params.toolCalls;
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

  /** The agent became audible after silence. `AgentVoice` calls this only from idle. */
  private onAgentStarted(kind: UtteranceKind): void {
    // The agent starting from silence while the caller is still mid-utterance is the agent
    // cutting in: `agentInterruptedUser`, "almost always a sign that endpointing is too
    // aggressive". Only from silence, so the second pass of a tool-using turn is not counted
    // twice, and never for the greeting, which no endpointing decision started.
    if (kind === "speaking" && this.endpointing.isSpeaking) this.agentInterruptedUser += 1;
  }

  /**
   * The caller cut the agent off. If that was during the newest finished reply, its
   * history entry is cut to what the caller heard, as `recordAgentTurn` does for a reply
   * interrupted while it was still being generated.
   */
  private onAgentInterrupted(): void {
    const reply = this.lastReply;
    this.lastReply = null;
    if (reply === null) return;

    const entry = this.history[reply.index];
    if (entry?.role !== "agent" || entry.interrupted) return;

    this.history[reply.index] = {
      ...entry,
      text: spokenPrefix({
        text: entry.text,
        spokenMs: this.nowMs() - reply.audioStartedAtMs,
        speed: this.params.config.synthesizer.speed,
      }),
      interrupted: true,
    };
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
    this.lastReply = null;
    await this.voice.say(text, "speaking");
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
    this.takeHeldAcknowledgement();
    this.clearReplyWatchdog();
    this.finished();
  }

  /**
   * Closes everything, in an order chosen so nothing is billed after the call ends.
   *
   * `close` rather than `finish` on the transcriber: a final transcript is worth nothing on
   * a call that has ended, and an open socket still costs money.
   */
  private async teardown(): Promise<void> {
    this.clearTimers();
    await this.voice.close();
    await this.safely("close the MCP sessions", async () => {
      await this.mcp?.close();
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
      userInterruptedAgent: this.voice.interruptionCount(),
      agentInterruptedUser: this.agentInterruptedUser,
      medianResponseMs: medianMs,
      p95ResponseMs: p95Ms,
      // Guarded against a zero denominator: a caller who never spoke would otherwise
      // produce Infinity, which fails the numeric column on write.
      talkToListenRatio: this.userSpeechMs === 0 ? 0 : this.agentSpeechMs / this.userSpeechMs,
      answeredByVoicemail: this.answeredByVoicemail,
      usage: {
        sttSeconds: Math.round(this.userSpeechMs) / 1_000,
        llmInputTokens: this.llmInputTokens,
        llmOutputTokens: this.llmOutputTokens,
        ttsCharacters: this.voice.charactersSynthesized() + this.preparedCharacters,
        telephonySeconds: Math.round(durationMs / 1_000),
        providers: {
          stt: this.params.config.transcriber.provider,
          llm: this.params.config.llm.provider,
          tts: this.params.config.synthesizer.provider,
          telephony: this.params.direction === "web" ? "web" : this.params.config.telephonyProvider,
        },
      },
    };
    if (hangup.message !== undefined) outcome.errorMessage = hangup.message;
    if (this.transfer.state === "transferred") outcome.transferredTo = this.transfer.to;

    return outcome;
  }
}
