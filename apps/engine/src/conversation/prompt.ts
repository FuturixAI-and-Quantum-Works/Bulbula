import type { AgentConfig, LanguageTag } from "@voxai/core";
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
}): string {
  // Exact tag first, then the bare language: an agent with an `en` override should serve a
  // caller detected as `en-IN`, since the alternative is falling back to a prompt in the
  // wrong language entirely.
  const bare = params.language.split("-")[0] ?? params.language;
  const localized = params.localizedPrompts[params.language] ?? params.localizedPrompts[bare];

  const parts = [localized ?? params.basePrompt];
  const suffix = params.config.llm.systemPromptSuffix;
  if (suffix !== undefined && suffix !== "") parts.push(suffix);

  return fillVariables(parts.join("\n\n"), params.variables).trim();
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
 * Marks a reply the caller cut off.
 *
 * The marker goes in the text the model reads, not just in our own metadata. Without it the
 * model sees a reply that trails off mid-sentence and often simply continues it on the next
 * turn, talking past whatever the caller interrupted to say.
 */
function markInterrupted(text: string, interrupted: boolean): string {
  return interrupted ? `${text} —` : text;
}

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
  // ~14 characters a second is close to conversational English at a natural pace. Not a
  // tuning knob: it is only ever used to decide where to cut a sentence for the model's
  // benefit, and precision beyond "roughly the right clause" buys nothing.
  const charactersPerMs = (14 * params.speed) / 1000;
  const spokenCharacters = Math.ceil(params.spokenMs * charactersPerMs);

  if (spokenCharacters >= params.text.length) return params.text;
  if (spokenCharacters <= 0) return "";

  // Cut at a word boundary. Mid-word truncation reads to the model as a typo and
  // occasionally provokes it to "correct" the word on its next turn.
  const cut = params.text.lastIndexOf(" ", spokenCharacters);
  return params.text.slice(0, cut === -1 ? spokenCharacters : cut);
}
