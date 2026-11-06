import { z } from "zod";
import { defaultAgentConfig, jsonValueSchema, type AgentConfig, type JsonValue } from "@voxai/core";
import { withAgentLanguage } from "./agent-languages";
import { transcriberBaseline } from "./agent-setup";

/**
 * The agent settings that live behind "Advanced settings", grouped into the sections the
 * sheet shows.
 *
 * One table drives all of it: the sheet renders its sections from it, counts how many
 * settings in each differ from a fresh agent, filters on the sheet's search, resets to
 * defaults, and tells a refused save which section to open. Adding a setting means adding
 * a row here and a control in that section, and nothing else counts or searches it.
 *
 * Paths are dotted and start at `config`, the same spelling the save action uses for its
 * field errors, so an error path and a setting path compare directly.
 */

export const ADVANCED_SECTION_IDS = [
  "listening",
  "replies",
  "voice-tuning",
  "turn-taking",
  "call-limits",
  "phone-behaviour",
] as const;

export type AdvancedSectionId = (typeof ADVANCED_SECTION_IDS)[number];

export type AdvancedSetting = {
  /** Dotted path from `config`, such as `config.transcriber.endpointingMs`. */
  readonly path: string;
  readonly label: string;
  /** Other words someone might type to find it. */
  readonly keywords: readonly string[];
  /**
   * Paths of fields inside this setting that the save can refuse on their own, such as the
   * hours inside the calling window. The setting's own path is always checked.
   */
  readonly errorPaths?: readonly string[];
};

export type AdvancedSection = {
  readonly id: AdvancedSectionId;
  readonly title: string;
  readonly summary: string;
  readonly settings: readonly AdvancedSetting[];
};

/**
 * Kept as a literal (`as const`) before it is widened below, so the sections can type
 * their control tables against the exact paths listed here: a registry row with no
 * control, or a control with no row, is then a compile error instead of a setting that
 * silently never shows or never counts. See `SectionPath`.
 */
