"use client";

import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import {
  audioProfileFor,
  findProvider,
  telephonyProviders,
  type CallGuardrails,
  type ConversationConfig,
} from "@voxai/core";
import {
  Badge,
  Card,
  Field,
  Fieldset,
  HelpText,
  HoursStrip,
  Icon,
  Row,
  Select,
  Slider,
  Stack,
  Switch,
  Text,
} from "@voxai/ui";
import { CONVERSATION_GUIDANCE, formatSec, guided, TELEPHONY_GUIDANCE } from "../../lib/agent-guidance";
import type { PhoneNumberOption } from "../../lib/agent-queries";
import { timezoneOptions } from "../../lib/timezones";
import { AdvancedHint } from "./AdvancedHint";
import { ProviderConnectionNote } from "./ProviderConnectionNote";
import { TransferFields, type TransferFieldsProps } from "./TransferFields";

/**
 * The carrier and the number, who the agent hands over to, the limits on a call, and the
 * calling window for outbound.
 *
 * The calling window is the one group on this screen with a legal dimension rather than
 * only a quality one, so it says so. Everything else here degrades a call; this gets a
 * company fined.
 *
 * The audio profile is shown read-only beside the carrier, because it is derived rather
 * than chosen: `audioProfileFor` is what the engine reads to pick its transcode path, and
 * getting it wrong produces audio that is technically flowing and completely
 * unintelligible. Surfacing it makes a mismatch diagnosable instead of mysterious.
 *
 * Recording and the calling window are shown to everyone. The limits, keypad, voicemail
 * and retry settings are tuned for phone calls and sit behind advanced settings, as they
 * did when they lived on the conversation tab.
 */

export type PhoneTabProps = {
  telephonyProvider: string;
  onTelephonyProviderChange: (next: string) => void;
  /** Recording, limits, keypad, voicemail and retry, which live in the conversation config. */
  conversation: ConversationConfig;
  onConversationChange: (patch: Partial<ConversationConfig>) => void;
  /** The transfer settings and what the agent's carrier can do. See `TransferFields`. */
  transfer: TransferFieldsProps;
  /**
   * Optional in the schema, so `undefined` means the section has never been
   * configured. The switch that enables it fills in the defaults.
   */
  guardrails: CallGuardrails | undefined;
  onGuardrailsChange: (next: CallGuardrails | undefined) => void;
  numbers: readonly PhoneNumberOption[];
  inboundPhoneNumberId: string | null;
  onInboundNumberChange: (next: string | null) => void;
  /** The agent being edited, so a number bound to it does not read as taken. */
  agentId: string;
  isAdvanced: boolean;
  onShowAdvanced: () => void;
  /** Errors by dotted path from `config`, such as `guardrails.callStartHour`. */
  errorFor: (path: string) => string | undefined;
};

/** The defaults from `callGuardrailsSchema`, for the enable switch. */
const GUARDRAIL_DEFAULTS = {
  callStartHour: 9,
  callEndHour: 21,
  fallbackTimezone: "UTC",
  enabled: true,
} as const satisfies CallGuardrails;

/** The 24 hours, labelled so 9 reads as 09:00 rather than as a bare number. */
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

