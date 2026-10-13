"use client";

import { reasoningEfforts, type LlmConfig } from "@voxai/core";
import { Field, Fieldset, HelpText, Select, Slider, Stack } from "@voxai/ui";
import { guided, LLM_GUIDANCE } from "../../lib/agent-guidance";
import type { SectionProps } from "./draft";
import { ProviderModelFields } from "./ProviderModelFields";

/**
 * The model and its sampling settings. The prompt lives in `PromptTab`.
 *
 * The sampling controls are grouped separately and the defaults are stated in their
 * help text rather than only being the initial values. Someone who has moved
 * temperature to 1.0 and made the agent unreliable needs to be able to find their
 * way back without reading the schema.
 */

export type ModelTabProps = SectionProps<LlmConfig>;

export function ModelTab({ value, onChange, errorFor }: ModelTabProps) {
  return (
    <Stack gap="xxl">
      <Fieldset legend="Provider" hint="Which model generates the replies.">
        <ProviderModelFields
          kind="llm"
          provider={value.provider}
          model={value.model}
          onChange={(next) => onChange(next)}
          providerLabel={LLM_GUIDANCE.provider.label}
          providerHint={LLM_GUIDANCE.provider.hint}
          modelLabel={LLM_GUIDANCE.model.label}
          modelHint={LLM_GUIDANCE.model.hint}
          providerError={errorFor("provider")}
          modelError={errorFor("model")}
        />
      </Fieldset>

      <Fieldset
        legend="Response shape"
        hint="How long the agent talks and how much it thinks first; both add latency."
      >
        <Field
          {...guided(LLM_GUIDANCE.maxTokens)}
          error={errorFor("maxTokens")}
        >
          {(control) => (
            <Stack gap="xs">
              <Slider
                {...control}
                min={16}
                max={4096}
                step={16}
                value={value.maxTokens}
                onChange={(next) => onChange({ maxTokens: next })}
                unit="tokens"
              />
              {/*
                Roughly 4 characters per token and about 15 characters a second of
                speech, so a token is about a quarter-second spoken. The point is not
                precision: it is that 1000 tokens is over a minute of uninterrupted
                talking, which nobody listens to on a phone call.
              */}
              <HelpText tone={value.maxTokens > 600 ? "error" : "muted"}>
                Around {Math.round((value.maxTokens * 4) / 15)} seconds of speech at the ceiling.
                {value.maxTokens > 600
                  ? " Callers interrupt long replies, so most of this is never heard."
                  : null}
              </HelpText>
            </Stack>
          )}
        </Field>

        <Field
          {...guided(LLM_GUIDANCE.reasoningEffort)}
          error={errorFor("reasoningEffort")}
        >
          {(control) => (
            <Select
              {...control}
              value={value.reasoningEffort ?? ""}
              placeholder="Provider default"
              onChange={(event) => {
                const next = event.target.value;
                onChange({
                  // The placeholder's empty value means "unset", which the schema
                  // expresses as the field being absent.
                  reasoningEffort:
                    next === "" ? undefined : reasoningEfforts.find((effort) => effort === next),
                });
              }}
            >
              {reasoningEfforts.map((effort) => (
                <option key={effort} value={effort}>
                  {effort}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </Fieldset>

      <Fieldset
        legend="Sampling"
        hint="How much the model varies its wording; lower is more repeatable."
      >
        <Field
          {...guided(LLM_GUIDANCE.temperature)}
          error={errorFor("temperature")}
        >
          {(control) => (
            <Stack gap="xs">
              <Slider
                {...control}
                min={0}
                max={2}
                step={0.05}
                value={value.temperature}
                onChange={(next) => onChange({ temperature: next })}
              />
              {value.temperature > 0.8 ? (
                <HelpText tone="error">
                  Above 0.8 the same question starts getting materially different answers, which
                  reads as unreliability on a call.
                </HelpText>
              ) : null}
            </Stack>
          )}
        </Field>

        <Field
          {...guided(LLM_GUIDANCE.topP)}
          error={errorFor("topP")}
        >
          {(control) => (
            <Slider
              {...control}
              min={0}
              max={1}
              step={0.05}
              value={value.topP}
              onChange={(next) => onChange({ topP: next })}
            />
          )}
        </Field>

        <Field
          {...guided(LLM_GUIDANCE.presencePenalty)}
          error={errorFor("presencePenalty")}
        >
          {(control) => (
            <Slider
              {...control}
              min={-2}
              max={2}
              step={0.1}
              value={value.presencePenalty}
              onChange={(next) => onChange({ presencePenalty: next })}
            />
          )}
        </Field>

        <Field
          {...guided(LLM_GUIDANCE.frequencyPenalty)}
          error={errorFor("frequencyPenalty")}
        >
          {(control) => (
            <Slider
              {...control}
              min={-2}
              max={2}
              step={0.1}
              value={value.frequencyPenalty}
              onChange={(next) => onChange({ frequencyPenalty: next })}
            />
          )}
        </Field>
      </Fieldset>
    </Stack>
  );
}
