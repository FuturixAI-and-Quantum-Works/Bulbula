"use client";

import { findProvider, type SynthesizerConfig } from "@voxai/core";
import { Field, Fieldset, HelpText, Slider, Stack, Switch } from "@voxai/ui";
import { formatFraction, guided, VOICE_GUIDANCE } from "../../lib/agent-guidance";
import type { SectionProps } from "./draft";
import { ProviderModelFields } from "./ProviderModelFields";
import { VoiceGenderField } from "./VoiceGenderField";
import { VoicePicker } from "./VoicePicker";

/**
 * The voice: which one, how fast, and how much latency to trade for prosody.
 *
 * The voice is chosen from the provider's own list, with a sample to hear first. The id
 * field is the fallback for a provider that is not connected or a voice the list does
 * not hold; see `VoicePicker`.
 *
 * It is also the one field that stops a new agent from being saved:
 * `defaultAgentConfig` ships `voiceId: ""` and the schema requires at least one
 * character, so a fresh draft, and every agent seeded without a voice, fails
 * validation here and nowhere else. The empty state says so directly rather than
 * letting the user find out by pressing Save.
 */

export type VoiceTabProps = SectionProps<SynthesizerConfig>;

export function VoiceTab({ value, onChange, errorFor }: VoiceTabProps) {
  const provider = findProvider("tts", value.provider);

  const supportsSpeed =
    provider !== undefined && "speedControl" in provider && provider.speedControl;

  const voiceError = errorFor("voiceId");

  return (
    <Stack gap="xxl">
      <Fieldset legend="Provider" hint="Which service speaks, and with which model.">
        <ProviderModelFields
          kind="tts"
          provider={value.provider}
          model={value.model}
          onChange={(next) => onChange(next)}
          providerLabel={VOICE_GUIDANCE.provider.label}
          providerHint={VOICE_GUIDANCE.provider.hint}
          modelLabel={VOICE_GUIDANCE.model.label}
          modelHint={VOICE_GUIDANCE.model.hint}
          providerError={errorFor("provider")}
          modelError={errorFor("model")}
        />
      </Fieldset>

      <Fieldset legend="Voice" hint="Pick a voice and press play to hear it first.">
        <VoicePicker
          provider={value.provider}
          voiceId={value.voiceId}
          voiceName={value.voiceName}
          error={voiceError}
          onSelect={(next) => onChange(next)}
        />

        <VoiceGenderField
          value={value.voiceGender}
          onChange={(next) => onChange({ voiceGender: next })}
          error={errorFor("voiceGender")}
        />
      </Fieldset>

      <Fieldset legend="Delivery" hint="How the voice sounds, on providers that expose these.">
        <Field
          {...guided(
            VOICE_GUIDANCE.speed,
            supportsSpeed ? undefined : "This provider has no speaking-rate control.",
          )}
          error={errorFor("speed")}
        >
          {(control) => (
            <Slider
              {...control}
              min={0.5}
              max={2}
              step={0.05}
              value={value.speed}
              disabled={!supportsSpeed}
              onChange={(next) => onChange({ speed: next })}
              unit="×"
            />
          )}
        </Field>

        <Field {...guided(VOICE_GUIDANCE.stability)} error={errorFor("stability")}>
          {(control) => (
            <Stack gap="xs">
              <Switch
                label="Set stability explicitly"
                hint="Left unset, the provider's own default applies."
                labelFirst
                checked={value.stability !== undefined}
                onChange={(event) =>
                  onChange({ stability: event.target.checked ? 0.5 : undefined })
                }
              />
              {value.stability === undefined ? null : (
                <Slider
                  {...control}
                  min={0}
                  max={1}
                  step={0.05}
                  value={value.stability}
                  onChange={(next) => onChange({ stability: next })}
                  formatValue={formatFraction}
                />
              )}
            </Stack>
          )}
        </Field>

        <Field {...guided(VOICE_GUIDANCE.similarityBoost)} error={errorFor("similarityBoost")}>
          {(control) => (
            <Stack gap="xs">
              <Switch
                label="Set similarity explicitly"
                labelFirst
                checked={value.similarityBoost !== undefined}
                onChange={(event) =>
                  onChange({ similarityBoost: event.target.checked ? 0.75 : undefined })
                }
              />
              {value.similarityBoost === undefined ? null : (
                <Slider
                  {...control}
                  min={0}
                  max={1}
                  step={0.05}
                  value={value.similarityBoost}
                  onChange={(next) => onChange({ similarityBoost: next })}
                  formatValue={formatFraction}
                />
              )}
            </Stack>
          )}
        </Field>
      </Fieldset>

      <Fieldset
        legend="Latency"
        hint="What decides how long the caller waits before hearing anything."
      >
        <Switch
          {...guided(VOICE_GUIDANCE.stream)}
          labelFirst
          checked={value.stream}
          onChange={(event) => onChange({ stream: event.target.checked })}
        />

        {/*
          Streaming off is legal and almost always a mistake, so it says so rather
          than being silently accepted. Not an error: a provider being debugged is a
          real reason to turn it off.
        */}
        {value.stream ? null : (
          <HelpText tone="error">
            With streaming off the agent stays silent for the whole synthesis, which adds most of a
            second to every turn.
          </HelpText>
        )}

        <Field {...guided(VOICE_GUIDANCE.bufferSize)} error={errorFor("bufferSize")}>
          {(control) => (
            <Stack gap="xs">
              <Slider
                {...control}
                min={20}
                max={1000}
                step={10}
                value={value.bufferSize}
                onChange={(next) => onChange({ bufferSize: next })}
                unit="chars"
              />
              {value.bufferSize < 80 ? (
                <HelpText tone="error">
                  Below about 80 characters the buffer cuts mid-clause, and the voice cannot intone
                  a fragment correctly.
                </HelpText>
              ) : null}
            </Stack>
          )}
        </Field>

        <Switch
          {...guided(VOICE_GUIDANCE.caching)}
          labelFirst
          checked={value.caching}
          onChange={(event) => onChange({ caching: event.target.checked })}
        />
      </Fieldset>
    </Stack>
  );
}
