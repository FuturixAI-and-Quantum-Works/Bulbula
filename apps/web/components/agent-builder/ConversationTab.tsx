"use client";

import type { ConversationConfig } from "@voxai/core";
import { Field, Fieldset, HelpText, Slider, Stack, Switch, Textarea } from "@voxai/ui";
import { CONVERSATION_GUIDANCE, formatMs, formatSec } from "../../lib/agent-guidance";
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
        hint="The first thing the caller hears, and how the agent handles them talking over it."
      >
        <Field
          label={CONVERSATION_GUIDANCE.welcomeMessage.label}
          hint={CONVERSATION_GUIDANCE.welcomeMessage.hint}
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
          label={CONVERSATION_GUIDANCE.welcomeMessageDelayMs.label}
          hint={CONVERSATION_GUIDANCE.welcomeMessageDelayMs.hint}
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
              formatValue={formatMs}
            />
          )}
        </Field>

        <Switch
          label={CONVERSATION_GUIDANCE.discardPreWelcomeUtterance.label}
          hint={CONVERSATION_GUIDANCE.discardPreWelcomeUtterance.hint}
          labelFirst
          checked={value.discardPreWelcomeUtterance}
          onChange={(event) => onChange({ discardPreWelcomeUtterance: event.target.checked })}
        />
      </Fieldset>

      <Fieldset
        legend="Interruptions"
        hint="What counts as the caller cutting in, and what the agent does about it. Tuned alongside endpointing on the Transcriber tab — these two decide whether the agent feels like a conversation partner or a recording."
      >
        <Field
          label={CONVERSATION_GUIDANCE.interruptionWordCount.label}
          hint={CONVERSATION_GUIDANCE.interruptionWordCount.hint}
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
                formatValue={(next) => (next === 1 ? "1 word" : `${next} words`)}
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
          label={CONVERSATION_GUIDANCE.interruptionBackoffMs.label}
          hint={CONVERSATION_GUIDANCE.interruptionBackoffMs.hint}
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
              formatValue={formatMs}
            />
          )}
        </Field>

        <Field
          label={CONVERSATION_GUIDANCE.incrementalDelayMs.label}
          hint={CONVERSATION_GUIDANCE.incrementalDelayMs.hint}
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
              formatValue={formatMs}
            />
          )}
        </Field>
      </Fieldset>

      <Fieldset
        legend="Ending the call"
        hint="Every one of these is also a cost control: an agent that will not hang up is billed for the whole time it does not."
      >
        <Field
          label={CONVERSATION_GUIDANCE.maxDurationSec.label}
          hint={CONVERSATION_GUIDANCE.maxDurationSec.hint}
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
              formatValue={formatSec}
            />
          )}
        </Field>

        <Field
          label={CONVERSATION_GUIDANCE.hangupAfterSilenceSec.label}
          hint={CONVERSATION_GUIDANCE.hangupAfterSilenceSec.hint}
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
              formatValue={formatSec}
            />
          )}
        </Field>

        <Switch
          label={CONVERSATION_GUIDANCE.allowModelHangup.label}
          hint={CONVERSATION_GUIDANCE.allowModelHangup.hint}
          labelFirst
          checked={value.allowModelHangup}
          onChange={(event) => onChange({ allowModelHangup: event.target.checked })}
        />

        <Switch
          label={CONVERSATION_GUIDANCE.checkIfUserOnline.label}
          hint={CONVERSATION_GUIDANCE.checkIfUserOnline.hint}
          labelFirst
          checked={value.checkIfUserOnline}
          onChange={(event) => onChange({ checkIfUserOnline: event.target.checked })}
        />

        {value.checkIfUserOnline ? (
          <Field
            label={CONVERSATION_GUIDANCE.userOnlineAfterSec.label}
            hint={CONVERSATION_GUIDANCE.userOnlineAfterSec.hint}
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
                  formatValue={formatSec}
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
        hint="Off by default, each for a stated reason. Worth turning on deliberately rather than all at once."
      >
        <Switch
          label={CONVERSATION_GUIDANCE.backchanneling.label}
          hint={CONVERSATION_GUIDANCE.backchanneling.hint}
          labelFirst
          checked={value.backchanneling}
          onChange={(event) => onChange({ backchanneling: event.target.checked })}
        />

        {value.backchanneling ? (
          <>
            <Field
              label={CONVERSATION_GUIDANCE.backchannelingStartDelaySec.label}
              hint={CONVERSATION_GUIDANCE.backchannelingStartDelaySec.hint}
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
                  formatValue={formatSec}
                />
              )}
            </Field>

            <Field
              label={CONVERSATION_GUIDANCE.backchannelingGapSec.label}
              hint={CONVERSATION_GUIDANCE.backchannelingGapSec.hint}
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
                  formatValue={formatSec}
                />
              )}
            </Field>
          </>
        ) : null}

        <Switch
          label={CONVERSATION_GUIDANCE.useFillers.label}
          hint={CONVERSATION_GUIDANCE.useFillers.hint}
          labelFirst
          checked={value.useFillers}
          onChange={(event) => onChange({ useFillers: event.target.checked })}
        />

        <Field
          label={CONVERSATION_GUIDANCE.noiseCancellationPercent.label}
          hint={CONVERSATION_GUIDANCE.noiseCancellationPercent.hint}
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
                  formatValue={(next) => `${next}%`}
                />
              )}
            </Stack>
          )}
        </Field>
      </Fieldset>

      <Fieldset
        legend="Voicemail and keypad"
        hint="Mostly for outbound campaigns, where reaching an answering machine is the common case rather than the exception."
      >
        <Switch
          label={CONVERSATION_GUIDANCE.voicemailDetection.label}
          hint={CONVERSATION_GUIDANCE.voicemailDetection.hint}
          labelFirst
          checked={value.voicemailDetection}
          onChange={(event) => onChange({ voicemailDetection: event.target.checked })}
        />

        {value.voicemailDetection ? (
          <>
            <Field
              label={CONVERSATION_GUIDANCE.voicemailDetectionWindowSec.label}
              hint={CONVERSATION_GUIDANCE.voicemailDetectionWindowSec.hint}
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
                  formatValue={formatSec}
                />
              )}
            </Field>

            <Field
              label={CONVERSATION_GUIDANCE.voicemailCheckIntervalSec.label}
              hint={CONVERSATION_GUIDANCE.voicemailCheckIntervalSec.hint}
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
                  formatValue={formatSec}
                />
              )}
            </Field>

            <Field
              label={CONVERSATION_GUIDANCE.voicemailMinWords.label}
              hint={CONVERSATION_GUIDANCE.voicemailMinWords.hint}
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
                  formatValue={(next) => `${next} words`}
                />
              )}
            </Field>
          </>
        ) : null}

        <Switch
          label={CONVERSATION_GUIDANCE.dtmfEnabled.label}
          hint={CONVERSATION_GUIDANCE.dtmfEnabled.hint}
          labelFirst
          checked={value.dtmfEnabled}
          onChange={(event) => onChange({ dtmfEnabled: event.target.checked })}
        />

        <Switch
          label={CONVERSATION_GUIDANCE.autoReschedule.label}
          hint={CONVERSATION_GUIDANCE.autoReschedule.hint}
          labelFirst
          checked={value.autoReschedule}
          onChange={(event) => onChange({ autoReschedule: event.target.checked })}
        />
      </Fieldset>
    </Stack>
  );
}
