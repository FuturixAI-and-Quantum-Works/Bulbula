"use client";

import { HelpText, Switch } from "@voxai/ui";
import { sectionById, type SectionPath } from "../../lib/advanced-settings";
import { CONVERSATION_GUIDANCE } from "../../lib/agent-guidance";
import { ControlList } from "./ControlList";
import { guide } from "./guide";
import type { AdvancedSectionProps, Control } from "./section-types";
import { SliderSetting } from "./SliderSetting";

/**
 * Greeting timing, interruptions and the little sounds in between.
 *
 * Ported from the old Conversation tab. The two backchanneling timings hang off the
 * backchanneling switch and stay out of the list while it is off, as they did there.
 */

const CONTROLS = {
  "config.conversation.welcomeMessageDelayMs": {
    render: ({ config, label, error, patch }) => (
      <SliderSetting
        guidance={guide(label, CONVERSATION_GUIDANCE.welcomeMessageDelayMs)}
        error={error}
        value={config.conversation.welcomeMessageDelayMs}
        onChange={(next) => patch("conversation", { welcomeMessageDelayMs: next })}
        scale={{ min: 0, max: 5000, step: 100, unit: "ms" }}
      />
    ),
    defaultText: (baseline) => `${baseline.conversation.welcomeMessageDelayMs}ms`,
  },

  "config.conversation.discardPreWelcomeUtterance": {
    render: ({ config, label, patch }) => (
      <Switch
        {...guide(label, CONVERSATION_GUIDANCE.discardPreWelcomeUtterance)}
        labelFirst
        checked={config.conversation.discardPreWelcomeUtterance}
        onChange={(event) =>
          patch("conversation", { discardPreWelcomeUtterance: event.target.checked })
        }
      />
    ),
    defaultText: (baseline) => (baseline.conversation.discardPreWelcomeUtterance ? "on" : "off"),
  },

  "config.conversation.interruptionWordCount": {
    render: ({ config, label, error, patch }) => {
      const { interruptionWordCount } = config.conversation;
      return (
        <SliderSetting
          guidance={guide(label, CONVERSATION_GUIDANCE.interruptionWordCount)}
          error={error}
          value={interruptionWordCount}
          onChange={(next) => patch("conversation", { interruptionWordCount: next })}
          scale={{ min: 1, max: 10, step: 1, unit: "words" }}
          warning={
            <>
              {interruptionWordCount === 1 ? (
                <HelpText tone="error">
                  At one word a cough or an “mm-hm” cuts the agent off mid-sentence.
                </HelpText>
              ) : null}
              {interruptionWordCount > 3 ? (
                <HelpText tone="error">
                  Past three words the caller has to talk over the agent for a noticeable stretch
                  before it stops.
                </HelpText>
              ) : null}
            </>
          }
        />
      );
    },
    defaultText: (baseline) => `${baseline.conversation.interruptionWordCount} words`,
  },

  "config.conversation.interruptionBackoffMs": {
    render: ({ config, label, error, patch }) => (
      <SliderSetting
        guidance={guide(label, CONVERSATION_GUIDANCE.interruptionBackoffMs)}
        error={error}
        value={config.conversation.interruptionBackoffMs}
        onChange={(next) => patch("conversation", { interruptionBackoffMs: next })}
        scale={{ min: 0, max: 2000, step: 50, unit: "ms" }}
      />
    ),
    defaultText: (baseline) => `${baseline.conversation.interruptionBackoffMs}ms`,
  },

  "config.conversation.incrementalDelayMs": {
    render: ({ config, label, error, patch }) => (
      <SliderSetting
        guidance={guide(label, CONVERSATION_GUIDANCE.incrementalDelayMs)}
        error={error}
        value={config.conversation.incrementalDelayMs}
        onChange={(next) => patch("conversation", { incrementalDelayMs: next })}
        scale={{ min: 0, max: 3000, step: 50, unit: "ms" }}
      />
    ),
    defaultText: (baseline) => `${baseline.conversation.incrementalDelayMs}ms`,
  },

  "config.conversation.backchanneling": {
    render: ({ config, label, patch }) => (
      <Switch
        {...guide(label, CONVERSATION_GUIDANCE.backchanneling)}
        labelFirst
        checked={config.conversation.backchanneling}
        onChange={(event) => patch("conversation", { backchanneling: event.target.checked })}
      />
    ),
    defaultText: (baseline) => (baseline.conversation.backchanneling ? "on" : "off"),
  },

  "config.conversation.backchannelingStartDelaySec": {
    render: ({ config, label, error, patch, inactive }) => (
      <SliderSetting
        guidance={guide(
          label,
          CONVERSATION_GUIDANCE.backchannelingStartDelaySec,
          inactive ? "Has no effect until backchanneling is on." : undefined,
        )}
        error={error}
        value={config.conversation.backchannelingStartDelaySec}
        onChange={(next) => patch("conversation", { backchannelingStartDelaySec: next })}
        scale={{ min: 1, max: 30, step: 1, unit: "s" }}
      />
    ),
    defaultText: (baseline) => `${baseline.conversation.backchannelingStartDelaySec}s`,
    requires: (config) => config.conversation.backchanneling,
  },

  "config.conversation.backchannelingGapSec": {
    render: ({ config, label, error, patch, inactive }) => (
      <SliderSetting
        guidance={guide(
          label,
          CONVERSATION_GUIDANCE.backchannelingGapSec,
          inactive ? "Has no effect until backchanneling is on." : undefined,
        )}
        error={error}
        value={config.conversation.backchannelingGapSec}
        onChange={(next) => patch("conversation", { backchannelingGapSec: next })}
        scale={{ min: 1, max: 60, step: 1, unit: "s" }}
      />
    ),
    defaultText: (baseline) => `${baseline.conversation.backchannelingGapSec}s`,
    requires: (config) => config.conversation.backchanneling,
  },

  "config.conversation.useFillers": {
    render: ({ config, label, patch }) => (
      <Switch
        {...guide(label, CONVERSATION_GUIDANCE.useFillers)}
        labelFirst
        checked={config.conversation.useFillers}
        onChange={(event) => patch("conversation", { useFillers: event.target.checked })}
      />
    ),
    defaultText: (baseline) => (baseline.conversation.useFillers ? "on" : "off"),
  },
} satisfies Record<SectionPath<"turn-taking">, Control>;

export function TurnTakingSection(props: AdvancedSectionProps) {
  return <ControlList {...props} section={sectionById("turn-taking")} controls={CONTROLS} />;
}
