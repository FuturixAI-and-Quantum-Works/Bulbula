"use client";

import { Field, HelpText, Input, Switch } from "@voxai/ui";
import { sectionById, type SectionPath } from "../../lib/advanced-settings";
import { CONVERSATION_GUIDANCE, formatSec } from "../../lib/agent-guidance";
import { languageLabel } from "../../lib/agent-languages";
import { ControlList } from "./ControlList";
import { guide } from "./guide";
import type { AdvancedSectionProps, Control } from "./section-types";
import { SliderSetting } from "./SliderSetting";

/**
 * When a call ends, and how the agent checks the caller is still there.
 *
 * Ported from the old Conversation tab (ending the call) and the limits on the old Phone
 * tab. The two silence timers interact, so each one warns when the other makes it useless.
 */

type LocalizedText = Readonly<Record<string, string>> | undefined;

/** The text for one language, or empty when none is written for it. */
function messageFor(text: LocalizedText, tag: string): string {
  return text?.[tag] ?? "";
}

/**
 * Sets the text for one language and leaves the others as they are. An emptied field drops
 * its entry, and a map with nothing left is absent rather than `{}`, so clearing a message
 * returns the agent to its built-in wording.
 */
function withMessage(text: LocalizedText, tag: string, next: string): LocalizedText {
  const others = Object.fromEntries(Object.entries(text ?? {}).filter(([key]) => key !== tag));
  const merged = next === "" ? others : { ...others, [tag]: next };
  return Object.keys(merged).length === 0 ? undefined : merged;
}

const CONTROLS = {
  "config.conversation.maxDurationSec": {
    render: ({ config, label, error, patch }) => (
      <SliderSetting
        guidance={guide(label, CONVERSATION_GUIDANCE.maxDurationSec)}
        error={error}
        value={config.conversation.maxDurationSec}
        onChange={(next) => patch("conversation", { maxDurationSec: next })}
        scale={{ min: 30, max: 3600, step: 30, unit: "s" }}
      />
    ),
    defaultText: (baseline) => formatSec(baseline.conversation.maxDurationSec),
  },

  "config.conversation.hangupAfterSilenceSec": {
    render: ({ config, label, error, patch }) => {
      const { checkIfUserOnline, userOnlineAfterSec, hangupAfterSilenceSec } = config.conversation;
      return (
        <SliderSetting
          guidance={guide(label, CONVERSATION_GUIDANCE.hangupAfterSilenceSec)}
          error={error}
          value={hangupAfterSilenceSec}
          onChange={(next) => patch("conversation", { hangupAfterSilenceSec: next })}
          scale={{ min: 5, max: 120, step: 1, unit: "s" }}
          warning={
            checkIfUserOnline && userOnlineAfterSec >= hangupAfterSilenceSec ? (
              <HelpText tone="error">
                The agent asks whether the caller is still there after{" "}
                {formatSec(userOnlineAfterSec)}, which is not before this, so the call ends before
                it asks.
              </HelpText>
            ) : null
          }
        />
      );
    },
    defaultText: (baseline) => formatSec(baseline.conversation.hangupAfterSilenceSec),
  },

  "config.conversation.checkIfUserOnline": {
    render: ({ config, label, patch }) => (
      <Switch
        {...guide(label, CONVERSATION_GUIDANCE.checkIfUserOnline)}
        labelFirst
        checked={config.conversation.checkIfUserOnline}
        onChange={(event) => patch("conversation", { checkIfUserOnline: event.target.checked })}
      />
    ),
    defaultText: (baseline) => (baseline.conversation.checkIfUserOnline ? "on" : "off"),
  },

  "config.conversation.userOnlineAfterSec": {
    render: ({ config, label, error, patch, inactive }) => {
      const { userOnlineAfterSec, hangupAfterSilenceSec } = config.conversation;
      return (
        <SliderSetting
          guidance={guide(
            label,
            CONVERSATION_GUIDANCE.userOnlineAfterSec,
            inactive ? "Has no effect until the check is on." : undefined,
          )}
          error={error}
          value={userOnlineAfterSec}
          onChange={(next) => patch("conversation", { userOnlineAfterSec: next })}
          scale={{ min: 3, max: 60, step: 1, unit: "s" }}
          warning={
            // The two silence timers interact, and getting them backwards is the kind of
            // mistake nothing else catches: if the hangup timer is the shorter of the two,
            // the agent hangs up before it ever checks.
            userOnlineAfterSec >= hangupAfterSilenceSec ? (
              <HelpText tone="error">
                This is not shorter than the {formatSec(hangupAfterSilenceSec)} silence hangup, so
                the call ends before the agent ever asks.
              </HelpText>
            ) : null
          }
        />
      );
    },
    defaultText: (baseline) => formatSec(baseline.conversation.userOnlineAfterSec),
    requires: (config) => config.conversation.checkIfUserOnline,
  },

  "config.conversation.userOnlineMessage": {
    render: ({ config, label, error, patch, inactive }) => {
      const tag = config.primaryLanguage;
      return (
        <Field
          {...guide(
            `${label}, ${languageLabel(tag)}`,
            CONVERSATION_GUIDANCE.userOnlineMessage,
            inactive ? "Not spoken until the check is on." : undefined,
          )}
          error={error}
        >
          {(control) => (
            <Input
              {...control}
              lang={tag}
              maxLength={1000}
              placeholder="Are you still there?"
              value={messageFor(config.conversation.userOnlineMessage, tag)}
              onChange={(event) =>
                patch("conversation", {
                  userOnlineMessage: withMessage(
                    config.conversation.userOnlineMessage,
                    tag,
                    event.target.value,
                  ),
                })
              }
            />
          )}
        </Field>
      );
    },
    defaultText: () => "its built-in wording",
    requires: (config) => config.conversation.checkIfUserOnline,
  },

  "config.conversation.allowModelHangup": {
    render: ({ config, label, patch }) => (
      <Switch
        {...guide(label, CONVERSATION_GUIDANCE.allowModelHangup)}
        labelFirst
        checked={config.conversation.allowModelHangup}
        onChange={(event) => patch("conversation", { allowModelHangup: event.target.checked })}
      />
    ),
    defaultText: (baseline) => (baseline.conversation.allowModelHangup ? "on" : "off"),
  },

  "config.conversation.farewellMessage": {
    render: ({ config, label, error, patch }) => {
      const tag = config.primaryLanguage;
      return (
        <Field
          {...guide(`${label}, ${languageLabel(tag)}`, CONVERSATION_GUIDANCE.farewellMessage)}
          error={error}
        >
          {(control) => (
            <Input
              {...control}
              lang={tag}
              maxLength={1000}
              placeholder="Thank you for calling. Goodbye."
              value={messageFor(config.conversation.farewellMessage, tag)}
              onChange={(event) =>
                patch("conversation", {
                  farewellMessage: withMessage(
                    config.conversation.farewellMessage,
                    tag,
                    event.target.value,
                  ),
                })
              }
            />
          )}
        </Field>
      );
    },
    defaultText: () => "its built-in wording",
  },
} satisfies Record<SectionPath<"call-limits">, Control>;

export function CallLimitsSection(props: AdvancedSectionProps) {
  return <ControlList {...props} section={sectionById("call-limits")} controls={CONTROLS} />;
}
