import type { Result } from "@voxai/core";
import type { Credentials, SynthesizerAdapter, Voice } from "@voxai/providers";

/**
 * Lists the voices a connected text-to-speech provider offers, for the agent
 * builder's voice picker.
 *
 * The outcomes are values rather than exceptions because each one asks the page to do
 * something different: `not_connected` shows a Connect link, `unsupported` falls back
 * to the raw id field, and `error` says what the provider said and keeps the id field
 * usable. Collapsing them into one failure would put "connect a provider" in front of
 * someone whose key is fine and whose provider timed out.
 *
 * The dependencies are passed in so the branching can be tested without a database or
 * a network. The server action supplies the real ones.
 */

export type VoiceListResult =
  | { readonly status: "ok"; readonly voices: readonly Voice[] }
  | { readonly status: "not_connected" }
  | { readonly status: "unsupported" }
  | { readonly status: "error"; readonly message: string };

const GENDER_LABEL = { female: "Female", male: "Male", neutral: "Neutral" } as const;

/** "Female · Hindi, English": what a voice row says under the name, or "" if nothing is known. */
export function describeVoice(voice: Voice): string {
  const parts: string[] = [];
  if (voice.gender !== undefined) parts.push(GENDER_LABEL[voice.gender]);
  if (voice.languages !== undefined && voice.languages.length > 0) {
    parts.push(voice.languages.slice(0, 2).join(", "));
  }
  return parts.join(" · ");
}

/** Whether a voice's name, id, gender or languages contain what was typed in the search. */
export function matchesVoice(voice: Voice, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === "") return true;
  return [voice.name, voice.id, voice.gender ?? "", ...(voice.languages ?? [])].some((part) =>
    part.toLowerCase().includes(needle),
  );
}

export type VoiceCatalogDependencies = {
  /** The workspace's decrypted credentials for a provider, or why there are none. */
  readonly loadCredentials: (provider: string) => Promise<Result<Credentials>>;
  /** The synthesizer adapter for a provider, when it has one. */
  readonly adapterFor: (provider: string) => SynthesizerAdapter | undefined;
};

export async function loadVoices(
  provider: string,
  dependencies: VoiceCatalogDependencies,
): Promise<VoiceListResult> {
  const adapter = dependencies.adapterFor(provider);
  if (adapter === undefined) {
    return { status: "unsupported" };
  }

  const credentials = await dependencies.loadCredentials(provider);
  if (!credentials.ok) {
    return credentials.error.code === "credential_missing"
      ? { status: "not_connected" }
      : { status: "error", message: credentials.error.message };
  }

  const voices = await adapter.listVoices({ credentials: credentials.value });
  if (!voices.ok) {
    return { status: "error", message: voices.error.message };
  }

  // Sorted by name so the list is stable between loads: providers return their own
  // order, which can change between two calls and make the picker feel like it is
  // shuffling under the user's cursor.
  const sorted = voices.value.toSorted((first, second) => first.name.localeCompare(second.name));
  return { status: "ok", voices: sorted };
}
