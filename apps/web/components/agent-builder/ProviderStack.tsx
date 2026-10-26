"use client";

import type { LlmConfig, SynthesizerConfig, TranscriberConfig } from "@voxai/core";
import { Fieldset, Heading, Stack } from "@voxai/ui";
import { LLM_GUIDANCE, TRANSCRIBER_GUIDANCE, VOICE_GUIDANCE } from "../../lib/agent-guidance";
import { ProviderModelFields } from "./ProviderModelFields";

/**
 * The three services a call runs on, chosen side by side: what hears the caller, what
 * thinks, and what speaks.
 *
 * Each can come from a different provider, which the engine has always supported, but the
 * builder hid it: the transcriber and model pickers sat behind advanced settings among a
 * dozen tuning sliders, so most people never learnt the agent was not one provider's
 * product. Here the three are always shown, each with whether its key is connected, and
 * the tuning stays behind advanced settings where it was.
 */

export type ProviderStackProps = {
  transcriber: TranscriberConfig;
  llm: LlmConfig;
  synthesizer: SynthesizerConfig;
  onTranscriberChange: (patch: Partial<TranscriberConfig>) => void;
  onLlmChange: (patch: Partial<LlmConfig>) => void;
  onSynthesizerChange: (patch: Partial<SynthesizerConfig>) => void;
  /** Errors by dotted path from `config`, such as `transcriber.provider`. */
  errorFor: (path: string) => string | undefined;
};

export function ProviderStack({
  transcriber,
  llm,
  synthesizer,
  onTranscriberChange,
  onLlmChange,
  onSynthesizerChange,
  errorFor,
}: ProviderStackProps) {
  return (
    <Fieldset
      legend="Providers"
      hint="Each part of a call can use a different service. Pick the best one for each; every one you pick needs its key on the Connections page."
    >
      <Stack gap="xl">
        <Stack gap="md" as="section" aria-labelledby="provider-stack-hears">
          <Heading level={3} size="sm" weight="medium" id="provider-stack-hears">
            Hears the caller
          </Heading>
          <ProviderModelFields
            kind="stt"
            provider={transcriber.provider}
            model={transcriber.model}
            onChange={(next) => onTranscriberChange(next)}
            providerLabel="Speech-to-text provider"
            providerHint={TRANSCRIBER_GUIDANCE.provider.hint}
            modelLabel={TRANSCRIBER_GUIDANCE.model.label}
            modelHint={TRANSCRIBER_GUIDANCE.model.hint}
            providerError={errorFor("transcriber.provider")}
            modelError={errorFor("transcriber.model")}
          />
        </Stack>

        <Stack gap="md" as="section" aria-labelledby="provider-stack-thinks">
          <Heading level={3} size="sm" weight="medium" id="provider-stack-thinks">
            Thinks
          </Heading>
          <ProviderModelFields
            kind="llm"
            provider={llm.provider}
            model={llm.model}
            onChange={(next) => onLlmChange(next)}
            providerLabel="Language model provider"
            providerHint={LLM_GUIDANCE.provider.hint}
            modelLabel={LLM_GUIDANCE.model.label}
            modelHint={LLM_GUIDANCE.model.hint}
            providerError={errorFor("llm.provider")}
            modelError={errorFor("llm.model")}
          />
        </Stack>

        <Stack gap="md" as="section" aria-labelledby="provider-stack-speaks">
          <Heading level={3} size="sm" weight="medium" id="provider-stack-speaks">
            Speaks
          </Heading>
          <ProviderModelFields
            kind="tts"
            provider={synthesizer.provider}
            model={synthesizer.model}
            onChange={(next) =>
              onSynthesizerChange(
                // A voice belongs to the provider that made it, so another provider's id
                // would save cleanly and fail the first call. Cleared instead, which the
                // builder already flags as "No voice chosen" until one is picked below.
                next.provider === synthesizer.provider
                  ? next
                  : { ...next, voiceId: "", voiceName: undefined },
              )
            }
            providerLabel="Text-to-speech provider"
            providerHint={VOICE_GUIDANCE.provider.hint}
            modelLabel={VOICE_GUIDANCE.model.label}
            modelHint={VOICE_GUIDANCE.model.hint}
            providerError={errorFor("synthesizer.provider")}
            modelError={errorFor("synthesizer.model")}
          />
        </Stack>
      </Stack>
    </Fieldset>
  );
}
