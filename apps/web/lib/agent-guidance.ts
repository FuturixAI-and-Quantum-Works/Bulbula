/**
 * The tuning knowledge from `agentConfigSchema`, as UI copy.
 *
 * Every value here is lifted from a comment in `packages/core/src/agent-config.ts`.
 * That is deliberate rather than duplicative: those comments are accumulated tuning
 * knowledge — the reason `endpointingMs` defaults to 200 and not 500 — and a
 * numeric input showing `200` with no context is unusable for someone who has never
 * tuned a voice agent. The schema explains itself to the next engineer; this
 * explains the same thing to the person configuring an agent.
 *
 * Kept as data in one module rather than inline in the tab components, so the two
 * cannot drift and a copy change is one edit. When the schema's reasoning changes,
 * change it here too.
 */

/**
 * A field's guidance: what the number does, and what happens at each end of the
 * range. The second half is what a bare hint always omits and is the part that
 * actually lets someone choose a value.
 */
export type FieldGuidance = {
  /** The visible control label. */
  label: string;
  /**
   * The explanation. Its first sentence is the one line shown under the control; the
   * rest is the reasoning, opened from "Why?". Written as one passage so the schema's
   * tuning notes stay readable in one place.
   */
  hint: string;
};

/** What a `Field` is given for one piece of guidance. */
export type GuidedFieldProps = {
  label: string;
  hint: string;
  why?: string;
};

/**
 * Splits a passage at the end of its first sentence.
 *
 * The break needs a capital letter or an opening quote after the full stop, so a
 * number like "1.0" or "0.2" inside a sentence does not end it early.
 */
