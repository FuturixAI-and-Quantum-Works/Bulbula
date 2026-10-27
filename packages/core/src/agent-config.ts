import { z } from "zod";
import {
  audioEncodingSchema,
  calendarProviderIdSchema,
  findProvider,
  isRunnable,
  llmProviderIdSchema,
  modelIdSchema,
  sttProviderIdSchema,
  telephonyProviderIdSchema,
  ttsProviderIdSchema,
  type ProviderKind,
} from "./provider-registry";
import { transferConfigSchema } from "./tool";

/**
 * The agent configuration: everything that determines how an agent behaves on a
 * call.
 *
 * Modelled on the real shape a production voice platform needs, with the field
 * names cleaned up. Bolna's own payload mixes conventions inside one object
 * (`hangup_after_LLMCall` beside `call_terminate`) and names several fields after
 * their implementation rather than their effect, which makes the UI harder to
 * label than it needs to be. Ours is camelCase throughout, and every duration
 * carries its unit in the name, because a bare `endpointing: 200` has been read
 * as seconds more than once.
 *
 * An agent config is versioned and immutable once a call starts. A call pins the
 * version it began with, so editing an agent never changes the behaviour of a
 * conversation already in progress.
 */

// ------------------------------------------------------------------ language

/**
 * A BCP 47 language tag.
 *
 * Region matters for both halves of the pipeline: `en-IN` and `en-US` need
 * different acoustic models to transcribe accurately and different voices to
 * sound right, so a bare `en` is accepted but discouraged.
 */
export const languageTagSchema = z
  .string()
  .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "Use a BCP 47 tag such as en-US, hi-IN, or es.");

export type LanguageTag = z.infer<typeof languageTagSchema>;

// --------------------------------------------------------------- transcriber

/**
 * How long the agent waits after speech stops before treating the turn as
 * finished.
 *
 * The single most consequential number in the whole config. Too low and the agent
 * interrupts someone drawing breath mid-sentence; too high and every exchange
 * feels sluggish. 200ms is a deliberate default: below about 150ms normal
 * mid-sentence pauses start triggering responses, and past 400ms the delay is
 * audible as hesitation.
 */
const endpointingMsSchema = z.number().int().min(50).max(2000).default(200);

export const transcriberConfigSchema = z.object({
  provider: sttProviderIdSchema,
  model: modelIdSchema,
  /**
   * Expected language. Omit it for a provider that detects language itself,
   * which is what a multilingual agent needs.
   */
  language: languageTagSchema.optional(),
  /**
   * Additional languages the caller might switch to. Only meaningful on a
   * provider that can detect language mid-stream.
   */
  languageHints: z.array(languageTagSchema).max(10).default([]),
  /**
   * Words to bias recognition toward: product names, place names, anything a
   * general model reliably mishears. Worth filling in, since a mistranscribed
   * order number derails the rest of the call.
   */
  keywords: z.array(z.string().min(1).max(80)).max(100).default([]),
  endpointingMs: endpointingMsSchema,
  /**
   * Voice activity threshold, 0 to 1. Higher values need louder audio to count
   * as speech, which helps on a noisy line and hurts on a quiet speaker.
   */
  vadThreshold: z.number().min(0).max(1).default(0.5),
  /**
   * Audio kept from before speech was detected, so the first consonant is not
   * clipped. Without it, "seven" is regularly transcribed as "eleven".
   */
  vadPrefixPaddingMs: z.number().int().min(0).max(1000).default(300),
  /**
   * Confidence at which a provider's own end-of-turn model ends the turn, for
   * providers that expose one. Replaces the fixed silence timer with something
   * that understands whether a sentence sounds finished.
   */
  endOfTurnThreshold: z.number().min(0).max(1).optional(),
  /**
   * Hard ceiling on waiting for the provider's end-of-turn signal, so a model
   * that never commits cannot stall the call.
   */
  endOfTurnTimeoutMs: z.number().int().min(100).max(5000).optional(),
  /** Provider-side noise reduction. Costs a little latency. */
  noiseReduction: z.boolean().default(false),
  encoding: audioEncodingSchema.optional(),
  sampleRate: z.union([z.literal(8000), z.literal(16000), z.literal(24000)]).optional(),
});

