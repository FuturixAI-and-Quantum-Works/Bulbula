"use client";

import type { ConversationConfig } from "@voxai/core";
import { Field, Fieldset, HelpText, Input, Slider, Stack, Switch } from "@voxai/ui";
import { CONVERSATION_GUIDANCE, formatSec, guided } from "../../lib/agent-guidance";
import { languageLabel } from "../../lib/agent-languages";
import type { SectionProps } from "./draft";

/**
 * How the conversation is conducted: when the greeting starts, what counts as an
 * interruption, how the agent ends a call, and the small touches that make it sound
 * human.
 *
 * Grouped by moment rather than by data type, because a flat list of twenty-odd fields in
 * schema order would be technically complete and unusable. The greeting's words are on
 * Basics, and the limits that end a call, recording and voicemail are on Phone, next to
 * the carrier they depend on; both are the same settings in the same draft.
 *
 * The dependent settings are hidden until their parent is on. Backchanneling's two
 * timings mean nothing with backchanneling off, and showing them greyed out is four
 * more rows to read past.
 */

export type ConversationTabProps = SectionProps<ConversationConfig> & {
  /** The agent's language, whose entry the two spoken messages edit. */
  languageTag: string;
};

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

export function ConversationTab({ value, onChange, errorFor, languageTag }: ConversationTabProps) {
  const language = languageLabel(languageTag);
  return (
    <Stack gap="xl">
      <Fieldset variant="group" legend="Greeting timing">
        <Field
          {...guided(CONVERSATION_GUIDANCE.welcomeMessageDelayMs)}
          error={errorFor("welcomeMessageDelayMs")}
        >
          {(control) => (
            <Slider
              {...control}
              min={0}
              max={5000}
              step={100}
              value={value.welcomeMessageDelayMs}
              onChange={(next) => onChange({ welcomeMessageDelayMs: next })}
              unit="ms"
            />
          )}
        </Field>

        <Switch
          {...guided(CONVERSATION_GUIDANCE.discardPreWelcomeUtterance)}
          labelFirst
          checked={value.discardPreWelcomeUtterance}
          onChange={(event) => onChange({ discardPreWelcomeUtterance: event.target.checked })}
        />
      </Fieldset>

      <Fieldset variant="group" legend="Interruptions" hint="What counts as the caller cutting in.">
        <Field
          {...guided(CONVERSATION_GUIDANCE.interruptionWordCount)}
          error={errorFor("interruptionWordCount")}
        >
          {(control) => (
            <Stack gap="xs">
              <Slider
                {...control}
                min={1}
                max={10}
                step={1}
                value={value.interruptionWordCount}
                onChange={(next) => onChange({ interruptionWordCount: next })}
                unit="words"
              />
              {value.interruptionWordCount === 1 ? (
                <HelpText tone="error">
                  At one word a cough or an “mm-hm” cuts the agent off mid-sentence.
                </HelpText>
              ) : null}
              {value.interruptionWordCount > 3 ? (
                <HelpText tone="error">
                  Past three words the caller has to talk over the agent for a noticeable stretch
                  before it stops.
                </HelpText>
              ) : null}
            </Stack>
          )}
        </Field>

        <Field
          {...guided(CONVERSATION_GUIDANCE.interruptionBackoffMs)}
          error={errorFor("interruptionBackoffMs")}
        >
          {(control) => (
            <Slider
              {...control}
              min={0}
              max={2000}
              step={50}
              value={value.interruptionBackoffMs}
              onChange={(next) => onChange({ interruptionBackoffMs: next })}
              unit="ms"
            />
          )}
        </Field>

        <Field
          {...guided(CONVERSATION_GUIDANCE.incrementalDelayMs)}
          error={errorFor("incrementalDelayMs")}
        >
          {(control) => (
            <Slider
              {...control}
              min={0}
              max={3000}
              step={50}
              value={value.incrementalDelayMs}
              onChange={(next) => onChange({ incrementalDelayMs: next })}
              unit="ms"
            />
          )}
        </Field>
      </Fieldset>

      <Fieldset
        variant="group"
        legend="Ending the call"
        hint="When the agent hangs up, and what it says first. Call length and silence limits are under Phone."
      >
        <Switch
          {...guided(CONVERSATION_GUIDANCE.allowModelHangup)}
          labelFirst
          checked={value.allowModelHangup}
          onChange={(event) => onChange({ allowModelHangup: event.target.checked })}
        />

        <Switch
          {...guided(CONVERSATION_GUIDANCE.checkIfUserOnline)}
          labelFirst
          checked={value.checkIfUserOnline}
          onChange={(event) => onChange({ checkIfUserOnline: event.target.checked })}
        />

        {value.checkIfUserOnline ? (
          <>
            <Field
              {...guided(CONVERSATION_GUIDANCE.userOnlineAfterSec)}
              error={errorFor("userOnlineAfterSec")}
            >
              {(control) => (
                <Stack gap="xs">
                  <Slider
                    {...control}
                    min={3}
                    max={60}
                    step={1}
                    value={value.userOnlineAfterSec}
                    onChange={(next) => onChange({ userOnlineAfterSec: next })}
                    unit="s"
                  />
                  {/*
                    The two silence timers interact, and getting them backwards is the
                    kind of mistake nothing else catches: if the hangup timer is the
                    shorter of the two, the agent hangs up before it ever checks.
                  */}
                  {value.userOnlineAfterSec >= value.hangupAfterSilenceSec ? (
                    <HelpText tone="error">
                      This is not shorter than the {formatSec(value.hangupAfterSilenceSec)} silence
                      hangup under Phone, so the call ends before the agent ever asks.
                    </HelpText>
                  ) : null}
                </Stack>
              )}
            </Field>

            <Field
              label={`${CONVERSATION_GUIDANCE.userOnlineMessage.label}, ${language}`}
              hint={CONVERSATION_GUIDANCE.userOnlineMessage.hint}
              error={errorFor("userOnlineMessage")}
            >
              {(control) => (
                <Input
                  {...control}
                  lang={languageTag}
                  maxLength={1000}
                  placeholder="Are you still there?"
                  value={messageFor(value.userOnlineMessage, languageTag)}
                  onChange={(event) =>
                    onChange({
                      userOnlineMessage: withMessage(
                        value.userOnlineMessage,
                        languageTag,
                        event.target.value,
                      ),
                    })
                  }
                />
              )}
            </Field>
          </>
        ) : null}

        <Field
          label={`${CONVERSATION_GUIDANCE.farewellMessage.label}, ${language}`}
          hint={CONVERSATION_GUIDANCE.farewellMessage.hint}
          error={errorFor("farewellMessage")}
        >
          {(control) => (
            <Input
              {...control}
              lang={languageTag}
              maxLength={1000}
              placeholder="Thank you for calling. Goodbye."
              value={messageFor(value.farewellMessage, languageTag)}
              onChange={(event) =>
                onChange({
                  farewellMessage: withMessage(
                    value.farewellMessage,
                    languageTag,
                    event.target.value,
                  ),
                })
              }
            />
          )}
        </Field>
      </Fieldset>

      <Fieldset
        variant="group"
        legend="Sounding human"
        hint="Off by default. Turn these on deliberately, not all at once."
      >
        <Switch
          {...guided(CONVERSATION_GUIDANCE.backchanneling)}
          labelFirst
          checked={value.backchanneling}
          onChange={(event) => onChange({ backchanneling: event.target.checked })}
        />

        {value.backchanneling ? (
          <>
            <Field
              {...guided(CONVERSATION_GUIDANCE.backchannelingStartDelaySec)}
              error={errorFor("backchannelingStartDelaySec")}
            >
              {(control) => (
                <Slider
                  {...control}
                  min={1}
                  max={30}
                  step={1}
                  value={value.backchannelingStartDelaySec}
                  onChange={(next) => onChange({ backchannelingStartDelaySec: next })}
                  unit="s"
                />
              )}
            </Field>

            <Field
              {...guided(CONVERSATION_GUIDANCE.backchannelingGapSec)}
              error={errorFor("backchannelingGapSec")}
            >
              {(control) => (
                <Slider
                  {...control}
                  min={1}
                  max={60}
                  step={1}
                  value={value.backchannelingGapSec}
                  onChange={(next) => onChange({ backchannelingGapSec: next })}
                  unit="s"
                />
              )}
            </Field>
          </>
        ) : null}

        <Switch
          {...guided(CONVERSATION_GUIDANCE.useFillers)}
          labelFirst
          checked={value.useFillers}
          onChange={(event) => onChange({ useFillers: event.target.checked })}
        />

        <Field
          {...guided(CONVERSATION_GUIDANCE.noiseCancellationPercent)}
          error={errorFor("noiseCancellationPercent")}
        >
          {(control) => (
            <Stack gap="xs">
              <Switch
                label="Suppress noise on the caller's line"
                labelFirst
                checked={value.noiseCancellationPercent !== undefined}
                onChange={(event) =>
                  onChange({
                    noiseCancellationPercent: event.target.checked ? 50 : undefined,
                  })
                }
              />
              {value.noiseCancellationPercent === undefined ? null : (
                <Slider
                  {...control}
                  min={0}
                  max={100}
                  step={5}
                  value={value.noiseCancellationPercent}
                  onChange={(next) => onChange({ noiseCancellationPercent: next })}
                  unit="%"
                />
              )}
            </Stack>
          )}
        </Field>
      </Fieldset>
    </Stack>
  );
}
