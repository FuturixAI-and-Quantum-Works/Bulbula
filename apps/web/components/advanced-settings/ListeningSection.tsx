"use client";

import { findProvider } from "@voxai/core";
import { Field, HelpText, Input, SegmentStrip, Stack, Switch, TagInput } from "@voxai/ui";
import { sectionById, type SectionPath } from "../../lib/advanced-settings";
import {
  CONVERSATION_GUIDANCE,
  formatFraction,
  TRANSCRIBER_GUIDANCE,
} from "../../lib/agent-guidance";
import { ControlList } from "./ControlList";
import { guide } from "./guide";
import { OptionalSlider } from "./OptionalSlider";
import type { AdvancedSectionProps, Control } from "./section-types";
import { SliderSetting } from "./SliderSetting";

/**
 * How the agent hears the caller and decides they have finished: speech recognition, the
 * pause before it replies, and the provider's own end-of-turn model.
 *
 * Ported from the old Speech tab and the noise setting of the Conversation tab. The pause
 * allowance in the schematic is a conversation setting, but it is added to the pause before
 * a reply, so the timeline counts both.
 */

/**
 * The band that sounds natural, from the schema's own note: below about 150ms normal
 * mid-sentence pauses start triggering responses, and past 400ms the delay is audible as
 * hesitation.
 */
const ENDPOINTING_MIN_NATURAL = 150;
const ENDPOINTING_MAX_NATURAL = 400;

/** Milliseconds as seconds to one decimal place, such as "0.5 s". */
function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

const LANGUAGE_TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

