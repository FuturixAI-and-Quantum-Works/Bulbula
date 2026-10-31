"use client";

import type { LlmConfig, SynthesizerConfig, TranscriberConfig } from "@voxai/core";
import { Card, Row, Stack, Text } from "@voxai/ui";
import { LLM_GUIDANCE, TRANSCRIBER_GUIDANCE, VOICE_GUIDANCE } from "../../lib/agent-guidance";
import { ProviderModelFields } from "./ProviderModelFields";

/**
 * The three services a call runs on, chosen side by side: what hears the caller, what
 * thinks, and what speaks.
 *
 * Each can come from a different provider, which the engine has always supported, but the
 * builder hid it: the transcriber and model pickers sat behind advanced settings among a
 * dozen tuning sliders, so most people never learnt the agent was not one provider's
 * product. Here the three are always shown as one quiet card each, with whether its key is
 * connected, and the tuning stays behind advanced settings where it was.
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
    <Stack gap="sm">
      <Row gap="md" align="stretch" stackOnMobile>
        <Card variant="sunken" padding="md" className="grow md:basis-40">
          <Stack gap="md" as="section" aria-labelledby="provider-stack-hears">
            <Text eyebrow size="xs" tone="subtle" id="provider-stack-hears">
              Hears the caller
            </Text>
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
        </Card>

        <Card variant="sunken" padding="md" className="grow md:basis-40">
          <Stack gap="md" as="section" aria-labelledby="provider-stack-thinks">
            <Text eyebrow size="xs" tone="subtle" id="provider-stack-thinks">
              Thinks
            </Text>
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
        </Card>

        <Card variant="sunken" padding="md" className="grow md:basis-40">
          <Stack gap="md" as="section" aria-labelledby="provider-stack-speaks">
            <Text eyebrow size="xs" tone="subtle" id="provider-stack-speaks">
              Speaks
            </Text>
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
        </Card>
      </Row>

      <Text size="xs" tone="subtle">
        Changing the voice provider clears the chosen voice, because a voice belongs to the
        provider that made it.
      </Text>
    </Stack>
  );
}
