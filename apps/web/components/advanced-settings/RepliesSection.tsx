"use client";

import { reasoningEfforts } from "@voxai/core";
import { Field, HelpText, Select, Textarea } from "@voxai/ui";
import { sectionById, type SectionPath } from "../../lib/advanced-settings";
import { LLM_GUIDANCE } from "../../lib/agent-guidance";
import { ControlList } from "./ControlList";
import { guide } from "./guide";
import type { AdvancedSectionProps, Control } from "./section-types";
import { SliderSetting } from "./SliderSetting";

/**
 * How long, how varied and how careful the model's answers are: the sampling settings, the
 * reply ceiling, how long it thinks first, and the instructions appended to the prompt.
 *
 * Ported from the old Model and Prompt tabs. The system prompt itself stays where it was,
 * since it is the one field here that is not a tuning knob.
 */

/** Roughly 4 characters a token and 15 characters a second of speech. */
function secondsOfSpeech(tokens: number): number {
  return Math.round((tokens * 4) / 15);
}

const CONTROLS = {
  "config.llm.maxTokens": {
    render: ({ config, label, error, patch }) => {
      const { maxTokens } = config.llm;
      return (
        <SliderSetting
          guidance={guide(label, LLM_GUIDANCE.maxTokens)}
          error={error}
          value={maxTokens}
          onChange={(next) => patch("llm", { maxTokens: next })}
          scale={{ min: 16, max: 4096, step: 16, unit: "tokens" }}
          warning={
            // The point is not precision: it is that 1000 tokens is over a minute of
            // uninterrupted talking, which nobody listens to on a phone call.
            <HelpText tone={maxTokens > 600 ? "error" : "muted"}>
              Around {secondsOfSpeech(maxTokens)} seconds of speech at the ceiling.
              {maxTokens > 600
                ? " Callers interrupt long replies, so most of this is never heard."
                : null}
            </HelpText>
          }
        />
      );
    },
    defaultText: (baseline) => `${baseline.llm.maxTokens} tokens`,
  },

  "config.llm.temperature": {
    render: ({ config, label, error, patch }) => (
      <SliderSetting
        guidance={guide(label, LLM_GUIDANCE.temperature)}
        error={error}
        value={config.llm.temperature}
        onChange={(next) => patch("llm", { temperature: next })}
        scale={{ min: 0, max: 2, step: 0.05 }}
        warning={
          config.llm.temperature > 0.8 ? (
            <HelpText tone="error">
              Above 0.8 the same question starts getting materially different answers, which reads
              as unreliability on a call.
            </HelpText>
          ) : null
        }
      />
    ),
    defaultText: (baseline) => String(baseline.llm.temperature),
  },

  "config.llm.topP": {
    render: ({ config, label, error, patch }) => (
      <SliderSetting
        guidance={guide(label, LLM_GUIDANCE.topP)}
        error={error}
        value={config.llm.topP}
        onChange={(next) => patch("llm", { topP: next })}
        scale={{ min: 0, max: 1, step: 0.05 }}
      />
    ),
    defaultText: (baseline) => String(baseline.llm.topP),
  },

  "config.llm.presencePenalty": {
    render: ({ config, label, error, patch }) => (
      <SliderSetting
        guidance={guide(label, LLM_GUIDANCE.presencePenalty)}
        error={error}
        value={config.llm.presencePenalty}
        onChange={(next) => patch("llm", { presencePenalty: next })}
        scale={{ min: -2, max: 2, step: 0.1 }}
      />
    ),
    defaultText: (baseline) => String(baseline.llm.presencePenalty),
  },

  "config.llm.frequencyPenalty": {
    render: ({ config, label, error, patch }) => (
      <SliderSetting
        guidance={guide(label, LLM_GUIDANCE.frequencyPenalty)}
        error={error}
        value={config.llm.frequencyPenalty}
        onChange={(next) => patch("llm", { frequencyPenalty: next })}
        scale={{ min: -2, max: 2, step: 0.1 }}
      />
    ),
    defaultText: (baseline) => String(baseline.llm.frequencyPenalty),
  },

  "config.llm.reasoningEffort": {
    render: ({ config, label, error, patch }) => (
      <Field {...guide(label, LLM_GUIDANCE.reasoningEffort)} error={error}>
        {(control) => (
          <Select
            {...control}
            value={config.llm.reasoningEffort ?? ""}
            placeholder="Provider default"
            onChange={(event) => {
              const next = event.target.value;
              patch("llm", {
                // The placeholder's empty value means "unset", which the schema expresses
                // as the field being absent.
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
    ),
    defaultText: (baseline) => baseline.llm.reasoningEffort ?? "the provider's default",
  },

  "config.llm.systemPromptSuffix": {
    render: ({ config, label, error, patch }) => (
      <Field {...guide(label, LLM_GUIDANCE.systemPromptSuffix)} error={error}>
        {(control) => (
          <Textarea
            {...control}
            lang={config.primaryLanguage}
            rows={3}
            maxLength={4000}
            placeholder="Today is a public holiday, so deliveries are not running."
            value={config.llm.systemPromptSuffix ?? ""}
            onChange={(event) => {
              const next = event.target.value;
              // Cleared to undefined rather than an empty string, so an emptied field is
              // absent from the config rather than a blank instruction appended to every
              // prompt.
              patch("llm", { systemPromptSuffix: next === "" ? undefined : next });
            }}
          />
        )}
      </Field>
    ),
    defaultText: () => "empty",
  },
} satisfies Record<SectionPath<"replies">, Control>;

export function RepliesSection(props: AdvancedSectionProps) {
  return <ControlList {...props} section={sectionById("replies")} controls={CONTROLS} />;
}
