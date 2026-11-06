"use client";

import { findProvider } from "@voxai/core";
import { HelpText, Stack, Switch } from "@voxai/ui";
import { sectionById, type SectionPath } from "../../lib/advanced-settings";
import { formatFraction, VOICE_GUIDANCE } from "../../lib/agent-guidance";
import { ControlList } from "./ControlList";
import { guide } from "./guide";
import { OptionalSlider } from "./OptionalSlider";
import type { AdvancedSectionProps, Control } from "./section-types";
import { SliderSetting } from "./SliderSetting";

/**
 * Pace and expression of the chosen voice, and the latency it trades for them.
 *
 * Ported from the tuning half of the old Voice tab. Choosing the voice itself is not here:
 * it is the one setting in the old tab that is not a tuning knob.
 */

const CONTROLS = {
  "config.synthesizer.speed": {
    render: ({ config, label, error, patch }) => {
      const provider = findProvider("tts", config.synthesizer.provider);
      const supportsSpeed =
        provider !== undefined && "speedControl" in provider && provider.speedControl;
      return (
        <SliderSetting
          guidance={guide(
            label,
            VOICE_GUIDANCE.speed,
            supportsSpeed ? undefined : "This provider has no speaking-rate control.",
          )}
          error={error}
          value={config.synthesizer.speed}
          disabled={!supportsSpeed}
          onChange={(next) => patch("synthesizer", { speed: next })}
          scale={{ min: 0.5, max: 2, step: 0.05, unit: "×" }}
        />
      );
    },
    defaultText: (baseline) => `${baseline.synthesizer.speed}×`,
  },

  "config.synthesizer.stability": {
    render: ({ config, label, error, patch }) => (
      <OptionalSlider
        guidance={guide(
          `Set ${label.toLowerCase()} explicitly`,
          VOICE_GUIDANCE.stability,
          "Left unset, the provider's own default applies.",
        )}
        error={error}
        enabled={config.synthesizer.stability !== undefined}
        onToggle={(on) => patch("synthesizer", { stability: on ? 0.5 : undefined })}
        value={config.synthesizer.stability ?? 0.5}
        onChange={(next) => patch("synthesizer", { stability: next })}
        scale={{ min: 0, max: 1, step: 0.05, formatValue: formatFraction }}
      />
    ),
    defaultText: () => "the provider's default",
  },

  "config.synthesizer.similarityBoost": {
    render: ({ config, label, error, patch }) => (
      <OptionalSlider
        guidance={guide(
          `Set ${label.toLowerCase()} explicitly`,
          VOICE_GUIDANCE.similarityBoost,
          "Left unset, the provider's own default applies.",
        )}
        error={error}
        enabled={config.synthesizer.similarityBoost !== undefined}
        onToggle={(on) => patch("synthesizer", { similarityBoost: on ? 0.75 : undefined })}
        value={config.synthesizer.similarityBoost ?? 0.75}
        onChange={(next) => patch("synthesizer", { similarityBoost: next })}
        scale={{ min: 0, max: 1, step: 0.05, formatValue: formatFraction }}
      />
    ),
    defaultText: () => "the provider's default",
  },

  "config.synthesizer.bufferSize": {
    render: ({ config, label, error, patch }) => (
      <SliderSetting
        guidance={guide(label, VOICE_GUIDANCE.bufferSize)}
        error={error}
        value={config.synthesizer.bufferSize}
        onChange={(next) => patch("synthesizer", { bufferSize: next })}
        scale={{ min: 20, max: 1000, step: 10, unit: "chars" }}
        warning={
          config.synthesizer.bufferSize < 80 ? (
            <HelpText tone="error">
              Below about 80 characters the buffer cuts mid-clause, and the voice cannot intone a
              fragment correctly.
            </HelpText>
          ) : null
        }
      />
    ),
    defaultText: (baseline) => `${baseline.synthesizer.bufferSize} characters`,
  },

  "config.synthesizer.stream": {
    render: ({ config, label, patch }) => (
      <Stack gap="xs">
        <Switch
          {...guide(label, VOICE_GUIDANCE.stream)}
          labelFirst
          checked={config.synthesizer.stream}
          onChange={(event) => patch("synthesizer", { stream: event.target.checked })}
        />
        {/*
          Streaming off is legal and almost always a mistake, so it says so rather than being
          silently accepted. Not an error: a provider being debugged is a real reason to turn
          it off.
        */}
        {config.synthesizer.stream ? null : (
          <HelpText tone="error">
            With streaming off the agent stays silent for the whole synthesis, which adds most of a
            second to every turn.
          </HelpText>
        )}
      </Stack>
    ),
    defaultText: (baseline) => (baseline.synthesizer.stream ? "on" : "off"),
  },

  "config.synthesizer.caching": {
    render: ({ config, label, patch }) => (
      <Switch
        {...guide(label, VOICE_GUIDANCE.caching)}
        labelFirst
        checked={config.synthesizer.caching}
        onChange={(event) => patch("synthesizer", { caching: event.target.checked })}
      />
    ),
    defaultText: (baseline) => (baseline.synthesizer.caching ? "on" : "off"),
  },
} satisfies Record<SectionPath<"voice-tuning">, Control>;

export function VoiceTuningSection(props: AdvancedSectionProps) {
  return <ControlList {...props} section={sectionById("voice-tuning")} controls={CONTROLS} />;
}
