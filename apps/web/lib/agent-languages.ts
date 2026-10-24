import type { AgentConfig } from "@voxai/core";

/**
 * The languages offered by the builder's one "Language" choice, and what choosing one
 * changes.
 *
 * An agent's language used to be two free-text fields on two different tabs, the agent's
 * own on Telephony and the transcriber's on Transcriber, both expecting a BCP 47 tag. Typing
 * "Hindi" was refused at save time with the error on a tab the user was not looking at, and
 * setting one without the other left an agent that spoke Hindi to a transcriber listening
 * for English. One named choice that sets both fixes both.
 *
 * Indian languages first, because the providers this product leads with (Sarvam among
 * them) are built for them; a few widely used others follow. A tag not in the list still
 * works: the builder shows it as it is and the tabs keep their own fields for it.
 */

export type LanguageOption = {
  readonly tag: string;
  readonly label: string;
};

export const AGENT_LANGUAGES = [
  { tag: "hi-IN", label: "Hindi" },
  { tag: "en-IN", label: "English (India)" },
  { tag: "bn-IN", label: "Bengali" },
  { tag: "gu-IN", label: "Gujarati" },
  { tag: "kn-IN", label: "Kannada" },
  { tag: "ml-IN", label: "Malayalam" },
  { tag: "mr-IN", label: "Marathi" },
  { tag: "or-IN", label: "Odia" },
  { tag: "pa-IN", label: "Punjabi" },
  { tag: "ta-IN", label: "Tamil" },
  { tag: "te-IN", label: "Telugu" },
  { tag: "en-US", label: "English (US)" },
  { tag: "en-GB", label: "English (UK)" },
  { tag: "es-ES", label: "Spanish" },
  { tag: "fr-FR", label: "French" },
  { tag: "de-DE", label: "German" },
] as const satisfies readonly LanguageOption[];

/** A language's name for a tag, or the tag itself when it is not in the list. */
export function languageLabel(tag: string): string {
  return AGENT_LANGUAGES.find((language) => language.tag === tag)?.label ?? tag;
}

/** Whether a tag is one the list offers. */
export function isListedLanguage(tag: string): boolean {
  return AGENT_LANGUAGES.some((language) => language.tag === tag);
}

/**
 * The config with the agent speaking and listening in `tag`.
 *
 * Sets the agent's own language and the transcriber's together. The voice has no
 * language field of its own: it speaks the agent's language, which the engine passes to
 * it. Additional languages and the transcriber's hints are left as they are, since they
 * describe other languages a caller may switch to.
 */
export function withAgentLanguage(config: AgentConfig, tag: string): AgentConfig {
  return {
    ...config,
    primaryLanguage: tag,
    transcriber: { ...config.transcriber, language: tag },
  };
}