const SECTION_TABLE = [
  {
    id: "listening",
    title: "Listening",
    summary: "How the agent hears the caller and decides they have finished.",
    settings: [
      {
        path: "config.transcriber.language",
        label: "Recognition language",
        keywords: ["language", "detect", "locale"],
      },
      {
        path: "config.transcriber.languageHints",
        label: "Other languages to listen for",
        keywords: ["languages", "hints", "switch", "multilingual"],
      },
      {
        path: "config.transcriber.keywords",
        label: "Words to listen for",
        keywords: ["vocabulary", "names", "terms", "boost", "keyterms"],
      },
      {
        path: "config.transcriber.endpointingMs",
        label: "Pause before it replies",
        keywords: ["silence", "endpoint", "wait", "delay", "finished"],
      },
      {
        path: "config.transcriber.vadThreshold",
        label: "Speech sensitivity",
        keywords: ["vad", "voice activity", "threshold", "volume", "quiet"],
      },
      {
        path: "config.transcriber.vadPrefixPaddingMs",
        label: "Audio kept before speech",
        keywords: ["padding", "clipped", "first word"],
      },
      {
        path: "config.transcriber.noiseReduction",
        label: "Reduce background noise",
        keywords: ["noise", "clean", "suppress"],
      },
      {
        path: "config.transcriber.endOfTurnThreshold",
        label: "Provider's end-of-turn model",
        keywords: ["turn", "model", "sentence", "finished", "confidence", "threshold"],
      },
      {
        path: "config.transcriber.endOfTurnTimeoutMs",
        label: "Longest wait for end of turn",
        keywords: ["turn", "timeout", "stall"],
      },
      {
        path: "config.conversation.noiseCancellationPercent",
        label: "Suppress noise on the caller's line",
        keywords: ["noise", "cancellation", "line"],
      },
    ],
  },
  {
    id: "replies",
    title: "Replies",
    summary: "How long, how varied and how careful the model's answers are.",
    settings: [
      {
        path: "config.llm.maxTokens",
        label: "Longest reply",
        keywords: ["tokens", "length", "short", "max"],
      },
      {
        path: "config.llm.temperature",
        label: "Variation (temperature)",
        keywords: ["temperature", "creativity", "random", "consistent"],
      },
      {
        path: "config.llm.topP",
        label: "Word choice breadth (top P)",
        keywords: ["top p", "nucleus", "sampling"],
      },
      {
        path: "config.llm.presencePenalty",
        label: "Avoid repeating topics",
        keywords: ["presence", "penalty", "repeat"],
      },
      {
        path: "config.llm.frequencyPenalty",
        label: "Avoid repeating words",
        keywords: ["frequency", "penalty", "repeat"],
      },
      {
        path: "config.llm.reasoningEffort",
        label: "Thinking before answering",
        keywords: ["reasoning", "effort", "deliberate", "latency"],
      },
      {
        path: "config.llm.systemPromptSuffix",
        label: "Extra instructions after the prompt",
        keywords: ["suffix", "prompt", "append", "instructions"],
      },
    ],
  },
  {
    id: "voice-tuning",
    title: "Voice tuning",
    summary: "Pace and expression of the chosen voice.",
    settings: [
      {
        path: "config.synthesizer.speed",
        label: "Speaking speed",
        keywords: ["rate", "pace", "fast", "slow"],
      },
      {
        path: "config.synthesizer.stability",
        label: "Stability",
        keywords: ["consistent", "expressive", "variation"],
      },
      {
        path: "config.synthesizer.similarityBoost",
        label: "Similarity to the voice",
        keywords: ["similarity", "boost", "clarity"],
      },
      {
        path: "config.synthesizer.bufferSize",
        label: "Text held before speaking",
        keywords: ["buffer", "sentence", "fragment"],
      },
      {
        path: "config.synthesizer.stream",
        label: "Stream audio while generating",
        keywords: ["streaming", "latency"],
      },
      {
        path: "config.synthesizer.caching",
        label: "Reuse audio it has spoken before",
        keywords: ["cache", "greeting", "repeat"],
      },
    ],
  },
  {
    id: "turn-taking",
    title: "Turn taking",
    summary: "Greeting timing, interruptions and the little sounds in between.",
    settings: [
      {
        path: "config.conversation.welcomeMessageDelayMs",
        label: "Wait before the greeting",
        keywords: ["greeting", "welcome", "delay", "clipped"],
      },
      {
        path: "config.conversation.discardPreWelcomeUtterance",
        label: "Ignore speech during the greeting",
        keywords: ["greeting", "hello", "outbound", "overlap"],
      },
      {
        path: "config.conversation.interruptionWordCount",
        label: "Words that count as an interruption",
        keywords: ["interrupt", "barge", "cough"],
      },
      {
        path: "config.conversation.interruptionBackoffMs",
        label: "Pause after being interrupted",
        keywords: ["interrupt", "backoff", "wait"],
      },
      {
        path: "config.conversation.incrementalDelayMs",
        label: "Extra wait for mid-sentence pauses",
        keywords: ["pause", "incremental", "reading", "digits"],
      },
      {
        path: "config.conversation.backchanneling",
        label: 'Say "mm-hm" while listening',
        keywords: ["backchannel", "acknowledge", "attentive"],
      },
      {
        path: "config.conversation.backchannelingStartDelaySec",
        label: 'First "mm-hm" after',
        keywords: ["backchannel", "start", "delay"],
      },
      {
        path: "config.conversation.backchannelingGapSec",
        label: 'Gap between "mm-hm"s',
        keywords: ["backchannel", "gap", "interval"],
      },
      {
        path: "config.conversation.useFillers",
        label: "Filler sounds while it works",
        keywords: ["filler", "um", "tool", "dead air"],
      },
    ],
  },
  {
    id: "call-limits",
    title: "Call limits",
    summary: "When a call ends, and how the agent checks the caller is still there.",
    settings: [
      {
        path: "config.conversation.maxDurationSec",
        label: "Longest call",
        keywords: ["duration", "limit", "maximum", "length", "time"],
      },
      {
        path: "config.conversation.hangupAfterSilenceSec",
        label: "Hang up after silence",
        keywords: ["silence", "idle", "hangup", "quiet"],
      },
      {
        path: "config.conversation.checkIfUserOnline",
        label: "Check the caller is still there",
        keywords: ["online", "present", "still there", "silent"],
      },
      {
        path: "config.conversation.userOnlineAfterSec",
        label: "Check after silence of",
        keywords: ["online", "silent", "seconds"],
      },
      {
        path: "config.conversation.userOnlineMessage",
        label: "What it says to check",
        keywords: ["online", "message", "are you there"],
      },
      {
        path: "config.conversation.allowModelHangup",
        label: "Let the agent end the call",
        keywords: ["hangup", "end call", "finish"],
      },
      {
        path: "config.conversation.farewellMessage",
        label: "Goodbye line",
        keywords: ["farewell", "goodbye", "bye", "end"],
      },
    ],
  },
  {
    id: "phone-behaviour",
    title: "Phone behaviour",
    summary: "Recording, voicemail, keypad input, retries and calling hours.",
    settings: [
      {
        path: "config.conversation.recordCalls",
        label: "Record calls",
        keywords: ["recording", "audio", "consent"],
      },
      {
        path: "config.conversation.voicemailDetection",
        label: "Detect voicemail",
        keywords: ["answering machine", "voicemail", "outbound"],
      },
      {
        path: "config.conversation.voicemailDetectionWindowSec",
        label: "Watch for voicemail for",
        keywords: ["voicemail", "window", "seconds"],
      },
      {
        path: "config.conversation.voicemailCheckIntervalSec",
        label: "Check for voicemail every",
        keywords: ["voicemail", "interval"],
      },
      {
        path: "config.conversation.voicemailMinWords",
        label: "Words before judging voicemail",
        keywords: ["voicemail", "words", "minimum"],
      },
      {
        path: "config.conversation.dtmfEnabled",
        label: "Accept keypad input",
        keywords: ["dtmf", "keypad", "digits", "touch tone"],
      },
      {
        path: "config.conversation.autoReschedule",
        label: "Retry when nobody answers",
        keywords: ["reschedule", "retry", "busy", "no answer"],
      },
      {
        path: "config.guardrails",
        label: "Calling hours",
        keywords: [
          "hours",
          "window",
          "time zone",
          "timezone",
          "outbound",
          "guardrails",
          "start",
          "end",
        ],
        errorPaths: [
          "config.guardrails.callStartHour",
          "config.guardrails.callEndHour",
          "config.guardrails.fallbackTimezone",
        ],
      },
    ],
  },
] as const satisfies readonly AdvancedSection[];

