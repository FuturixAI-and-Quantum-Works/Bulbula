"use client";

import { Switch } from "@voxai/ui";
import { sectionById, type SectionPath } from "../../lib/advanced-settings";
import { CONVERSATION_GUIDANCE } from "../../lib/agent-guidance";
import { CallingHoursSetting } from "./CallingHoursSetting";
import { ControlList } from "./ControlList";
import { guide } from "./guide";
import type { AdvancedSectionProps, Control } from "./section-types";
import { SliderSetting } from "./SliderSetting";

/**
 * Recording, voicemail, keypad input, retries and calling hours.
 *
 * Ported from the old Phone tab. The carrier, the number and the hand-over to a person are
 * not here: they are choices about who is called and by what, not tuning. The voicemail
 * timings hang off the voicemail switch and stay out of the list while it is off.
 */

const CONTROLS = {
  "config.conversation.recordCalls": {
    render: ({ config, label, patch }) => (
      <Switch
        {...guide(label, CONVERSATION_GUIDANCE.recordCalls)}
        labelFirst
        checked={config.conversation.recordCalls}
        onChange={(event) => patch("conversation", { recordCalls: event.target.checked })}
      />
    ),
    defaultText: (baseline) => (baseline.conversation.recordCalls ? "on" : "off"),
  },

  "config.conversation.voicemailDetection": {
    render: ({ config, label, patch }) => (
      <Switch
        {...guide(label, CONVERSATION_GUIDANCE.voicemailDetection)}
        labelFirst
        checked={config.conversation.voicemailDetection}
        onChange={(event) => patch("conversation", { voicemailDetection: event.target.checked })}
      />
    ),
    defaultText: (baseline) => (baseline.conversation.voicemailDetection ? "on" : "off"),
  },

  "config.conversation.voicemailDetectionWindowSec": {
    render: ({ config, label, error, patch, inactive }) => (
      <SliderSetting
        guidance={guide(
          label,
          CONVERSATION_GUIDANCE.voicemailDetectionWindowSec,
          inactive ? "Has no effect until voicemail detection is on." : undefined,
        )}
        error={error}
        value={config.conversation.voicemailDetectionWindowSec}
        onChange={(next) => patch("conversation", { voicemailDetectionWindowSec: next })}
        scale={{ min: 5, max: 60, step: 1, unit: "s" }}
      />
    ),
    defaultText: (baseline) => `${baseline.conversation.voicemailDetectionWindowSec}s`,
    requires: (config) => config.conversation.voicemailDetection,
  },

  "config.conversation.voicemailCheckIntervalSec": {
    render: ({ config, label, error, patch, inactive }) => (
      <SliderSetting
        guidance={guide(
          label,
          CONVERSATION_GUIDANCE.voicemailCheckIntervalSec,
          inactive ? "Has no effect until voicemail detection is on." : undefined,
        )}
        error={error}
        value={config.conversation.voicemailCheckIntervalSec}
        onChange={(next) => patch("conversation", { voicemailCheckIntervalSec: next })}
        scale={{ min: 1, max: 30, step: 1, unit: "s" }}
      />
    ),
    defaultText: (baseline) => `${baseline.conversation.voicemailCheckIntervalSec}s`,
    requires: (config) => config.conversation.voicemailDetection,
  },

  "config.conversation.voicemailMinWords": {
    render: ({ config, label, error, patch, inactive }) => (
      <SliderSetting
        guidance={guide(
          label,
          CONVERSATION_GUIDANCE.voicemailMinWords,
          inactive ? "Has no effect until voicemail detection is on." : undefined,
        )}
        error={error}
        value={config.conversation.voicemailMinWords}
        onChange={(next) => patch("conversation", { voicemailMinWords: next })}
        scale={{ min: 3, max: 50, step: 1, unit: "words" }}
      />
    ),
    defaultText: (baseline) => `${baseline.conversation.voicemailMinWords} words`,
    requires: (config) => config.conversation.voicemailDetection,
  },

  "config.conversation.dtmfEnabled": {
    render: ({ config, label, patch }) => (
      <Switch
        {...guide(label, CONVERSATION_GUIDANCE.dtmfEnabled)}
        labelFirst
        checked={config.conversation.dtmfEnabled}
        onChange={(event) => patch("conversation", { dtmfEnabled: event.target.checked })}
      />
    ),
    defaultText: (baseline) => (baseline.conversation.dtmfEnabled ? "on" : "off"),
  },

  "config.conversation.autoReschedule": {
    render: ({ config, label, patch }) => (
      <Switch
        {...guide(label, CONVERSATION_GUIDANCE.autoReschedule)}
        labelFirst
        checked={config.conversation.autoReschedule}
        onChange={(event) => patch("conversation", { autoReschedule: event.target.checked })}
      />
    ),
    defaultText: (baseline) => (baseline.conversation.autoReschedule ? "on" : "off"),
  },

  "config.guardrails": {
    render: ({ config, label, error, errorFor, onChange }) => (
      <CallingHoursSetting
        label={label}
        guardrails={config.guardrails}
        onChange={(next) => onChange({ ...config, guardrails: next })}
        error={error}
        errorFor={errorFor}
      />
    ),
    defaultText: () => "no window",
  },
} satisfies Record<SectionPath<"phone-behaviour">, Control>;

export function PhoneBehaviourSection(props: AdvancedSectionProps) {
  return <ControlList {...props} section={sectionById("phone-behaviour")} controls={CONTROLS} />;
}
