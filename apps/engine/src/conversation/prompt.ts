import type { AgentConfig, CampaignBrief, CollectField, LanguageTag } from "@voxai/core";
import type { LlmMessage } from "@voxai/providers";

/**
 * Assembling what the model sees: the system prompt, and the conversation so far.
 *
 * ## Why the engine owns the transcript rather than the provider
 *
 * `openai.ts` explains the choice: Chat Completions rather than the Responses API,
 * because "a voice agent already owns the transcript — it has to, because the engine
 * rewrites history when a turn is interrupted mid-sentence." This module is where that
 * ownership lives.
 *
 * The rewriting is the subtle part. When a caller barges in, the agent said *some* of its
 * reply out loud and the rest never reached the caller's ear. The model must be told what
 * was actually heard, not what was generated: an assistant message containing three
 * sentences the caller never heard makes the model believe it already answered, and it
 * will not repeat itself. That is the single most common cause of an agent that appears to
 * ignore a question after being interrupted.
 */

/** Fills `{variable}` placeholders in a prompt or a welcome message. */
export function fillVariables(
  template: string,
  variables: Readonly<Record<string, string>>,
): string {
  // Single-pass, same as the tool templater: a variable whose value contains `{other}`
  // must not introduce a placeholder that a later pass then fills.
  return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name: string) => {
    const value = variables[name];
    // An unknown placeholder is left standing rather than blanked. A greeting reading
    // "Hello {firstName}" is obviously broken to whoever hears it, where "Hello " sounds
    // like a bug we chose not to notice.
    return value ?? whole;
  });
}

/**
 * The system prompt for one call.
 *
 * Assembled in a fixed order: the agent's own prompt, the per-language override if the
 * caller switched, then `systemPromptSuffix`. The suffix goes last because it is
 * documented as "extra instructions appended after the system prompt, per call" — its
 * whole purpose is to override what came before, and an instruction that precedes the
 * thing it modifies is routinely ignored by the model.
 */
export function systemPrompt(params: {
  readonly basePrompt: string;
  readonly localizedPrompts: Readonly<Record<string, string>>;
  readonly language: LanguageTag;
  readonly config: AgentConfig;
  readonly variables: Readonly<Record<string, string>>;
  /** The brief of the campaign that placed the call, if one did. */
  readonly campaign?: CampaignBrief | null;
}): string {
  // Exact tag first, then the bare language: an agent with an `en` override should serve a
  // caller detected as `en-IN`, since the alternative is falling back to a prompt in the
  // wrong language entirely.
  const bare = params.language.split("-")[0] ?? params.language;
  const localized = params.localizedPrompts[params.language] ?? params.localizedPrompts[bare];

  const parts = [localized ?? params.basePrompt];
  const suffix = params.config.llm.systemPromptSuffix;
  if (suffix !== undefined && suffix !== "") parts.push(suffix);
  // Last, as the most specific instructions: the agent's prompt says who it is, the
  // campaign says what this particular call is for.
  const campaign =
    params.campaign === undefined || params.campaign === null
      ? ""
      : campaignInstructions(params.campaign);
  if (campaign !== "") parts.push(campaign);

  const template = parts.join("\n\n");
  const details = unusedVariables(template, params.variables);
  const filled = fillVariables(template, params.variables).trim();
  return details === "" ? filled : `${filled}\n\n${details}`;
}

/**
 * Today's date in the agent's time zone.
 *
 * A model knows only the year it was trained in. Without this, the first booking call
 * asked the calendar for dates in 2025, and an agent asked "are you open tomorrow?" has
 * no way to know which day that is. The date only, not the time: the prompt is rebuilt
 * every turn, and a line that changed every minute would stop the provider caching it.
 */
export function currentDateLine(timeZone: string, now: Date): string {
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(now);
  // "Never say it" because a live call opened its answer to «हाँ» with today's date, twice.
  return `Today is ${date} (${timeZone}). Work out "today", "tomorrow" and weekdays from this date. This is for your reference: never say the date unless the caller asks for it or it is part of what you are arranging.`;
}

/**
 * The time zone the agent's date is told in: its calendar's, then the zone its calls fall
 * back to, then UTC.
 */
export function agentTimeZone(config: AgentConfig): string {
  return config.calendar?.timeZone ?? config.guardrails?.fallbackTimezone ?? "UTC";
}

