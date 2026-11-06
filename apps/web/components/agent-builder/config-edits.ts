import type { AgentConfig, SynthesizerConfig } from "@voxai/core";
import type { VoiceSelection } from "../voice-library/voice-selection";

/**
 * Edits the cards make to a config that are more than setting one key.
 */

/**
 * The config with the voice a person chose, and the provider and model it speaks with.
 *
 * Choosing from another provider's list moves the agent's voice to that provider, so all
 * of it lands together. A name or gender the catalogue did not give is removed rather than
 * kept from the previous voice, which would describe a voice the agent no longer has.
 */
export function withVoice(config: AgentConfig, selection: VoiceSelection): AgentConfig {
  const { voiceName: _name, voiceGender: _gender, ...rest } = config.synthesizer;
  const synthesizer: SynthesizerConfig = {
    ...rest,
    provider: selection.provider,
    model: selection.model,
    voiceId: selection.voiceId,
  };
  if (selection.voiceName !== undefined) synthesizer.voiceName = selection.voiceName;
  if (selection.voiceGender !== undefined) synthesizer.voiceGender = selection.voiceGender;
  return { ...config, synthesizer };
}

/** The config with the voice's gender set, or cleared when it is not known. */
export function withVoiceGender(
  config: AgentConfig,
  voiceGender: SynthesizerConfig["voiceGender"],
): AgentConfig {
  const { voiceGender: _previous, ...rest } = config.synthesizer;
  return {
    ...config,
    synthesizer: voiceGender === undefined ? rest : { ...rest, voiceGender },
  };
}