export function PhoneTab({
  telephonyProvider,
  onTelephonyProviderChange,
  conversation,
  onConversationChange,
  transfer,
  guardrails,
  onGuardrailsChange,
  numbers,
  inboundPhoneNumberId,
  onInboundNumberChange,
  agentId,
  isAdvanced,
  onShowAdvanced,
  errorFor,
}: PhoneTabProps) {
  const provider = findProvider("telephony", telephonyProvider);
  const audio = audioProfileFor(telephonyProvider);

  const supportsDtmf = provider !== undefined && "dtmf" in provider && provider.dtmf;
  const supportsTransfer =
    provider !== undefined && "callTransfer" in provider && provider.callTransfer;

  const conversationError = (field: string): string | undefined =>
    errorFor(`conversation.${field}`);

  return (
    <Stack gap="xl">
      <Card variant="sunken" padding="md">
        <Stack gap="md">
          <Row gap="lg" align="start" stackOnMobile>
            <Field
              {...guided(TELEPHONY_GUIDANCE.provider)}
              required
              error={errorFor("telephonyProvider")}
              className="flex-1"
            >
              {(control) => (
                <Select
                  {...control}
                  value={telephonyProvider}
                  onChange={(event) => onTelephonyProviderChange(event.target.value)}
                >
                  {/*
                    Runnable carriers, plus the stored one when it is not, for the same
                    reason as `ProviderModelFields`.
                  */}
                  {telephonyProviders
                    .filter((entry) => entry.runnable || entry.id === telephonyProvider)
                    .map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.runnable ? entry.name : `${entry.name} (coming soon)`}
                      </option>
                    ))}
                </Select>
              )}
            </Field>

            <Field
              label="Number it answers"
              error={errorFor("inboundPhoneNumberId")}
              className="flex-1"
            >
              {(control) => (
                <Select
                  {...control}
                  value={inboundPhoneNumberId ?? ""}
                  placeholder={numbers.length === 0 ? "No numbers in this workspace" : "Not bound"}
                  disabled={numbers.length === 0}
                  onChange={(event) => {
                    const next = event.target.value;
                    onInboundNumberChange(next === "" ? null : next);
                  }}
                >
                  {numbers.map((number) => {
                    // A number held by another agent is still offered, labelled: moving
                    // one is a normal thing to do, and hiding it would look like the
                    // number had vanished.
                    const isHeldByOther =
                      number.inboundAgentId !== null && number.inboundAgentId !== agentId;
                    return (
                      <option key={number.id} value={number.id}>
                        {number.e164}
                        {number.label === null ? "" : ` — ${number.label}`}
                        {isHeldByOther ? " (in use by another agent)" : ""}
                      </option>
                    );
                  })}
                </Select>
              )}
            </Field>
          </Row>

          <ProviderConnectionNote kind="telephony" provider={telephonyProvider} />

          {/*
            Derived, not chosen. Shown because the engine branches on these values
            rather than on the provider's name, so an encoding surprise here is the
            first thing to check when a call connects and the transcript is nonsense.
          */}
          <Row gap="sm" align="center">
            <Text as="span" size="xs" tone="muted">
              This carrier fixes
            </Text>
            <Badge tone="neutral">{audio.encoding}</Badge>
            <Badge tone="neutral">{audio.sampleRate / 1000} kHz</Badge>
            {supportsDtmf ? (
              <Badge tone="success">Keypad input</Badge>
            ) : (
              <Badge tone="neutral">No keypad</Badge>
            )}
            {supportsTransfer ? (
              <Badge tone="success">Call transfer</Badge>
            ) : (
              <Badge tone="neutral">No transfer</Badge>
            )}
          </Row>
          {telephonyProvider === "web" ? (
            <HelpText>
              A browser call has no telephony leg, so it runs at 16 kHz and skips the downsample the
              phone network forces on everything else. It cannot be reached by dialling a number.
            </HelpText>
          ) : null}

          <Row gap="sm" align="center">
            <Badge tone="success" startIcon={<Icon icon={CheckmarkCircle02Icon} size="xs" />}>
              The number saves right away
            </Badge>
            <HelpText>
              It is linked as soon as you choose it, not held back by Save changes. A number can
              only ring one agent, and choosing one here releases it from whichever agent held it.
            </HelpText>
          </Row>
        </Stack>
      </Card>

      <Fieldset variant="group" legend="Hand over to a person">
        <TransferFields {...transfer} />
      </Fieldset>

      <Fieldset variant="group" legend="Recording and limits">
        <Switch
          {...guided(CONVERSATION_GUIDANCE.recordCalls)}
          labelFirst
          checked={conversation.recordCalls}
          onChange={(event) => onConversationChange({ recordCalls: event.target.checked })}
        />

        {isAdvanced ? (
          <>
            <Switch
              {...guided(CONVERSATION_GUIDANCE.dtmfEnabled)}
              labelFirst
              checked={conversation.dtmfEnabled}
              onChange={(event) => onConversationChange({ dtmfEnabled: event.target.checked })}
            />

            <Field
              {...guided(CONVERSATION_GUIDANCE.hangupAfterSilenceSec)}
              error={conversationError("hangupAfterSilenceSec")}
            >
              {(control) => (
                <Stack gap="xs">
                  <Slider
                    {...control}
                    min={5}
                    max={120}
                    step={1}
                    value={conversation.hangupAfterSilenceSec}
                    onChange={(next) => onConversationChange({ hangupAfterSilenceSec: next })}
                    unit="s"
                  />
                  {conversation.checkIfUserOnline &&
                  conversation.userOnlineAfterSec >= conversation.hangupAfterSilenceSec ? (
                    <HelpText tone="error">
                      The agent asks whether the caller is still there after{" "}
                      {formatSec(conversation.userOnlineAfterSec)}, which is not before this, so the
                      call ends before it asks.
                    </HelpText>
                  ) : null}
                </Stack>
              )}
            </Field>

            <Field
              {...guided(CONVERSATION_GUIDANCE.maxDurationSec)}
              error={conversationError("maxDurationSec")}
            >
              {(control) => (
                <Slider
                  {...control}
                  min={30}
                  max={3600}
                  step={30}
                  value={conversation.maxDurationSec}
                  onChange={(next) => onConversationChange({ maxDurationSec: next })}
                  unit="s"
                />
              )}
            </Field>
          </>
        ) : (
          <AdvancedHint onShow={onShowAdvanced}>
            Call length, silence limits and keypad input are tuned for phone calls.
          </AdvancedHint>
        )}
      </Fieldset>

      <Fieldset
        variant="group"
        legend="Outbound calls"
        hint="Used when this agent places calls from a campaign, such as appointment reminders."
      >
        <Switch
          {...guided(TELEPHONY_GUIDANCE.guardrailsEnabled)}
          labelFirst
          checked={guardrails?.enabled ?? false}
          onChange={(event) =>
            onGuardrailsChange(
              event.target.checked
                ? { ...(guardrails ?? GUARDRAIL_DEFAULTS), enabled: true }
                : // Kept rather than dropped, so turning the window off and on again
                  // does not silently reset the hours someone chose deliberately.
                  { ...(guardrails ?? GUARDRAIL_DEFAULTS), enabled: false },
            )
          }
        />

        {guardrails?.enabled === true ? (
          <>
            <Row gap="lg" align="start" stackOnMobile>
              <Field
                {...guided(TELEPHONY_GUIDANCE.callStartHour)}
                error={errorFor("guardrails.callStartHour")}
                className="flex-1"
              >
                {(control) => (
                  <Select
                    {...control}
                    value={String(guardrails.callStartHour)}
                    onChange={(event) =>
                      onGuardrailsChange({
                        ...guardrails,
                        callStartHour: Number(event.target.value),
                      })
                    }
                  >
                    {HOURS.map((hour) => (
                      <option key={hour} value={hour}>
                        {hourLabel(hour)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>

              <Field
                {...guided(TELEPHONY_GUIDANCE.callEndHour)}
                error={errorFor("guardrails.callEndHour")}
                className="flex-1"
              >
                {(control) => (
                  <Select
                    {...control}
                    value={String(guardrails.callEndHour)}
                    onChange={(event) =>
                      onGuardrailsChange({
                        ...guardrails,
                        callEndHour: Number(event.target.value),
                      })
                    }
                  >
                    {HOURS.map((hour) => (
                      <option key={hour} value={hour}>
                        {hourLabel(hour)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </Row>

            {/*
              The schema accepts any two hours, including a start after an end, and
              cannot express the relationship between them. An inverted window means
              no call is ever inside it, which reads as the dialler being broken, so
              it is caught here.
            */}
            {guardrails.callStartHour >= guardrails.callEndHour ? (
              <HelpText tone="error" role="alert">
                The window starts at or after it ends, so no time of day is inside it and every
                outbound call will be held back.
              </HelpText>
            ) : (
              <HoursStrip
                from={guardrails.callStartHour}
                to={guardrails.callEndHour}
                label={`Calling window, ${hourLabel(guardrails.callStartHour)} to ${hourLabel(guardrails.callEndHour)}`}
              />
            )}

            <Field
              {...guided(TELEPHONY_GUIDANCE.fallbackTimezone)}
              error={errorFor("guardrails.fallbackTimezone")}
            >
              {(control) => (
                <Select
                  {...control}
                  value={guardrails.fallbackTimezone}
                  onChange={(event) =>
                    onGuardrailsChange({ ...guardrails, fallbackTimezone: event.target.value })
                  }
                >
                  {timezoneOptions(guardrails.fallbackTimezone).map((zone) => (
                    <option key={zone} value={zone}>
                      {zone}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </>
        ) : (
          <HelpText tone="error">
            With no window, this agent may dial at any hour of the day or night.
          </HelpText>
        )}

        {isAdvanced ? (
          <>
            <Switch
              {...guided(CONVERSATION_GUIDANCE.autoReschedule)}
              labelFirst
              checked={conversation.autoReschedule}
              onChange={(event) => onConversationChange({ autoReschedule: event.target.checked })}
            />

            <Switch
              {...guided(CONVERSATION_GUIDANCE.voicemailDetection)}
              labelFirst
              checked={conversation.voicemailDetection}
              onChange={(event) => onConversationChange({ voicemailDetection: event.target.checked })}
            />

            {conversation.voicemailDetection ? (
              <>
                <Field
                  {...guided(CONVERSATION_GUIDANCE.voicemailDetectionWindowSec)}
                  error={conversationError("voicemailDetectionWindowSec")}
                >
                  {(control) => (
                    <Slider
                      {...control}
                      min={5}
                      max={60}
                      step={1}
                      value={conversation.voicemailDetectionWindowSec}
                      onChange={(next) => onConversationChange({ voicemailDetectionWindowSec: next })}
                      unit="s"
                    />
                  )}
                </Field>

                <Field
                  {...guided(CONVERSATION_GUIDANCE.voicemailCheckIntervalSec)}
                  error={conversationError("voicemailCheckIntervalSec")}
                >
                  {(control) => (
                    <Slider
                      {...control}
                      min={1}
                      max={30}
                      step={1}
                      value={conversation.voicemailCheckIntervalSec}
                      onChange={(next) => onConversationChange({ voicemailCheckIntervalSec: next })}
                      unit="s"
                    />
                  )}
                </Field>

                <Field
                  {...guided(CONVERSATION_GUIDANCE.voicemailMinWords)}
                  error={conversationError("voicemailMinWords")}
                >
                  {(control) => (
                    <Slider
                      {...control}
                      min={3}
                      max={50}
                      step={1}
                      value={conversation.voicemailMinWords}
                      onChange={(next) => onConversationChange({ voicemailMinWords: next })}
                      unit="words"
                    />
                  )}
                </Field>
              </>
            ) : null}
          </>
        ) : null}
      </Fieldset>
    </Stack>
  );
}
