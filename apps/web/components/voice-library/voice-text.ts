import { findProvider, providers } from "@voxai/core";
import type { Voice } from "@voxai/providers";
import { startingModel } from "../../lib/agent-setup";
import { languageLabel } from "../../lib/agent-languages";
import { withProviderName } from "../../lib/provider-message";
import { matchesVoice } from "../../lib/voice-catalog";
import type { VoiceSampleResult } from "../../lib/voice-sample";
import type { VoiceSample } from "./use-voice-playback";
import type { VoiceGender } from "./voice-selection";

/**
 * What the voice library says about voices, and how it orders and narrows them.
 *
 * Pure, so the choices (which four voices to suggest, which voices a filter keeps, what a
 * failed sample tells the person) are checkable without a browser.
 */

export const SUGGESTION_COUNT = 4;

const GENDER_LABEL = {
  female: "Female",
  male: "Male",
  neutral: "Neutral",
} as const satisfies Record<VoiceGender, string>;

export function voiceKey(provider: string, voiceId: string): string {
  return `${provider}:${voiceId}`;
}

export function providerName(provider: string): string {
  return findProvider("tts", provider)?.name ?? provider;
}

/** The part of a language tag that names the language: `hi` for `hi-IN`. */
export function primaryLanguage(tag: string): string {
  return (tag.split(/[-_]/)[0] ?? "").toLowerCase();
}

const LANGUAGE_NAMES = new Intl.DisplayNames(["en"], { type: "language" });
const LANGUAGE_CODE = /^[a-z]{2,3}$/;

/**
 * A language's name for a tag: "Hindi" for `hi-IN` and for `hi`. A listed tag keeps the
 * name the language picker gives it, and a code nothing recognises is shown as it is.
 */
export function languageName(tag: string): string {
  const listed = languageLabel(tag);
  if (listed !== tag) return listed;
  const primary = primaryLanguage(tag);
  return LANGUAGE_CODE.test(primary) ? (LANGUAGE_NAMES.of(primary) ?? tag) : tag;
}

/** Whether a voice says it speaks the language. A voice that lists none says nothing either way. */
export function speaksLanguage(voice: Voice, language: string): boolean {
  const wanted = primaryLanguage(language);
  return (voice.languages ?? []).some((tag) => primaryLanguage(tag) === wanted);
}

const LISTED_LANGUAGES = 2;

/** "Hindi, English · Female": what a voice row says under the name. */
export function voiceDetail(voice: Voice): string {
  const names = [...new Set((voice.languages ?? []).map((tag) => languageName(tag)))];
  const shown = names.slice(0, LISTED_LANGUAGES).join(", ");
  const more = names.length > LISTED_LANGUAGES ? ` +${names.length - LISTED_LANGUAGES}` : "";
  const gender = voice.gender === undefined ? "" : GENDER_LABEL[voice.gender];
  return [shown === "" ? "" : `${shown}${more}`, gender].filter((part) => part !== "").join(" · ");
}

/** The detail line for a voice the catalogue does not hold, from what the agent stored. */
export function storedVoiceDetail(gender: VoiceGender | undefined, provider: string): string {
  return [gender === undefined ? "" : GENDER_LABEL[gender], providerName(provider)]
    .filter((part) => part !== "")
    .join(" · ");
}

/** Voices that speak the agent's language first, each group keeping the catalogue's order. */
export function orderForLanguage(voices: readonly Voice[], language: string): readonly Voice[] {
  return [
    ...voices.filter((voice) => speaksLanguage(voice, language)),
    ...voices.filter((voice) => !speaksLanguage(voice, language)),
  ];
}

/**
 * The few voices to put in front of someone choosing: the one already chosen, then those
 * that speak the agent's language, then whatever else the provider offers.
 */
export function suggestVoices(
  voices: readonly Voice[],
  language: string,
  chosenId: string,
): readonly Voice[] {
  const chosen = voices.filter((voice) => voice.id === chosenId);
  const others = orderForLanguage(
    voices.filter((voice) => voice.id !== chosenId),
    language,
  );
  return [...chosen, ...others].slice(0, SUGGESTION_COUNT);
}