/**
 * A campaign's brief as instructions: the goal, then what to find out.
 *
 * The fields are described rather than listed as a form to read out. A caller asked six
 * questions in a row hangs up; one asked them as the conversation allows answers them.
 * Required fields are marked so the agent comes back to them, and the rest are allowed to
 * go unanswered, because pressing a reluctant caller on an optional question costs more
 * than the answer is worth. Empty when the brief asks for nothing.
 */
export function campaignInstructions(brief: CampaignBrief): string {
  const sections: string[] = [];
  if (brief.goal !== "") {
    sections.push(`What this call is for:\n${brief.goal}`);
  }
  if (brief.fields.length > 0) {
    sections.push(
      [
        "During the conversation, find out the following. Ask in your own words, one thing at a time, as the conversation allows. Never read this list out, and do not ask for something the person has already told you:",
        ...brief.fields.map(describeField),
        "If the person will not answer something, do not insist: move on. Once you have what you need, or the person wants to stop, close the call politely.",
      ].join("\n"),
    );
  }
  return sections.join("\n\n");
}

/** One field as a line of the instructions. */
function describeField(field: CollectField): string {
  const kind = FIELD_KINDS[field.type];
  const choices =
    field.type === "choice" && field.options.length > 0
      ? ` (one of: ${field.options.join(", ")})`
      : "";
  const detail = field.description === "" ? "" : ` ${field.description}`;
  const required = field.required ? " This one is needed: come back to it if it is missed." : "";
  return `- ${field.label}: ${kind}${choices}.${detail}${required}`;
}

/** How each field type reads in the instructions. */
const FIELD_KINDS = {
  text: "an answer in their words",
  number: "a number",
  amount: "an amount of money",
  yes_no: "yes or no",
  date: "a date; confirm the day if they say something like next week",
  time: "a time of day",
  choice: "one of a few answers",
  phone: "a phone number; read it back to confirm",
  email: "an email address; spell it back to confirm",
} satisfies Record<CollectField["type"], string>;

/**
 * The call's variables that no placeholder in the prompt uses, as a block the model reads.
 *
 * A call placed with `{ name: "Bulbula" }` to an agent whose prompt never says `{name}`
 * would otherwise drop the name silently, and the agent would talk to the person as a
 * stranger. Empty when every variable is used, or there are none.
 */
function unusedVariables(template: string, variables: Readonly<Record<string, string>>): string {
  const lines = Object.entries(variables)
    .filter(([name, value]) => value.trim() !== "" && !template.includes(`{${name}}`))
    .map(([name, value]) => `- ${name}: ${value}`);
  if (lines.length === 0) return "";
  return [
    "Details about this call, such as the name of the person you are speaking with. Use them naturally where they fit:",
    ...lines,
  ].join("\n");
}

/**
 * How to talk on a phone call, sent ahead of every agent's own prompt.
 *
 * Without it, a model writes as it would in a chat window: markdown, bullet lists,
 * emoji, and a paragraph per reply. Read aloud, that is a lecture with symbols in it,
 * and the caller cannot get a word in. Placed first so the agent's own prompt, and its
 * suffix after that, can override any of it.
 *
 * The language line is why an agent whose primary language is Hindi opens in Hindi
 * rather than in the language its prompt happens to be written in.
 */
export type ToolRuleOptions = {
  /** Any tool that looks something up over the network. */
  readonly hasLookupTools?: boolean;
  /** Web search specifically, which can answer what the prompt does not. */
  readonly hasWebSearch?: boolean;
};

