"use client";

import { findProvider, type SynthesizerConfig } from "@voxai/core";
import { Field, Fieldset, HelpText, Input, Slider, Stack, Switch } from "@voxai/ui";
import { formatFraction, VOICE_GUIDANCE } from "../../lib/agent-guidance";
import type { SectionProps } from "./draft";
import { ProviderModelFields } from "./ProviderModelFields";

/**
 * The voice: which one, how fast, and how much latency to trade for prosody.
 *
 * The voice id is a free text field rather than a picker, and that is a real
 * limitation worth naming rather than hiding. Listing a provider's voices needs a
 * live API call with that workspace's credential, and there is no voice-catalogue
 * endpoint in this codebase yet — so a dropdown here would either be a hardcoded
 * list that goes stale (exactly what the provider registry's comment warns against)
 * or an empty select. A text field with the provider's console linked from the hint
 * is the honest version until that endpoint exists.
 *
 * It is also the one field that stops a new agent from being saved:
 * `defaultAgentConfig` ships `voiceId: ""` and the schema requires at least one
 * character, so a fresh draft fails validation here and nowhere else. The empty
 * state says so directly rather than letting the user find out by pressing Save.
 */

export type VoiceTabProps = SectionProps<SynthesizerConfig>;

/**
 * Where each provider's voice ids are found, so the hint can say where to look.
 *
 * A `Map` keyed by provider id rather than an object literal, so the lookup returns
 * `string | undefined` on its own. Indexing an object would need either a type
 * assertion on the key — which has no sound invariant to state, since a stored
 * config can name a provider this map has never heard of — or a widening annotation.
 * `Map.get` expresses the same partiality with neither.
 */
const VOICE_SOURCE = new Map([
  ["elevenlabs", "elevenlabs.io/app/voice-library — copy the voice ID from a voice's page."],
  ["cartesia", "play.cartesia.ai/voices — each voice has a UUID."],
  ["openai", "One of alloy, ash, ballad, coral, echo, sage, shimmer, or verse."],
  ["deepgram", "For example aura-2-thalia-en."],
  ["google", "For example en-US-Chirp3-HD-Aoede."],
  ["azuretts", "For example en-US-AvaNeural."],
  ["polly", "For example Joanna or Matthew."],
  ["rime", "For example cove or luna."],
  ["sarvam", "For example anushka or karun."],
  ["smallest", "For example emily or james."],
]);

export function VoiceTab({ value, onChange, errorFor }: VoiceTabProps) {
  const provider = findProvider("tts", value.provider);

  const supportsSpeed =
    provider !== undefined && "speedControl" in provider && provider.speedControl;

  /**
   * Where to find a voice id for the selected provider, when we know.
   *
   * Undefined for a provider the map has not been taught about yet, which is a real
   * case rather than a defensive one: the registry can gain a provider before this
   * hint does, and the field still has to work.
   */
  const voiceSource = VOICE_SOURCE.get(value.provider);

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

      <Fieldset
        legend="Voice"
        hint="The agent cannot take a call without one, so this is the field to fill in first on a new agent."
      >
        <Field
          label={VOICE_GUIDANCE.voiceId.label}
          hint={
            voiceSource === undefined
              ? VOICE_GUIDANCE.voiceId.hint
              : `${VOICE_GUIDANCE.voiceId.hint} ${voiceSource}`
          }
          required
          error={errorFor("voiceId")}
        >
          {(control) => (
            <Input
              {...control}
              placeholder="21m00Tcm4TlvDq8ikWAM"
              maxLength={200}
              value={value.voiceId}
              onChange={(event) => onChange({ voiceId: event.target.value.trim() })}
            />
          )}
        </Field>

        <Field
          label={VOICE_GUIDANCE.voiceName.label}
          hint={VOICE_GUIDANCE.voiceName.hint}
          error={errorFor("voiceName")}
        >
          {(control) => (
            <Input
              {...control}
              placeholder="Rachel"
              maxLength={200}
              value={value.voiceName ?? ""}
              onChange={(event) => {
                const next = event.target.value;
                onChange({ voiceName: next === "" ? undefined : next });
              }}
            />
          )}
        </Field>
      </Fieldset>

      <Fieldset
        legend="Delivery"
        hint="How the voice sounds, on providers that expose these. A provider that does not simply ignores them."
      >
        <Field
          label={VOICE_GUIDANCE.speed.label}
          hint={
            supportsSpeed
              ? VOICE_GUIDANCE.speed.hint
              : `${VOICE_GUIDANCE.speed.hint} This provider has no speaking-rate control, so it ignores this.`
          }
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
              formatValue={(next) => `${next.toFixed(2)}×`}
            />
          )}
        </Field>

        <Field
          label={VOICE_GUIDANCE.stability.label}
          hint={VOICE_GUIDANCE.stability.hint}
          error={errorFor("stability")}
        >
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

        <Field
          label={VOICE_GUIDANCE.similarityBoost.label}
          hint={VOICE_GUIDANCE.similarityBoost.hint}
          error={errorFor("similarityBoost")}
        >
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
        hint="The two settings that decide how long the caller waits before hearing anything."
      >
        <Switch
          label={VOICE_GUIDANCE.stream.label}
          hint={VOICE_GUIDANCE.stream.hint}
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

        <Field
          label={VOICE_GUIDANCE.bufferSize.label}
          hint={VOICE_GUIDANCE.bufferSize.hint}
          error={errorFor("bufferSize")}
        >
          {(control) => (
            <Stack gap="xs">
              <Slider
                {...control}
                min={20}
                max={1000}
                step={10}
                value={value.bufferSize}
                onChange={(next) => onChange({ bufferSize: next })}
                formatValue={(next) => `${next} chars`}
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
          label={VOICE_GUIDANCE.caching.label}
          hint={VOICE_GUIDANCE.caching.hint}
          labelFirst
          checked={value.caching}
          onChange={(event) => onChange({ caching: event.target.checked })}
        />
      </Fieldset>
    </Stack>
  );
}