export type TranscriberConfig = z.infer<typeof transcriberConfigSchema>;

// ----------------------------------------------------------------------- llm

export const reasoningEfforts = ["none", "minimal", "low", "medium", "high"] as const;
export const reasoningEffortSchema = z.enum(reasoningEfforts);
export type ReasoningEffort = z.infer<typeof reasoningEffortSchema>;

export const verbositySchema = z.enum(["low", "medium", "high"]);

export const llmConfigSchema = z.object({
  provider: llmProviderIdSchema,
  model: modelIdSchema,
  /**
   * Ceiling on one reply.
   *
   * Low by voice standards on purpose. Spoken replies should be one or two
   * sentences, and a high ceiling mostly buys longer monologues that callers
   * interrupt anyway. It also bounds worst-case latency, since the agent cannot
   * finish speaking until generation ends.
   */
  maxTokens: z.number().int().min(16).max(4096).default(250),
  /**
   * 0.2 rather than a neutral 1.0. A support agent repeating the same correct
   * answer is the goal, and variation on a phone call reads as unreliability.
   */
  temperature: z.number().min(0).max(2).default(0.2),
  topP: z.number().min(0).max(1).default(0.9),
  topK: z.number().int().min(0).max(200).optional(),
  presencePenalty: z.number().min(-2).max(2).default(0),
  frequencyPenalty: z.number().min(-2).max(2).default(0),
  /**
   * How much the model deliberates before answering, on models that support it.
   * Anything above `low` usually costs more latency than a phone call can absorb.
   */
  reasoningEffort: reasoningEffortSchema.optional(),
  verbosity: verbositySchema.optional(),
  /** Extra instructions appended after the system prompt, per call. */
  systemPromptSuffix: z.string().max(4000).optional(),
});

export type LlmConfig = z.infer<typeof llmConfigSchema>;

// --------------------------------------------------------------- synthesizer

export const synthesizerConfigSchema = z.object({
  provider: ttsProviderIdSchema,
  model: modelIdSchema,
  /** The provider's own voice identifier. */
  voiceId: z
    .string()
    // Worded for the person reading it beside the voice picker. The default config
    // ships an empty id, and so do older stored versions, so this is the message a
    // user meets on their first save.
    .min(1, "Choose a voice. The agent cannot take a call without one.")
    .max(200, "Use 200 characters or fewer."),
  /** Human-readable name, stored so the UI can show it without a provider call. */
  voiceName: z.string().max(200).optional(),
  /**
   * Whether the voice sounds like a woman or a man, so the agent speaks of itself in
   * matching grammar. Hindi and most Indian languages mark it on verbs: a female voice
   * saying "मैं कर रहा हूँ" sounds wrong to every caller. Filled in from the provider's
   * catalogue when it says, and otherwise set by hand, since many catalogues do not.
   */
  voiceGender: z.enum(["female", "male", "neutral"]).optional(),
  /**
   * Stream audio as it is generated rather than waiting for the full utterance.
   * Effectively required: without it the agent stays silent for the whole
   * synthesis, which adds most of a second to every single turn.
   */
  stream: z.boolean().default(true),
  /**
   * The most text held back from synthesis while a sentence has not ended.
   *
   * Replies go to the voice a sentence at a time, so this only matters for a sentence
   * that runs on. Small values cut such a sentence into fragments the voice cannot
   * intone correctly; 220 is roughly a clause, enough context for natural stress.
   */
  bufferSize: z.number().int().min(20).max(1000).default(220),
  /** Speaking rate, 1 being the voice's natural pace. */
  speed: z.number().min(0.5).max(2).default(1),
  /**
   * How closely the output tracks the reference voice, on providers that expose
   * it. High values sound more like the voice and amplify its recording artifacts.
   */
  similarityBoost: z.number().min(0).max(1).optional(),
  /**
   * Consistency between generations. Low values are more expressive and
   * occasionally mispronounce; high values are flatter and more reliable.
   */
  stability: z.number().min(0).max(1).optional(),
  /** Emotional exaggeration, on providers that support it. */
  styleExaggeration: z.number().min(0).max(1).optional(),
  /**
   * Reuse synthesised audio for text we have already spoken. The welcome message
   * is identical on every call, so caching removes its synthesis latency
   * entirely.
   */
  caching: z.boolean().default(true),
});