/** Neutral voices show under `any`: the filter offers the two a caller can name. */
export type GenderFilter = "any" | "female" | "male";

export type VoiceFilter = {
  readonly query: string;
  /** A primary language code, or `all`. */
  readonly language: string;
  readonly gender: GenderFilter;
};

export const ALL_LANGUAGES = "all";

export function filterVoices(voices: readonly Voice[], filter: VoiceFilter): readonly Voice[] {
  return voices.filter(
    (voice) =>
      matchesVoice(voice, filter.query) &&
      (filter.language === ALL_LANGUAGES || speaksLanguage(voice, filter.language)) &&
      (filter.gender === "any" || voice.gender === filter.gender),
  );
}

export type LanguageOption = { readonly value: string; readonly label: string };

/** Every language the voices speak, by name, for the language filter. */
export function languageOptions(voices: readonly Voice[]): readonly LanguageOption[] {
  const codes = new Set(
    voices.flatMap((voice) => (voice.languages ?? []).map((tag) => primaryLanguage(tag))),
  );
  return [...codes]
    .filter((code) => code !== "")
    .map((code) => ({ value: code, label: languageName(code) }))
    .toSorted((first, second) => first.label.localeCompare(second.label));
}

/** The line a voice says when there is no greeting to read, in the agent's language. */
export function defaultSampleLine(language: string): string {
  return primaryLanguage(language) === "hi"
    ? "नमस्ते! मैं आपकी कैसे मदद कर सकती हूँ?"
    : "Hello! How can I help you today?";
}

/** `clip` plays the provider's own recording where there is one. `greeting` always speaks the text. */
export type SampleMode = "clip" | "greeting";

export type SampleContext = {
  readonly provider: string;
  readonly model: string;
  readonly language: string;
  readonly text: string;
};

/** What to play to let someone hear this voice: its clip, or the text spoken in it. */
export function sampleFor(
  voice: { readonly id: string; readonly previewUrl: string | undefined },
  context: SampleContext,
  mode: SampleMode,
): VoiceSample {
  if (mode === "clip" && voice.previewUrl !== undefined) {
    return { kind: "clip", url: voice.previewUrl };
  }
  return {
    kind: "speech",
    provider: context.provider,
    model: context.model,
    voiceId: voice.id,
    text: context.text,
    language: context.language,
    fallbackUrl: voice.previewUrl,
  };
}

/**
 * What a sample that could not be made tells the person. Each outcome says something
 * different about what to do next: connect the provider, pick another voice, or try again.
 */
export function sampleFailureMessage(
  provider: string,
  result: Exclude<VoiceSampleResult, { status: "ok" }>,
): string {
  const name = providerName(provider);
  switch (result.status) {
    case "not_connected":
      return `${name} is not connected, so this voice cannot speak a sample. Connect it first.`;
    case "unsupported":
      return `${name} cannot speak a sample on request. Choose a voice that has a recording.`;
    case "error":
      return withProviderName(result.message, provider, name);
  }
}

export type TtsProviderChoice = { readonly id: string; readonly name: string };

/**
 * The text-to-speech providers a workspace can use: connected, able to run a call, and with
 * a model to start on. The agent's current provider comes first.
 */
export function connectedTtsProviders(
  connectedProviders: readonly string[],
  current: string,
): readonly TtsProviderChoice[] {
  const usable = providers.tts
    .filter(
      (provider) =>
        provider.runnable &&
        connectedProviders.includes(provider.id) &&
        startingModel("tts", provider.id) !== null,
    )
    .map((provider) => ({ id: provider.id, name: provider.name }));
  return [
    ...usable.filter((provider) => provider.id === current),
    ...usable.filter((provider) => provider.id !== current),
  ];
}

/** A length of audio as a clock reading: 7 seconds is "0:07". */
export function clock(totalSeconds: number): string {
  const safe = Math.max(Math.round(totalSeconds), 0);
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}