export const ADVANCED_SECTIONS: readonly AdvancedSection[] = SECTION_TABLE;

type Sections = typeof SECTION_TABLE;

/** Every setting path in the table, as the literal strings. */
export type AdvancedPath = Sections[number]["settings"][number]["path"];

/** The paths of one section's settings. A control table typed with this must cover them all. */
export type SectionPath<Id extends AdvancedSectionId> = Extract<
  Sections[number],
  { readonly id: Id }
>["settings"][number]["path"];

/** A section by id. Every id in `ADVANCED_SECTION_IDS` has one, so a miss is a broken table. */
export function sectionById(id: AdvancedSectionId): AdvancedSection {
  const found = ADVANCED_SECTIONS.find((section) => section.id === id);
  if (found === undefined) {
    throw new Error(`The advanced settings table has no "${id}" section.`);
  }
  return found;
}

export function findSetting(path: string): AdvancedSetting | undefined {
  for (const section of ADVANCED_SECTIONS) {
    const found = section.settings.find((setting) => setting.path === path);
    if (found !== undefined) return found;
  }
  return undefined;
}

// ------------------------------------------------------------------- reading

type JsonObject = { readonly [key: string]: JsonValue };

const jsonObjectSchema = z.record(z.string(), jsonValueSchema);

/** A config as plain JSON, which is how its settings are compared and rewritten by path. */
function toJson(config: AgentConfig): JsonObject {
  return jsonObjectSchema.parse(JSON.parse(JSON.stringify(config)));
}

/** The value at a `config.` path, or undefined when any step is missing. */
function readPath(root: JsonObject, path: string): JsonValue | undefined {
  let current: JsonValue | undefined = root;
  for (const key of path.split(".").slice(1)) {
    const nested = jsonObjectSchema.safeParse(current);
    if (!nested.success) return undefined;
    current = nested.data[key];
  }
  return current;
}

/**
 * What a fresh agent has in the same language and on the same speech provider. Judging
 * against that rather than the bare defaults keeps a Hindi agent's recognition language
 * and Sarvam's longer pause from reading as edits nobody made.
 */
export function baselineFor(config: AgentConfig): AgentConfig {
  const base = withAgentLanguage(defaultAgentConfig, config.primaryLanguage);
  return {
    ...base,
    transcriber: {
      ...base.transcriber,
      ...transcriberBaseline(config.primaryLanguage, config.transcriber.provider),
    },
  };
}

const switchedOffWindowSchema = z.object({ enabled: z.literal(false) });

/**
 * What a setting amounts to, for comparing. A calling window that is switched off does
 * nothing, which is what having no window means, so it reads as absent: switching it on
 * and off again leaves nothing changed even though the hours chosen are kept in the config.
 */
function effectiveValue(root: JsonObject, path: string): JsonValue | undefined {
  const value = readPath(root, path);
  if (path === "config.guardrails" && switchedOffWindowSchema.safeParse(value).success) {
    return undefined;
  }
  return value;
}

/** Whether a setting differs from the baseline. An unset optional equals an absent one. */
function isChanged(current: JsonObject, baseline: JsonObject, setting: AdvancedSetting): boolean {
  return (
    JSON.stringify(effectiveValue(current, setting.path) ?? null) !==
    JSON.stringify(effectiveValue(baseline, setting.path) ?? null)
  );
}