export type SynthesizerConfig = z.infer<typeof synthesizerConfigSchema>;

// ------------------------------------------------------- conversation policy

/**
 * Per-language text, keyed by BCP 47 tag.
 *
 * A record rather than a single string because a multilingual agent needs the
 * same message in each language it speaks, and picking one at call time is
 * cheaper than re-translating mid-call.
 */
const localizedTextSchema = z.record(languageTagSchema, z.string().max(1000));

export const conversationConfigSchema = z.object({
  /**
   * Spoken the moment the call connects. Supports `{variable}` placeholders
   * filled from the call's context.
   */
  welcomeMessage: z.string().max(1000).default(""),
  /**
   * Silence held before the greeting.
   *
   * Non-zero is often right for outbound: many carriers connect the media path a
   * beat before the callee actually hears anything, so a greeting at 0ms gets its
   * first word clipped.
   */
  welcomeMessageDelayMs: z.number().int().min(0).max(5000).default(0),
  /**
   * Ignore anything the caller says before the greeting finishes.
   *
   * Useful on outbound calls, where the "hello?" that overlaps the greeting is a
   * reflex rather than an answer, and treating it as the first user turn makes
   * the agent respond to nothing.
   */
  discardPreWelcomeUtterance: z.boolean().default(false),

  /**
   * Words the caller must say before the agent stops talking.
   *
   * A backstop against false interruptions. A cough or a "mm-hm" should not cut
   * the agent off mid-sentence, so a real interruption has to be at least this
   * many words. 2 is the useful floor: 1 makes any noise an interruption, and
   * anything above 3 means the caller has to talk over the agent for a
   * noticeable stretch to be heard.
   */
  interruptionWordCount: z.number().int().min(1).max(10).default(2),
  /**
   * After being interrupted, how long the agent waits before it may speak again.
   * Zero lets it respond immediately, which can produce a rapid back-and-forth
   * where both parties keep cutting each other off.
   */
  interruptionBackoffMs: z.number().int().min(0).max(2000).default(0),
  /**
   * Extra wait added for a caller who pauses mid-sentence.
   *
   * Layered on top of endpointing to catch the person who says "my order number
   * is..." and then reads it off a screen. Endpointing alone would treat that
   * pause as the end of the turn.
   */
  incrementalDelayMs: z.number().int().min(0).max(3000).default(300),

  /** End the call after this much unbroken silence. */
  hangupAfterSilenceSec: z.number().int().min(5).max(120).default(15),
  /**
   * Hard ceiling on call duration.
   *
   * Both a cost control and a safety net: a stuck agent in a loop with a
   * voicemail system will otherwise talk until the carrier gives up, and every
   * second is billed.
   */
  maxDurationSec: z.number().int().min(30).max(3600).default(300),
  /** Let the model end the call itself by calling the end-call tool. */
  allowModelHangup: z.boolean().default(true),
  /** Spoken immediately before hanging up, so the call does not end abruptly. */
  farewellMessage: localizedTextSchema.optional(),
  /**
   * Where the model may hand the caller over to. Setting it is what offers the model the
   * transfer tool; there is no separate switch.
   */
  transfer: transferConfigSchema.optional(),
  /**
   * Ask the carrier to record outbound calls. The carrier stores the audio and the worker
   * copies it into our storage after the call.
   *
   * On by default, because a call nobody can listen back to cannot be debugged. Recording
   * law varies by jurisdiction and some require every party's consent, which is the
   * operator's to obtain.
   */
  recordCalls: z.boolean().default(true),

  /**
   * Check whether a silent caller is still there, rather than hanging up on
   * someone who stepped away.
   */
  checkIfUserOnline: z.boolean().default(true),
  userOnlineMessage: localizedTextSchema.optional(),
  userOnlineAfterSec: z.number().int().min(3).max(60).default(10),

  /**
   * Short acknowledgements ("mm-hm", "right") while the caller talks at length.
   *
   * Off by default. It makes an agent feel attentive during a long explanation
   * and grating on short exchanges, so it is worth enabling only for agents that
   * mostly listen.
   */
  backchanneling: z.boolean().default(false),
  backchannelingStartDelaySec: z.number().int().min(1).max(30).default(5),
  backchannelingGapSec: z.number().int().min(1).max(60).default(5),
  /** Filler sounds while waiting on a slow tool call, instead of dead air. */
  useFillers: z.boolean().default(false),

  /**
   * Background room noise.
   *
   * Sounds like a gimmick and measurably is not: total silence behind a voice is
   * the strongest cue that a caller is talking to a machine, and callers hang up
   * on machines.
   */
  ambientNoiseTrack: z.string().max(100).optional(),
  /** Noise suppression on the inbound leg, as a percentage. */
  noiseCancellationPercent: z.number().int().min(0).max(100).optional(),

  /**
   * Detect an answering machine and stop rather than delivering the whole script
   * to a recording.
   */
  voicemailDetection: z.boolean().default(false),
  /** How long to keep watching for voicemail before concluding a human answered. */
  voicemailDetectionWindowSec: z.number().min(5).max(60).default(30),
  /** How often to re-evaluate within that window. */
  voicemailCheckIntervalSec: z.number().min(1).max(30).default(7),
  /**
   * Words needed before judging. Voicemail greetings are long and uninterrupted,
   * so a few words is not enough to tell one from a person saying hello.
   */
  voicemailMinWords: z.number().int().min(3).max(50).default(7),

  /** Accept keypad input, on providers that report it. */
  dtmfEnabled: z.boolean().default(false),
  /** Retry automatically when the callee is busy or does not answer. */
  autoReschedule: z.boolean().default(false),
});