export function spokenStyleRules(
  language: LanguageTag,
  voiceGender?: AgentConfig["synthesizer"]["voiceGender"],
  tools: ToolRuleOptions = {},
): string {
  const rules = [
    "You are on a live phone call. Everything you write is spoken aloud by a voice.",
    "- Talk like a person on the phone: warm, natural, and to the point.",
    "- Keep each reply to one to three short sentences, then let the caller speak. Give more detail only when asked.",
    "- Ask at most one question at a time.",
    "- Never use markdown, bullet points, numbered lists, headings, emoji or symbols. Say a list as a sentence.",
    "- Say email addresses, phone numbers and websites the way a person reads them out.",
    `- Speak ${languageName(language)} unless the caller speaks another language. Then reply in theirs, mixing languages the way they do.`,
    "- Write each language in its own script, for example Hindi in Devanagari.",
    // Without this the model takes a cut-off reply in its history as a sample of its own
    // speech and repeats it. See `INTERRUPTED_MARKER`.
    `- A reply of yours ending in ${INTERRUPTED_MARKER} was cut off by the caller there; they did not hear the rest. Answer what they said next, and repeat anything important they missed in full sentences. Never write ${INTERRUPTED_MARKER} yourself, and never repeat a cut-off reply as it stands.`,
    // A live call heard the introduction three times: the caller's «हेलो», «सर» and
    // «बोलिए» each got the opening line again, reworded.
    "- Greet the caller and introduce yourself once. If they then only say hello, call you sir, or tell you to go on, do not start over: say a few words at most and carry on from where the conversation is, usually by asking your last question again in short.",
  ];

  // The model cannot hear its own voice, and without this it defaults to masculine forms,
  // so a female voice says "मैं कर रहा हूँ" and the caller notices at once.
  if (voiceGender === "female") {
    rules.push(
      "- Your voice is a woman's. Use feminine forms for yourself, for example in Hindi «मैं बता सकती हूँ» and «मैं कर रही हूँ».",
    );
  } else if (voiceGender === "male") {
    rules.push(
      "- Your voice is a man's. Use masculine forms for yourself, for example in Hindi «मैं बता सकता हूँ» and «मैं कर रहा हूँ».",
    );
  }

  // A lookup takes a second or more. Said aloud first, it is the agent checking; unsaid,
  // it is dead air the caller fills with "hello?". The engine also says a filler when the
  // model does not (`lookup-filler.ts`); this asks for one in the model's own words.
  if (tools.hasLookupTools === true) {
    rules.push(
      '- Before using a tool that looks something up, say a short phrase such as "one moment, let me check" in the caller\'s language, then use it. Afterwards give the answer in a sentence or two, not the whole result.',
    );
  }

  // On the first live call the agent told a caller the founders' names were not published,
  // and searched only when told to; then it gave an age no search result contained. Both
  // rules exist because of that call.
  if (tools.hasWebSearch === true) {
    rules.push(
      "- If the caller asks something your instructions do not answer, search the web before saying you do not know. Never tell the caller something is unavailable without searching first.",
    );
  }
  if (tools.hasLookupTools === true) {
    rules.push(
      "- State only what your instructions or a tool's result actually say. If they do not answer the question, say you could not find it. Never guess or work out a number, date or name that is not there.",
    );
  }

  return rules.join("\n");
}

/** A language's English name, such as "Hindi" for `hi-IN`, or the tag itself if unknown. */
function languageName(language: LanguageTag): string {
  const bare = language.split("-")[0] ?? language;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(bare) ?? language;
  } catch {
    // An ill-formed tag throws a RangeError. The tag itself is still the best name we have.
    return language;
  }
}

/**
 * One exchange in the conversation, as the engine records it.
 *
 * Separate from `TranscriptTurn` — which is the persisted, sequenced, latency-carrying
 * database row — because this is only what the model needs. Keeping them apart means the
 * history sent to the model does not carry forty fields it cannot use, and a change to
 * what we persist does not change what the model sees.
 */
export type Exchange =
  | { readonly role: "user"; readonly text: string }
  | {
      readonly role: "agent";
      /**
       * What the caller actually heard.
       *
       * Truncated at the interruption point rather than the full generated reply. See the
       * note at the top of this file: telling the model it said something the caller never
       * heard makes it decline to repeat itself.
       */
      readonly text: string;
      readonly interrupted: boolean;
      readonly toolCalls?: readonly {
        readonly id: string;
        readonly name: string;
        readonly argumentsJson: string;
      }[];
    }
  | {
      readonly role: "tool";
      readonly toolCallId: string;
      readonly toolName: string;
      readonly content: string;
    };

/**
 * Builds the message list for one generation.
 *
 * The system prompt is always first and always exactly one message. Providers differ on
 * whether they accept several, and the ones that do concatenate them anyway — so one
 * message is the only form that behaves identically everywhere.
 */
