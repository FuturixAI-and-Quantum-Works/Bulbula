import { startingModel } from "../../lib/agent-setup";

/**
 * What choosing a voice hands back to the page.
 *
 * A voice belongs to a provider, so choosing one from another provider's list moves the
 * agent's voice to that provider, and with it the model, because a model id means nothing
 * to a provider that did not name it. The page merges this into its stack.
 */

export type VoiceGender = "female" | "male" | "neutral";

export type VoiceSelection = {
  provider: string;
  model: string;
  voiceId: string;
  voiceName: string | undefined;
  voiceGender: VoiceGender | undefined;
};

/** A voice as the agent stores it: an id, and what the catalogue said about it. */
export type VoiceChoice = {
  readonly voiceId: string;
  readonly voiceName: string | undefined;
  readonly voiceGender: VoiceGender | undefined;
};

/** The voice slot of a stack: the provider that speaks and the model it speaks with. */
export type VoiceSlot = { readonly provider: string; readonly model: string };

/** The model a voice from `provider` speaks with: the slot's own, or the provider's starting one. */
export function modelFor(slot: VoiceSlot, provider: string): string {
  return provider === slot.provider ? slot.model : (startingModel("tts", provider) ?? slot.model);
}

export function selectionFor(
  slot: VoiceSlot,
  provider: string,
  voice: VoiceChoice,
): VoiceSelection {
  return {
    provider,
    model: modelFor(slot, provider),
    voiceId: voice.voiceId,
    voiceName: voice.voiceName,
    voiceGender: voice.voiceGender,
  };
}