export type ConversationConfig = z.infer<typeof conversationConfigSchema>;

// ---------------------------------------------------------------- guardrails

export const callGuardrailsSchema = z.object({
  /**
   * Earliest and latest hour to place an outbound call, in the recipient's local
   * time. Both a legal requirement in most jurisdictions and the difference
   * between a campaign and a complaint.
   */
  callStartHour: z.number().int().min(0).max(23).default(9),
  callEndHour: z.number().int().min(0).max(23).default(21),
  /** IANA zone used when the recipient's own timezone cannot be determined. */
  fallbackTimezone: z.string().min(1).max(60).default("UTC"),
  /** Skip the window entirely. For a callback the recipient explicitly asked for. */
  enabled: z.boolean().default(true),
});

export type CallGuardrails = z.infer<typeof callGuardrailsSchema>;

// ----------------------------------------------------------------- MCP tools

/** The tools of one MCP server an agent may call. An empty list turns them all off. */
export const mcpToolChoiceSchema = z.object({
  serverId: z.string().uuid(),
  tools: z.array(z.string().min(1).max(128)).max(100),
});

export type McpToolChoice = z.infer<typeof mcpToolChoiceSchema>;

/**
 * Whether an agent may call one tool of a server. A server the agent has made no
 * choice for offers all of its tools.
 */
export function isMcpToolAllowed(
  choices: readonly McpToolChoice[],
  serverId: string,
  toolName: string,
): boolean {
  const choice = choices.find((entry) => entry.serverId === serverId);
  return choice === undefined || choice.tools.includes(toolName);
}

// ------------------------------------------------------------------ calendar

const clockTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time such as 09:30.");

/**
 * When appointments can be booked, for a calendar that has no booking pages of its own.
 *
 * Cal.com and Calendly hold their own hours and lengths in each event type. A Google
 * calendar is only a list of events, so the agent needs to be told how long a visit is and
 * when the clinic is open; free times are those hours minus whatever is already in the
 * calendar. One set of sessions applies to every chosen day, which covers a clinic open
 * 10 to 1 and 5 to 8 from Monday to Saturday.
 */