const FIRST_SENTENCE_END = /^(.+?[.!?])\s+(?=[A-Z“"])/s;

/**
 * Turns a guidance entry into the props `Field` takes: a one-line hint and, when
 * there is more to say, the rest behind a "Why?" popover.
 *
 * Spread onto the field, `<Field {...guided(G.endpointingMs)} error={...}>`, so the
 * label, hint and reasoning stay together and a copy edit remains one edit here.
 * `note` is for the sentence that depends on state, such as "This provider has no
 * speaking-rate control", and is appended to the one-line hint so it stays visible
 * rather than hiding behind the popover.
 */
export function guided(entry: FieldGuidance, note?: string): GuidedFieldProps {
  const match = FIRST_SENTENCE_END.exec(entry.hint);
  const summary = match?.[1] ?? entry.hint;
  const rest = match === null ? "" : entry.hint.slice(match[0].length).trim();
  const hint = note === undefined ? summary : `${summary} ${note}`;
  return rest === "" ? { label: entry.label, hint } : { label: entry.label, hint, why: rest };
}

/** Formats milliseconds the way a person reading a call trace thinks about them. */
export function formatMs(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}s` : `${value}ms`;
}

/** Formats seconds as a duration, so 300 reads as "5m" rather than a bare number. */
export function formatSec(value: number): string {
  if (value < 60) {
    return `${value}s`;
  }
  const minutes = Math.floor(value / 60);
  const seconds = value % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}

/** A 0-to-1 fraction as a percentage, which is how these read in a provider's docs. */
export function formatFraction(value: number): string {
  return `${Math.round(value * 100)}%`;
}

// ------------------------------------------------------------------ transcriber

export const TRANSCRIBER_GUIDANCE = {
  provider: {
    label: "Provider",
    hint: "Which speech-to-text service transcribes the caller. Changing it changes the models available below.",
  },
  model: {
    label: "Model",
    hint: "Domain-tuned models beat the general ones when the call matches their domain, because they are trained on that audio.",
  },
  language: {
    label: "Expected language",
    hint: "Region matters as much as language: en-IN and en-US need different acoustic models to transcribe accurately. Leave it unset on a provider that detects language itself, which is what a multilingual agent needs.",
  },
  languageHints: {
    label: "Additional languages",
    hint: "Languages the caller might switch to mid-call. Only meaningful on a provider that can detect language mid-stream.",
  },
  keywords: {
    label: "Keywords",
    hint: "Words to bias recognition toward: product names, place names, anything a general model reliably mishears. Worth filling in — a mistranscribed order number derails the rest of the call.",
  },
  endpointingMs: {
    label: "Endpointing",
    hint: "How long the agent waits after speech stops before treating the turn as finished. The single most consequential number here. Below about 150ms, normal mid-sentence pauses start triggering responses; past 400ms the delay is audible as hesitation.",
  },
  vadThreshold: {
    label: "Voice activity threshold",
    hint: "How loud audio must be to count as speech. Higher helps on a noisy line and hurts on a quiet speaker.",
  },
  vadPrefixPaddingMs: {
    label: "Prefix padding",
    hint: "Audio kept from before speech was detected, so the first consonant is not clipped. Without it, “seven” is regularly transcribed as “eleven”.",
  },
  endOfTurnThreshold: {
    label: "End-of-turn confidence",
    hint: "Confidence at which the provider's own end-of-turn model ends the turn. Replaces the fixed silence timer with something that understands whether a sentence sounds finished. Only on providers that expose one.",
  },
  endOfTurnTimeoutMs: {
    label: "End-of-turn timeout",
    hint: "Hard ceiling on waiting for that signal, so a model that never commits cannot stall the call.",
  },
  noiseReduction: {
    label: "Provider noise reduction",
    hint: "Cleans up the inbound audio. Costs a little latency.",
  },
} as const satisfies Record<string, FieldGuidance>;

// ------------------------------------------------------------------------- llm

export const LLM_GUIDANCE = {
  provider: {
    label: "Provider",
    hint: "Which model service generates the agent's replies. Changing it changes the models available below.",
  },
  model: {
    label: "Model",
    hint: "On a phone call, time to first token matters more than reasoning depth for most agents.",
  },
  maxTokens: {
    label: "Reply length ceiling",
    hint: "Low by chat standards on purpose. Spoken replies should be one or two sentences, and a high ceiling mostly buys longer monologues that callers interrupt anyway. It also bounds worst-case latency, since the agent cannot finish speaking until generation ends.",
  },
  temperature: {
    label: "Temperature",
    hint: "0.2 rather than a neutral 1.0: a support agent repeating the same correct answer is the goal, and variation on a phone call reads as unreliability.",
  },
  topP: {
    label: "Top P",
    hint: "Caps the pool of tokens considered at each step. Usually left alone when temperature is already low.",
  },
  topK: {
    label: "Top K",
    hint: "Hard limit on candidate tokens per step. Supported by some providers only.",
  },
  presencePenalty: {
    label: "Presence penalty",
    hint: "Pushes the model toward introducing new topics rather than staying on one.",
  },
  frequencyPenalty: {
    label: "Frequency penalty",
    hint: "Discourages repeating the same phrasing, which is worth a little on a long call.",
  },
  reasoningEffort: {
    label: "Reasoning effort",
    hint: "How much the model deliberates before answering, on models that support it. Anything above low usually costs more latency than a phone call can absorb.",
  },
  verbosity: {
    label: "Verbosity",
    hint: "How much the model elaborates, on models that expose it.",
  },
  systemPrompt: {
    label: "System prompt",
    hint: "Who the agent is, what it is for, and what it must not do. The highest-leverage text in the whole configuration.",
  },
  systemPromptSuffix: {
    label: "Prompt suffix",
    hint: "Appended after the system prompt on every call. For instructions that change more often than the prompt itself.",
  },
} as const satisfies Record<string, FieldGuidance>;

// ----------------------------------------------------------------- synthesizer

export const VOICE_GUIDANCE = {
  provider: {
    label: "Provider",
    hint: "Which text-to-speech service the agent speaks with. Changing it changes the models and voices below.",
  },
  model: {
    label: "Model",
    hint: "The faster models cost noticeably less latency per turn, which the caller hears directly.",
  },
  voiceId: {
    label: "Voice",
    hint: "The provider's own voice identifier. Required before the agent can take a call.",
  },
  voiceName: {
    label: "Voice name",
    hint: "A readable label, so a list of agents can show the voice without calling the provider.",
  },
  stream: {
    label: "Stream audio",
    hint: "Effectively required: without it the agent stays silent for the whole synthesis, which adds most of a second to every single turn.",
  },
  bufferSize: {
    label: "Buffer size",
    hint: "Replies are spoken a sentence at a time. This is the most text held back when a sentence runs on without ending. Small values split it into fragments the voice cannot intone correctly; 220 is roughly a clause.",
  },
  voiceGender: {
    label: "Voice gender",
    hint: "So the agent speaks of itself in matching grammar. In Hindi a female voice says «कर रही हूँ», not «कर रहा हूँ». Filled in when the provider's list says; set it here when it does not.",
  },
  speed: {
    label: "Speaking rate",
    hint: "1 is the voice's natural pace.",
  },
  similarityBoost: {
    label: "Similarity",
    hint: "How closely the output tracks the reference voice. High values sound more like the voice and amplify its recording artifacts.",
  },
  stability: {
    label: "Stability",
    hint: "Consistency between generations. Low values are more expressive and occasionally mispronounce; high values are flatter and more reliable.",
  },
  styleExaggeration: {
    label: "Style exaggeration",
    hint: "Emotional emphasis, on providers that support it.",
  },
  caching: {
    label: "Cache synthesised audio",
    hint: "Reuses audio for text already spoken. The welcome message is identical on every call, so caching removes its synthesis latency entirely.",
  },
} as const satisfies Record<string, FieldGuidance>;

// ---------------------------------------------------------------- conversation

export const CONVERSATION_GUIDANCE = {
  welcomeMessage: {
    label: "Welcome message",
    hint: "Spoken the moment the call connects. Supports {variable} placeholders filled from the call's context.",
  },
  welcomeMessageDelayMs: {
    label: "Greeting delay",
    hint: "Silence held before the greeting. Non-zero is often right for outbound: many carriers connect the media path a beat before the callee hears anything, so a greeting at 0ms gets its first word clipped.",
  },
  discardPreWelcomeUtterance: {
    label: "Ignore speech during the greeting",
    hint: "Useful outbound, where the “hello?” overlapping the greeting is a reflex rather than an answer — treating it as the first user turn makes the agent respond to nothing.",
  },
  interruptionWordCount: {
    label: "Words needed to interrupt",
    hint: "A backstop against false interruptions: a cough or an “mm-hm” should not cut the agent off. 2 is the useful floor — 1 makes any noise an interruption, and above 3 the caller has to talk over the agent for a noticeable stretch to be heard.",
  },
  interruptionBackoffMs: {
    label: "Interruption backoff",
    hint: "After being interrupted, how long the agent waits before it may speak again. Zero lets it respond immediately, which can produce a rapid back-and-forth where both parties keep cutting each other off.",
  },
  incrementalDelayMs: {
    label: "Mid-sentence pause allowance",
    hint: "Extra wait for a caller who pauses mid-sentence. Layered on top of endpointing to catch the person who says “my order number is…” and then reads it off a screen — endpointing alone would treat that pause as the end of the turn.",
  },
  hangupAfterSilenceSec: {
    label: "Hang up after silence",
    hint: "Ends the call after this much unbroken silence.",
  },
  maxDurationSec: {
    label: "Maximum call duration",
    hint: "The longest a call may run before it is ended. A safety net: a stuck agent in a loop with a voicemail system would otherwise talk until the carrier gives up.",
  },
  allowModelHangup: {
    label: "Let the agent end the call",
    hint: "The model calls the end-call tool once the conversation is finished.",
  },
  checkIfUserOnline: {
    label: "Check the caller is still there",
    hint: "Asks rather than hanging up on someone who stepped away.",
  },
  userOnlineAfterSec: {
    label: "Ask after",
    hint: "How long a silence goes on before the agent checks.",
  },
  backchanneling: {
    label: "Backchanneling",
    hint: "Short acknowledgements (“mm-hm”, “right”) while the caller talks at length. Off by default: it makes an agent feel attentive during a long explanation and grating on short exchanges, so enable it for agents that mostly listen.",
  },
  backchannelingStartDelaySec: {
    label: "Start after",
    hint: "How long the caller must be talking before the first acknowledgement.",
  },
  backchannelingGapSec: {
    label: "Gap between",
    hint: "Minimum spacing, so the agent does not pepper the caller with them.",
  },
  useFillers: {
    label: "Filler sounds",
    hint: "Something to hear while a slow tool call runs, instead of dead air.",
  },
  ambientNoiseTrack: {
    label: "Ambient noise",
    hint: "Background room noise. Sounds like a gimmick and measurably is not: total silence behind a voice is the strongest cue that a caller is talking to a machine, and callers hang up on machines.",
  },
  noiseCancellationPercent: {
    label: "Noise cancellation",
    hint: "Noise suppression on the inbound leg.",
  },
  voicemailDetection: {
    label: "Voicemail detection",
    hint: "Detects an answering machine and stops, rather than delivering the whole script to a recording.",
  },
  voicemailDetectionWindowSec: {
    label: "Detection window",
    hint: "How long to keep watching before concluding a human answered.",
  },
  voicemailCheckIntervalSec: {
    label: "Check interval",
    hint: "How often to re-evaluate within that window.",
  },
  voicemailMinWords: {
    label: "Minimum words to judge",
    hint: "Voicemail greetings are long and uninterrupted, so a few words is not enough to tell one from a person saying hello.",
  },
  dtmfEnabled: {
    label: "Accept keypad input",
    hint: "On providers that report keypad presses on the media stream.",
  },
  autoReschedule: {
    label: "Retry automatically",
    hint: "Tries again when the callee is busy or does not answer.",
  },
  farewellMessage: {
    label: "Farewell message",
    hint: "Spoken immediately before hanging up, so the call does not end abruptly.",
  },
  userOnlineMessage: {
    label: "Still-there message",
    hint: "What the agent says when it checks whether a silent caller is still on the line.",
  },
  recordCalls: {
    label: "Record outbound calls",
    hint: "Asks the carrier to record the calls this agent places, and keeps the audio with the transcript. Inbound calls are not recorded. A call nobody can listen back to cannot be debugged. Recording law varies by country and some require every party's consent, which is yours to obtain. Tell callers in the greeting.",
  },
} as const satisfies Record<string, FieldGuidance>;

// ------------------------------------------------------------------ telephony

export const TELEPHONY_GUIDANCE = {
  provider: {
    label: "Telephony provider",
    hint: "Which carrier carries the call. This also fixes the audio format: Twilio streams 8kHz μ-law and the rest stream linear16, and the engine reads that rather than branching on the name.",
  },
  primaryLanguage: {
    label: "Primary language",
    hint: "Usually set by name on the Basics tab, which also sets the transcriber's. Type a tag here, such as hi-IN, only for a language that list does not have.",
  },
  additionalLanguages: {
    label: "Additional languages",
    hint: "Languages the agent may switch to mid-call.",
  },
  guardrailsEnabled: {
    label: "Enforce a calling window",
    hint: "Turn this off only for a callback the recipient explicitly asked for.",
  },
  callStartHour: {
    label: "Earliest hour",
    hint: "In the recipient's local time.",
  },
  callEndHour: {
    label: "Latest hour",
    hint: "A legal requirement in most jurisdictions, and the difference between a campaign and a complaint.",
  },
  fallbackTimezone: {
    label: "Fallback timezone",
    hint: "Used when the recipient's own timezone cannot be determined from their number.",
  },
} as const satisfies Record<string, FieldGuidance>;