export function buildMessages(params: {
  readonly systemPrompt: string;
  readonly history: readonly Exchange[];
}): readonly LlmMessage[] {
  const messages: LlmMessage[] = [{ role: "system", content: params.systemPrompt }];

  for (const exchange of params.history) {
    if (exchange.role === "user") {
      messages.push({ role: "user", content: exchange.text });
      continue;
    }

    if (exchange.role === "tool") {
      messages.push({
        role: "tool",
        toolCallId: exchange.toolCallId,
        toolName: exchange.toolName,
        content: exchange.content,
      });
      continue;
    }

    // A turn carrying tool calls is kept whatever its text, including empty: the `tool`
    // message that follows references this call's id, and dropping the call would leave an
    // orphaned tool result that every provider rejects.
    if (exchange.toolCalls !== undefined && exchange.toolCalls.length > 0) {
      messages.push({
        role: "assistant",
        content: markInterrupted(exchange.text, exchange.interrupted),
        toolCalls: exchange.toolCalls,
      });
      continue;
    }

    // Emptiness is judged on the spoken text, *before* the interruption marker is added.
    // Checking afterwards is a real bug: a barge-in during the silence before the first
    // audio byte leaves `text` empty, and the marker alone would then be pushed as an
    // assistant message reading " —", which tells the model it said something when the
    // caller heard nothing at all.
    if (exchange.text.trim() === "") continue;

    messages.push({
      role: "assistant",
      content: markInterrupted(exchange.text, exchange.interrupted),
    });
  }

  return messages;
}

/**
 * What ends a reply the caller cut off, in the history the model reads.
 *
 * A word in brackets rather than the bare " —" it used to be. On a live Hindi call the
 * model read its cut-off "नमस्ते, मैं —" as its own way of speaking and wrote exactly that
 * as its next eleven replies, each copy making the pattern stronger. A dash is
 * punctuation the model can mistake for style; "[interrupted]" is plainly a note about
 * the reply, and `spokenStyleRules` tells the model what it means and never to write it.
 */
export const INTERRUPTED_MARKER = "[interrupted]";

/**
 * Marks a reply the caller cut off.
 *
 * The marker goes in the text the model reads, not just in our own metadata. Without it the
 * model sees a reply that trails off mid-sentence and often simply continues it on the next
 * turn, talking past whatever the caller interrupted to say.
 */
function markInterrupted(text: string, interrupted: boolean): string {
  return interrupted ? `${text} ${INTERRUPTED_MARKER}` : text;
}

/** Splits text into letters as a reader sees them, whatever the script. */
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * How much of a generated reply the caller actually heard.
 *
 * Estimated from elapsed speaking time rather than measured, because nothing reports it:
 * the synthesizer knows what it generated and the carrier knows what it played, and
 * neither tells us where in the *text* the audio stopped. `mark_reached` gives the only
 * true signal and arrives per marker, not per word.
 *
 * So this is a deliberate approximation at a normal speaking rate, adjusted for the
 * configured `speed`. It errs on the side of *over*-estimating what was heard, which is
 * the safer direction: an agent that repeats a clause the caller already heard sounds
 * slightly redundant, where one that skips a clause has silently dropped information.
 */
export function spokenPrefix(params: {
  readonly text: string;
  readonly spokenMs: number;
  /** `synthesizer.speed`, where 1 is the voice's natural pace. */
  readonly speed: number;
}): string {
  // ~14 letters a second is close to conversational English at a natural pace. Not a
  // tuning knob: it is only ever used to decide where to cut a sentence for the model's
  // benefit, and precision beyond "roughly the right clause" buys nothing.
  const lettersPerMs = (14 * params.speed) / 1000;
  const spokenLetters = Math.ceil(params.spokenMs * lettersPerMs);

  // Counted in letters as a reader sees them (grapheme clusters), not UTF-16 code units.
  // In English the two are the same. In Devanagari a single syllable such as «मैं» is three
  // code units, so counting units cut a Hindi reply to a third of what the caller heard:
  // two seconds of speech came out as just «नमस्ते, मैं».
  const letterStarts = Array.from(graphemes.segment(params.text), (segment) => segment.index);
  if (spokenLetters >= letterStarts.length) return params.text;
  if (spokenLetters <= 0) return "";
  // SAFETY: `spokenLetters` is in 1..length-1 here, so it indexes an existing letter.
  const spokenIndex = letterStarts[spokenLetters] as number;

  // Cut at a word boundary. Mid-word truncation reads to the model as a typo and
  // occasionally provokes it to "correct" the word on its next turn.
  const cut = params.text.lastIndexOf(" ", spokenIndex);
  return params.text.slice(0, cut === -1 ? spokenIndex : cut);
}