export const calendarScheduleSchema = z.object({
  /** How long one appointment is, and so how far apart free times are. */
  slotMinutes: z.number().int().min(5).max(480),
  /** The days it is open, 0 for Sunday to 6 for Saturday. */
  days: z
    .array(z.number().int().min(0).max(6))
    .min(1, "Choose at least one day.")
    .max(7),
  /** The sessions it is open each of those days, in the calendar's time zone. */
  windows: z
    .array(
      z
        .object({ start: clockTimeSchema, end: clockTimeSchema })
        .refine((window) => window.start < window.end, "A session must end after it starts."),
    )
    .min(1, "Add the hours you are open.")
    .max(4),
});

export type CalendarSchedule = z.infer<typeof calendarScheduleSchema>;

/** What a new Google calendar starts with: half-hour visits, Monday to Saturday, 10 to 7. */
export const defaultCalendarSchedule: CalendarSchedule = {
  slotMinutes: 30,
  days: [1, 2, 3, 4, 5, 6],
  windows: [{ start: "10:00", end: "19:00" }],
};

export const calendarConfigSchema = z.object({
  provider: calendarProviderIdSchema,
  /**
   * The event type to book: Cal.com's numeric id as text, Calendly's event type URI, or
   * the Google calendar's id. Text for all, so one field serves every provider.
   */
  eventTypeId: z.string().trim().min(1, "Choose the appointment type to book.").max(500),
  /** Its name, stored so the dashboard can show it without asking the provider. */
  eventTypeName: z.string().max(200).optional(),
  /**
   * The IANA time zone free times are read out in and a booking is made in, such as
   * Asia/Kolkata. The caller hears "10 in the morning", which means nothing without one.
   */
  timeZone: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .refine((zone) => {
      // An unknown zone throws a RangeError, which is the whole test.
      try {
        return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone !== "";
      } catch {
        return false;
      }
    }, "Choose a time zone such as Asia/Kolkata."),
  /**
   * Visit length and opening hours, for a calendar with no booking pages of its own
   * (Google). Ignored by Cal.com and Calendly, whose event types carry both.
   */
  schedule: calendarScheduleSchema.optional(),
});

export type CalendarConfig = z.infer<typeof calendarConfigSchema>;

// -------------------------------------------------------------- agent config

export const agentConfigSchema = z.object({
  transcriber: transcriberConfigSchema,
  llm: llmConfigSchema,
  synthesizer: synthesizerConfigSchema,
  conversation: conversationConfigSchema,
  telephonyProvider: telephonyProviderIdSchema,
  guardrails: callGuardrailsSchema.optional(),
  /**
   * The agent's primary language. Separate from the transcriber's, which may be
   * unset for auto-detection, and from the voice's, which is fixed by the voice.
   */
  primaryLanguage: languageTagSchema.default("en-US"),
  /** Additional languages the agent may switch to mid-call. */
  additionalLanguages: z.array(languageTagSchema).max(10).default([]),
  /** Knowledge bases the agent may retrieve from. */
  knowledgeBaseIds: z.array(z.string().uuid()).max(20).default([]),
  /** Tools the agent may call. */
  toolIds: z.array(z.string().uuid()).max(50).default([]),
  /**
   * Whether the agent may search the web mid-call, through the workspace's connected
   * search provider. Off by default: a search adds a second or more to the turn it is
   * used in, and an agent with a narrow job is better off not wandering.
   */
  webSearch: z.boolean().default(false),
  /** The workspace's MCP servers whose tools the agent may call. */
  mcpServerIds: z.array(z.string().uuid()).max(10).default([]),
  /**
   * Which of a server's tools this agent may call, by the server's own tool names. A
   * server with no entry offers every tool it has, which is what an agent saved before
   * this field existed gets. An app like HubSpot lists dozens of tools; an agent on a
   * call is faster and safer with the few its job needs, and two agents on the same
   * server can need different ones.
   */
  mcpToolChoices: z.array(mcpToolChoiceSchema).max(10).default([]),
  /**
   * The calendar the agent checks free times in and books appointments into, through the
   * workspace's connected calendar provider. Absent means the agent cannot book.
   */
  calendar: calendarConfigSchema.optional(),
});

