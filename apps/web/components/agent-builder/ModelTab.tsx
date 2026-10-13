"use client";

import { findProvider, reasoningEfforts, type LlmConfig } from "@voxai/core";
import { Field, Fieldset, HelpText, Input, Select, Slider, Stack, Textarea } from "@voxai/ui";
import { LLM_GUIDANCE } from "../../lib/agent-guidance";
import type { SectionProps } from "./draft";
import { ProviderModelFields } from "./ProviderModelFields";

/**
 * The model, its sampling settings, and the prompt.
 *
 * The prompt comes first and gets the most room, because it is the highest-leverage
 * text in the whole configuration: every other setting on this tab adjusts how the
 * model says something, and the prompt decides what it says at all.
 *
 * The sampling controls are grouped separately and the defaults are stated in their
 * help text rather than only being the initial values. Someone who has moved
 * temperature to 1.0 and made the agent unreliable needs to be able to find their
 * way back without reading the schema.
 */

export type ModelTabProps = SectionProps<LlmConfig> & {
  /** Held outside the config because it is its own database column. */
  systemPrompt: string;
  onSystemPromptChange: (next: string) => void;
  systemPromptError?: string | undefined;
};

export function ModelTab({
  value,
  onChange,
  errorFor,
  systemPrompt,
  onSystemPromptChange,
  systemPromptError,
}: ModelTabProps) {
  const provider = findProvider("llm", value.provider);

  /**
   * Whether this provider takes a custom base URL, which is what makes the field
   * relevant. Azure routes by deployment and `custom` is any OpenAI-compatible
   * endpoint; for everything else the field is ignored, so showing it would invite
   * someone to fill in a value that silently does nothing.
   */
  const takesBaseUrl =
    provider !== undefined && "customBaseUrl" in provider && provider.customBaseUrl;

  return (
    <Stack gap="xxl">
      <Fieldset
        legend="Prompt"
        hint="Who the agent is, what it is for, and what it must never do. Written for speech: short sentences, no lists, no markdown — everything here gets read aloud."
      >
        <Field
          label={LLM_GUIDANCE.systemPrompt.label}
          hint={LLM_GUIDANCE.systemPrompt.hint}
          required
          error={systemPromptError}
        >
          {(control) => (
            <Textarea
              {...control}
              // Tall by default. A prompt is the one field on this screen someone
              // works in for ten minutes at a stretch, and a three-line box turns
              // that into scrolling through a keyhole.
              rows={16}
              placeholder={
                "You are Ada, the support line for Northwind Deliveries.\n\nKeep replies to one or two sentences. Ask one question at a time.\n\nIf the caller asks for a refund, transfer to a person rather than promising one."
              }
              value={systemPrompt}
              onChange={(event) => onSystemPromptChange(event.target.value)}
            />
          )}
        </Field>

        <Field
          label={LLM_GUIDANCE.systemPromptSuffix.label}
          hint={LLM_GUIDANCE.systemPromptSuffix.hint}
          error={errorFor("systemPromptSuffix")}
        >
          {(control) => (
            <Textarea
              {...control}
              rows={3}
              maxLength={4000}
              placeholder="Today is a public holiday, so deliveries are not running."
              value={value.systemPromptSuffix ?? ""}
              onChange={(event) => {
                const next = event.target.value;
                // Cleared to undefined rather than an empty string, so an emptied
                // field is absent from the config rather than stored as a blank
                // instruction appended to every prompt.
                onChange({ systemPromptSuffix: next === "" ? undefined : next });
              }}
            />
          )}
        </Field>
      </Fieldset>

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

        {takesBaseUrl ? (
          <Field
            label={LLM_GUIDANCE.baseUrl.label}
            hint={LLM_GUIDANCE.baseUrl.hint}
            error={errorFor("baseUrl")}
          >
            {(control) => (
              <Input
                {...control}
                type="url"
                placeholder="https://your-resource.openai.azure.com"
                value={value.baseUrl ?? ""}
                onChange={(event) => {
                  const next = event.target.value.trim();
                  // The schema validates this as a URL, and an empty string is not
                  // one, so clearing the field has to remove it rather than store a
                  // blank that blocks every save.
                  onChange({ baseUrl: next === "" ? undefined : next });
                }}
              />
            )}
          </Field>
        ) : null}
      </Fieldset>

      <Fieldset
        legend="Response shape"
        hint="How long the agent talks for, and how much it deliberates first. Both are latency the caller hears."
      >
        <Field
          label={LLM_GUIDANCE.maxTokens.label}
          hint={LLM_GUIDANCE.maxTokens.hint}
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
                formatValue={(next) => `${next} tokens`}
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
          label={LLM_GUIDANCE.reasoningEffort.label}
          hint={LLM_GUIDANCE.reasoningEffort.hint}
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
                    next === ""
                      ? undefined
                      : reasoningEfforts.find((effort) => effort === next),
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
        hint="How much the model varies its wording. Lower is more repeatable, which on a support line is the goal."
      >
        <Field
          label={LLM_GUIDANCE.temperature.label}
          hint={LLM_GUIDANCE.temperature.hint}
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
                formatValue={(next) => next.toFixed(2)}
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
          label={LLM_GUIDANCE.topP.label}
          hint={LLM_GUIDANCE.topP.hint}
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
              formatValue={(next) => next.toFixed(2)}
            />
          )}
        </Field>

        <Field
          label={LLM_GUIDANCE.presencePenalty.label}
          hint={LLM_GUIDANCE.presencePenalty.hint}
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
              formatValue={(next) => next.toFixed(1)}
            />
          )}
        </Field>

        <Field
          label={LLM_GUIDANCE.frequencyPenalty.label}
          hint={LLM_GUIDANCE.frequencyPenalty.hint}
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
              formatValue={(next) => next.toFixed(1)}
            />
          )}
        </Field>
      </Fieldset>
    </Stack>
  );
}
