"use client";

import type { ConversationConfig } from "@voxai/core";
import { Field, Fieldset, HelpText, Slider, Stack, Switch, Textarea } from "@voxai/ui";
import { CONVERSATION_GUIDANCE, formatSec, guided } from "../../lib/agent-guidance";
import type { SectionProps } from "./draft";

/**
 * How the conversation is conducted: the greeting, interruptions, silence, and the
 * limits that end a call.
 *
 * The largest section of the config, so it is grouped by moment rather than by data
 * type — the greeting, then turn-taking, then how the call ends, then the optional
 * behaviours. A flat list of twenty-odd fields in schema order would be technically
 * complete and unusable.
 *
 * The dependent settings are hidden until their parent is on. Backchanneling's two
 * timings mean nothing with backchanneling off, and showing them greyed out is four
 * more rows to read past on a tab that already has plenty.
 */

export type ConversationTabProps = SectionProps<ConversationConfig>;

export function ConversationTab({ value, onChange, errorFor }: ConversationTabProps) {
  return (
    <Stack gap="xxl">
      <Fieldset
        legend="Greeting"
        hint="The first thing the caller hears, and how the agent handles talk over it."
      >
        <Field
          {...guided(CONVERSATION_GUIDANCE.welcomeMessage)}
          error={errorFor("welcomeMessage")}
        >
          {(control) => (
            <Textarea
              {...control}
              rows={3}
              maxLength={1000}
              placeholder="Hello, this is Ada at Northwind Deliveries. How can I help?"
              value={value.welcomeMessage}
              onChange={(event) => onChange({ welcomeMessage: event.target.value })}
            />
          )}
        </Field>

        {/*
          An empty greeting is legal and means the agent waits for the caller to
          speak first. That is right for some inbound agents and wrong for every
          outbound one, so it is stated rather than left to be discovered on a call.
        */}
        {value.welcomeMessage.trim() === "" ? (
          <HelpText>
            With no greeting the agent stays silent until the caller speaks. On an outbound call
            that means dead air the moment they pick up.
          </HelpText>
        ) : null}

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

      <Fieldset
        legend="Interruptions"
        hint="What counts as the caller cutting in. Tune with endpointing on the Transcriber tab."
      >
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
        legend="Ending the call"
        hint="When the agent hangs up, and the limits that end a call."
      >
        <Field
          {...guided(CONVERSATION_GUIDANCE.maxDurationSec)}
          error={errorFor("maxDurationSec")}
        >
          {(control) => (
            <Slider
              {...control}
              min={30}
              max={3600}
              step={30}
              value={value.maxDurationSec}
              onChange={(next) => onChange({ maxDurationSec: next })}
              unit="s"
            />
          )}
        </Field>

        <Field
          {...guided(CONVERSATION_GUIDANCE.hangupAfterSilenceSec)}
          error={errorFor("hangupAfterSilenceSec")}
        >
          {(control) => (
            <Slider
              {...control}
              min={5}
              max={120}
              step={1}
              value={value.hangupAfterSilenceSec}
              onChange={(next) => onChange({ hangupAfterSilenceSec: next })}
              unit="s"
            />
          )}
        </Field>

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
                    hangup above, so the call ends before the agent ever asks.
                  </HelpText>
                ) : null}
              </Stack>
            )}
          </Field>
        ) : null}
      </Fieldset>

      <Fieldset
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

      <Fieldset
        legend="Voicemail and keypad"
        hint="Mostly for outbound campaigns, where answering machines are common."
      >
        <Switch
          {...guided(CONVERSATION_GUIDANCE.voicemailDetection)}
          labelFirst
          checked={value.voicemailDetection}
          onChange={(event) => onChange({ voicemailDetection: event.target.checked })}
        />

        {value.voicemailDetection ? (
          <>
            <Field
              {...guided(CONVERSATION_GUIDANCE.voicemailDetectionWindowSec)}
              error={errorFor("voicemailDetectionWindowSec")}
            >
              {(control) => (
                <Slider
                  {...control}
                  min={5}
                  max={60}
                  step={1}
                  value={value.voicemailDetectionWindowSec}
                  onChange={(next) => onChange({ voicemailDetectionWindowSec: next })}
                  unit="s"
                />
              )}
            </Field>

            <Field
              {...guided(CONVERSATION_GUIDANCE.voicemailCheckIntervalSec)}
              error={errorFor("voicemailCheckIntervalSec")}
            >
              {(control) => (
                <Slider
                  {...control}
                  min={1}
                  max={30}
                  step={1}
                  value={value.voicemailCheckIntervalSec}
                  onChange={(next) => onChange({ voicemailCheckIntervalSec: next })}
                  unit="s"
                />
              )}
            </Field>

            <Field
              {...guided(CONVERSATION_GUIDANCE.voicemailMinWords)}
              error={errorFor("voicemailMinWords")}
            >
              {(control) => (
                <Slider
                  {...control}
                  min={3}
                  max={50}
                  step={1}
                  value={value.voicemailMinWords}
                  onChange={(next) => onChange({ voicemailMinWords: next })}
                  unit="words"
                />
              )}
            </Field>
          </>
        ) : null}

        <Switch
          {...guided(CONVERSATION_GUIDANCE.dtmfEnabled)}
          labelFirst
          checked={value.dtmfEnabled}
          onChange={(event) => onChange({ dtmfEnabled: event.target.checked })}
        />

        <Switch
          {...guided(CONVERSATION_GUIDANCE.autoReschedule)}
          labelFirst
          checked={value.autoReschedule}
          onChange={(event) => onChange({ autoReschedule: event.target.checked })}
        />
      </Fieldset>
    </Stack>
  );
}