export type AgentConfig = z.infer<typeof agentConfigSchema>;

type ProviderSlot = {
  readonly path: readonly string[];
  readonly kind: ProviderKind;
  readonly noun: string;
  readonly idIn: (config: AgentConfig) => string;
};

const providerSlots: readonly ProviderSlot[] = [
  {
    path: ["transcriber", "provider"],
    kind: "stt",
    noun: "transcription",
    idIn: (config) => config.transcriber.provider,
  },
  { path: ["llm", "provider"], kind: "llm", noun: "model", idIn: (config) => config.llm.provider },
  {
    path: ["synthesizer", "provider"],
    kind: "tts",
    noun: "voice",
    idIn: (config) => config.synthesizer.provider,
  },
  {
    path: ["telephonyProvider"],
    kind: "telephony",
    noun: "telephony",
    idIn: (config) => config.telephonyProvider,
  },
];

/**
 * An agent config whose every provider can run a call today.
 *
 * Applied when a config is written, not when one is read. `agentConfigSchema` still
 * accepts every catalogue id, so a version saved before a provider lost its runnable
 * status keeps loading, and the engine reports it as unsupported at call time.
 */
export const runnableAgentConfigSchema = agentConfigSchema.superRefine((config, ctx) => {
  for (const slot of providerSlots) {
    const id = slot.idIn(config);
    if (!isRunnable(slot.kind, id)) {
      ctx.addIssue({
        code: "custom",
        path: [...slot.path],
        message: `Bulbula cannot run calls on ${findProvider(slot.kind, id)?.name ?? id} yet. Choose a different ${slot.noun} provider.`,
      });
    }
  }
});

/**
 * A config that works on a real call without any user input.
 *
 * Every provider here is one a new workspace is most likely to have a key for,
 * and the tuning values are the tested defaults rather than the middle of each
 * range. A new agent should be callable before it is configured.
 */
export const defaultAgentConfig = {
  transcriber: {
    provider: "deepgram",
    model: "nova-3",
    language: "en-US",
    languageHints: [],
    keywords: [],
    endpointingMs: 200,
    vadThreshold: 0.5,
    vadPrefixPaddingMs: 300,
    noiseReduction: false,
  },
  llm: {
    provider: "openai",
    model: "gpt-4.1-mini",
    maxTokens: 250,
    temperature: 0.2,
    topP: 0.9,
    presencePenalty: 0,
    frequencyPenalty: 0,
  },
  synthesizer: {
    provider: "elevenlabs",
    model: "eleven_turbo_v2_5",
    voiceId: "",
    stream: true,
    bufferSize: 220,
    speed: 1,
    caching: true,
  },
  conversation: {
    welcomeMessage: "",
    welcomeMessageDelayMs: 0,
    discardPreWelcomeUtterance: false,
    interruptionWordCount: 2,
    interruptionBackoffMs: 0,
    incrementalDelayMs: 300,
    hangupAfterSilenceSec: 15,
    maxDurationSec: 300,
    allowModelHangup: true,
    recordCalls: true,
    checkIfUserOnline: true,
    userOnlineAfterSec: 10,
    backchanneling: false,
    backchannelingStartDelaySec: 5,
    backchannelingGapSec: 5,
    useFillers: false,
    voicemailDetection: false,
    voicemailDetectionWindowSec: 30,
    voicemailCheckIntervalSec: 7,
    voicemailMinWords: 7,
    dtmfEnabled: false,
    autoReschedule: false,
  },
  telephonyProvider: "twilio",
  primaryLanguage: "en-US",
  additionalLanguages: [],
  knowledgeBaseIds: [],
  toolIds: [],
  webSearch: false,
  mcpServerIds: [],
  mcpToolChoices: [],
} satisfies AgentConfig;