export function changedSettings(section: AdvancedSection, config: AgentConfig): AdvancedSetting[] {
  const current = toJson(config);
  const baseline = toJson(baselineFor(config));
  return section.settings.filter((setting) => isChanged(current, baseline, setting));
}

/** Whether the last refused save named a field in this section. */
export function sectionHasError(
  section: AdvancedSection,
  errorFor: (path: string) => string | undefined,
): boolean {
  return section.settings.some((setting) =>
    [setting.path, ...(setting.errorPaths ?? [])].some((path) => errorFor(path) !== undefined),
  );
}

/** How many of a section's settings differ from the defaults: the "N changed" pill. */
export function changedCount(section: AdvancedSection, config: AgentConfig): number {
  return changedSettings(section, config).length;
}

export function totalChangedCount(config: AgentConfig): number {
  return ADVANCED_SECTIONS.reduce((total, section) => total + changedCount(section, config), 0);
}

// ----------------------------------------------------------------- searching

export type AdvancedMatch = {
  readonly section: AdvancedSection;
  /** The settings to show: all of them when the section itself matched, otherwise the matches. */
  readonly settings: readonly AdvancedSetting[];
};

function includesAll(haystack: string, words: readonly string[]): boolean {
  return words.every((word) => haystack.includes(word));
}

/**
 * The sections and settings matching what was typed in "Find a setting".
 *
 * Every word typed must appear in a setting's label, keywords or path, or in its section's
 * title, so "voicemail words" narrows rather than widens. A section whose own title matches
 * shows whole. Its summary does not count: it lists what is inside, so matching it would show
 * all of Phone behaviour for "voicemail", when the person wants the voicemail settings. No
 * query shows everything.
 */
export function filterAdvancedSections(query: string): AdvancedMatch[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length === 0) {
    return ADVANCED_SECTIONS.map((section) => ({ section, settings: section.settings }));
  }
  const matches: AdvancedMatch[] = [];
  for (const section of ADVANCED_SECTIONS) {
    if (includesAll(section.title.toLowerCase(), words)) {
      matches.push({ section, settings: section.settings });
      continue;
    }
    const settings = section.settings.filter((setting) =>
      includesAll(
        `${section.title} ${setting.label} ${setting.keywords.join(" ")} ${setting.path}`.toLowerCase(),
        words,
      ),
    );
    if (settings.length > 0) matches.push({ section, settings });
  }
  return matches;
}

/**
 * The section that holds a field, for a refused save to open. A path inside a setting
 * belongs to it, so `config.guardrails.callStartHour` finds Phone behaviour.
 */
export function sectionForPath(path: string): AdvancedSectionId | undefined {
  return ADVANCED_SECTIONS.find((section) =>
    section.settings.some(
      (setting) => path === setting.path || path.startsWith(`${setting.path}.`),
    ),
  )?.id;
}

// ----------------------------------------------------------------- resetting

/** A copy of `value` with the keys' path set, or removed when `next` is undefined. */
function withPath(
  value: JsonValue | undefined,
  keys: readonly string[],
  next: JsonValue | undefined,
): JsonValue | undefined {
  const [key, ...rest] = keys;
  if (key === undefined) return next;
  const parsed = jsonObjectSchema.safeParse(value);
  const base = parsed.success ? parsed.data : {};
  const child = withPath(base[key], rest, next);
  const copy = { ...base };
  if (child === undefined) delete copy[key];
  else copy[key] = child;
  return copy;
}

/**
 * The config with some settings put back to a fresh agent's values. An optional setting a
 * fresh agent does not have is removed rather than set to a value, so a reset agent
 * matches an untouched one exactly.
 */
export function resetSettings(
  config: AgentConfig,
  settings: readonly AdvancedSetting[],
): AgentConfig {
  const baseline = toJson(baselineFor(config));
  let next: JsonValue | undefined = toJson(config);
  for (const setting of settings) {
    next = withPath(next, setting.path.split(".").slice(1), readPath(baseline, setting.path));
  }
  // SAFETY: `next` started as this config's own JSON, and only values at registry paths
  // were replaced by the same paths' values from `baseline`, itself an `AgentConfig`. No key
  // `AgentConfig` lacks was added and no required key was removed, since a required setting
  // always has a baseline value.
  return next as AgentConfig;
}

export function resetSection(config: AgentConfig, section: AdvancedSection): AgentConfig {
  return resetSettings(config, section.settings);
}

export function resetAllAdvanced(config: AgentConfig): AgentConfig {
  return resetSettings(
    config,
    ADVANCED_SECTIONS.flatMap((section) => section.settings),
  );
}
