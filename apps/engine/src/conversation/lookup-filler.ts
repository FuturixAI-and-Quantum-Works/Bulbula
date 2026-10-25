import type { LanguageTag } from "@voxai/core";
import type { CallTool } from "./builtin-tools.js";

/**
 * What the agent says while a lookup runs, when the model said nothing first.
 *
 * The prompt asks the model to say "one moment" before a search, and on the first live
 * call it did not: the caller heard a pause and then the answer. So the engine covers the
 * gap itself, once per turn, only when the model's own words before the tool call were
 * empty. Phrased without gendered verb forms, so it suits any voice, and only offered in
 * languages someone has written it for; elsewhere the prompt's request is all there is.
 */

/** By bare language, so `hi-IN` and `hi` share one. */
const FILLERS = new Map([
  ["hi", "एक पल, अभी देखते हैं।"],
  ["en", "One moment, let me check."],
]);

/** The filler for the language the agent is speaking, or undefined when there is none. */
export function lookupFiller(language: LanguageTag): string | undefined {
  return FILLERS.get(language.split("-")[0] ?? language);
}

/**
 * Whether a tool looks something up over the network, long enough to need covering. The
 * platform's call controls answer at once and need nothing said.
 */
export function isLookupTool(tool: CallTool): boolean {
  return tool.kind !== "builtin" || NETWORK_BUILTINS.has(tool.builtin);
}

/** The platform's tools that reach another service, and so take a moment. */
const NETWORK_BUILTINS: ReadonlySet<string> = new Set([
  "web_search",
  "check_availability",
  "book_appointment",
]);