const CONTROLS = {
  "config.transcriber.language": {
    render: ({ config, label, error, patch }) => {
      const provider = findProvider("stt", config.transcriber.provider);
      const detectsLanguage =
        provider !== undefined && "autoDetectLanguage" in provider && provider.autoDetectLanguage;
      return (
        <Field
          {...guide(
            label,
            TRANSCRIBER_GUIDANCE.language,
            detectsLanguage
              ? undefined
              : "This provider cannot detect language itself, so it needs one.",
          )}
          error={error}
        >
          {(control) => (
            <Input
              {...control}
              placeholder="en-US"
              value={config.transcriber.language ?? ""}
              onChange={(event) => {
                const next = event.target.value.trim();
                // Cleared to undefined rather than an empty string: the schema's field is
                // optional and an empty string fails its BCP 47 pattern, so a cleared field
                // would otherwise be unsaveable.
                patch("transcriber", next === "" ? { language: undefined } : { language: next });
              }}
            />
          )}
        </Field>
      );
    },
    defaultText: (baseline) => baseline.transcriber.language ?? "not set",
  },

  "config.transcriber.languageHints": {
    render: ({ config, label, error, patch }) => {
      const provider = findProvider("stt", config.transcriber.provider);
      const detectsLanguage =
        provider !== undefined && "autoDetectLanguage" in provider && provider.autoDetectLanguage;
      return (
        <Field
          {...guide(
            label,
            TRANSCRIBER_GUIDANCE.languageHints,
            detectsLanguage
              ? undefined
              : "This provider cannot switch language mid-stream, so these have no effect on it.",
          )}
          error={error}
        >
          {(control) => (
            <TagInput
              {...control}
              value={config.transcriber.languageHints}
              onChange={(next) => patch("transcriber", { languageHints: [...next] })}
              placeholder="hi-IN"
              maxTags={10}
              itemNoun="language tag"
              // Rejected where it was typed, so a mistyped tag is not a save error on a
              // setting that is collapsed out of sight.
              normalize={(raw) => (LANGUAGE_TAG.test(raw) ? raw : null)}
            />
          )}
        </Field>
      );
    },
    defaultText: () => "none",
  },

  "config.transcriber.keywords": {
    render: ({ config, label, error, patch }) => (
      <Field {...guide(label, TRANSCRIBER_GUIDANCE.keywords)} error={error}>
        {(control) => (
          <TagInput
            {...control}
            value={config.transcriber.keywords}
            onChange={(next) => patch("transcriber", { keywords: [...next] })}
            placeholder="Add a word or phrase"
            maxTags={100}
            maxTagLength={80}
            itemNoun="keyword"
          />
        )}
      </Field>
    ),
    defaultText: () => "none",
  },

  "config.transcriber.endpointingMs": {
    render: ({ config, label, error, patch }) => {
      const { endpointingMs } = config.transcriber;
      const pauseAllowanceMs = config.conversation.incrementalDelayMs;
      const replyAfter = formatSeconds(endpointingMs + pauseAllowanceMs);
      return (
        <Stack gap="md">
          <Stack gap="xs">
            <SegmentStrip
              label={`After the caller stops, the agent waits ${endpointingMs} milliseconds for endpointing and ${pauseAllowanceMs} milliseconds for a mid-sentence pause, then starts replying, about ${replyAfter} after the caller stopped`}
              segments={[
                { label: "Caller speaks", detail: "until stop", tone: "caller" },
                { label: "Endpointing", detail: `${endpointingMs} ms`, tone: "wait" },
                { label: "Pause allowance", detail: `${pauseAllowanceMs} ms`, tone: "allow" },
                { label: "Agent replies", detail: `about ${replyAfter} later`, tone: "agent" },
              ]}
            />
            <HelpText>
              Schematic, not to scale. Model and voice time come after this. The pause allowance is
              set under Turn taking.
            </HelpText>
          </Stack>
          <SliderSetting
            guidance={guide(label, TRANSCRIBER_GUIDANCE.endpointingMs)}
            error={error}
            value={endpointingMs}
            onChange={(next) => patch("transcriber", { endpointingMs: next })}
            scale={{ min: 50, max: 2000, step: 10, unit: "ms" }}
            warning={
              // A warning rather than an error: both ends are legal values and occasionally
              // the right choice. What matters is knowing the value has left the band that
              // sounds natural, and why.
              <>
                {endpointingMs < ENDPOINTING_MIN_NATURAL ? (
                  <HelpText tone="error">
                    Below {ENDPOINTING_MIN_NATURAL}ms the agent will cut people off mid-breath.
                  </HelpText>
                ) : null}
                {endpointingMs > ENDPOINTING_MAX_NATURAL ? (
                  <HelpText tone="error">
                    Above {ENDPOINTING_MAX_NATURAL}ms the pause before each reply is audible as
                    hesitation.
                  </HelpText>
                ) : null}
              </>
            }
          />
        </Stack>
      );
    },
    defaultText: (baseline) => `${baseline.transcriber.endpointingMs}ms`,
  },

  "config.transcriber.vadThreshold": {
    render: ({ config, label, error, patch }) => (
      <SliderSetting
        guidance={guide(label, TRANSCRIBER_GUIDANCE.vadThreshold)}
        error={error}
        value={config.transcriber.vadThreshold}
        onChange={(next) => patch("transcriber", { vadThreshold: next })}
        scale={{ min: 0, max: 1, step: 0.05, formatValue: formatFraction }}
      />
    ),
    defaultText: (baseline) => formatFraction(baseline.transcriber.vadThreshold),
  },

  "config.transcriber.vadPrefixPaddingMs": {
    render: ({ config, label, error, patch }) => (
      <SliderSetting
        guidance={guide(label, TRANSCRIBER_GUIDANCE.vadPrefixPaddingMs)}
        error={error}
        value={config.transcriber.vadPrefixPaddingMs}
        onChange={(next) => patch("transcriber", { vadPrefixPaddingMs: next })}
        scale={{ min: 0, max: 1000, step: 10, unit: "ms" }}
      />
    ),
    defaultText: (baseline) => `${baseline.transcriber.vadPrefixPaddingMs}ms`,
  },

  "config.transcriber.noiseReduction": {
    render: ({ config, label, patch }) => (
      // A `Switch` rather than a `Field` wrapping one: the switch's own row is its label,
      // so a `Field` would render a second label for the same input.
      <Switch
        {...guide(label, TRANSCRIBER_GUIDANCE.noiseReduction)}
        labelFirst
        checked={config.transcriber.noiseReduction}
        onChange={(event) => patch("transcriber", { noiseReduction: event.target.checked })}
      />
    ),
    defaultText: (baseline) => (baseline.transcriber.noiseReduction ? "on" : "off"),
  },

  "config.transcriber.endOfTurnThreshold": {
    render: ({ config, label, error, patch }) => (
      <OptionalSlider
        guidance={guide(label, TRANSCRIBER_GUIDANCE.endOfTurnThreshold)}
        error={error}
        enabled={config.transcriber.endOfTurnThreshold !== undefined}
        onToggle={(on) =>
          patch(
            "transcriber",
            on
              ? // 0.7 rather than the middle of the range: a threshold low enough to fire on
                // an unfinished sentence defeats the point of asking the model at all. The
                // timeout is set with it, since the schema pairs them and a threshold with no
                // ceiling can stall a call.
                { endOfTurnThreshold: 0.7, endOfTurnTimeoutMs: 1500 }
              : { endOfTurnThreshold: undefined, endOfTurnTimeoutMs: undefined },
          )
        }
        value={config.transcriber.endOfTurnThreshold ?? 0.7}
        onChange={(next) => patch("transcriber", { endOfTurnThreshold: next })}
        scale={{ min: 0, max: 1, step: 0.05, formatValue: formatFraction }}
      />
    ),
    defaultText: () => "off, the fixed pause decides",
    alsoReset: ["config.transcriber.endOfTurnTimeoutMs"],
  },

  "config.transcriber.endOfTurnTimeoutMs": {
    render: ({ config, label, error, patch }) => (
      <SliderSetting
        guidance={guide(label, TRANSCRIBER_GUIDANCE.endOfTurnTimeoutMs)}
        error={error}
        value={config.transcriber.endOfTurnTimeoutMs ?? 1500}
        onChange={(next) => patch("transcriber", { endOfTurnTimeoutMs: next })}
        scale={{ min: 100, max: 5000, step: 50, unit: "ms" }}
      />
    ),
    defaultText: () => "unset",
    requires: (config) => config.transcriber.endOfTurnThreshold !== undefined,
  },

  "config.conversation.noiseCancellationPercent": {
    render: ({ config, label, error, patch }) => (
      <OptionalSlider
        guidance={guide(label, CONVERSATION_GUIDANCE.noiseCancellationPercent)}
        error={error}
        enabled={config.conversation.noiseCancellationPercent !== undefined}
        onToggle={(on) => patch("conversation", { noiseCancellationPercent: on ? 50 : undefined })}
        value={config.conversation.noiseCancellationPercent ?? 50}
        onChange={(next) => patch("conversation", { noiseCancellationPercent: next })}
        scale={{ min: 0, max: 100, step: 5, unit: "%" }}
      />
    ),
    defaultText: () => "off",
  },
} satisfies Record<SectionPath<"listening">, Control>;

export function ListeningSection(props: AdvancedSectionProps) {
  return <ControlList {...props} section={sectionById("listening")} controls={CONTROLS} />;
}
