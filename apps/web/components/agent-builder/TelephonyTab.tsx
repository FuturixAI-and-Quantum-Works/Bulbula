"use client";

import {
  audioProfileFor,
  findProvider,
  telephonyProviders,
  type CallGuardrails,
} from "@voxai/core";
import {
  Badge,
  Field,
  Fieldset,
  HelpText,
  Input,
  Row,
  Select,
  Stack,
  Switch,
  TagInput,
  Text,
} from "@voxai/ui";
import { TELEPHONY_GUIDANCE } from "../../lib/agent-guidance";
import type { PhoneNumberOption } from "../../lib/agent-queries";

/**
 * The carrier, the languages, the number, and the calling window.
 *
 * The calling window is the one section on this screen with a legal dimension rather
 * than only a quality one, so it says so. Everything else here degrades a call; this
 * gets a company fined.
 *
 * The audio profile is shown read-only beside the provider, because it is derived
 * rather than chosen: `audioProfileFor` is what the engine reads to pick its
 * transcode path, and getting it wrong produces audio that is technically flowing
 * and completely unintelligible. Surfacing it makes a mismatch diagnosable instead of
 * mysterious.
 */

export type TelephonyTabProps = {
  telephonyProvider: string;
  onTelephonyProviderChange: (next: string) => void;
  primaryLanguage: string;
  onPrimaryLanguageChange: (next: string) => void;
  additionalLanguages: readonly string[];
  onAdditionalLanguagesChange: (next: readonly string[]) => void;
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

export function TelephonyTab({
  telephonyProvider,
  onTelephonyProviderChange,
  primaryLanguage,
  onPrimaryLanguageChange,
  additionalLanguages,
  onAdditionalLanguagesChange,
  guardrails,
  onGuardrailsChange,
  numbers,
  inboundPhoneNumberId,
  onInboundNumberChange,
  agentId,
  errorFor,
}: TelephonyTabProps) {
  const provider = findProvider("telephony", telephonyProvider);
  const audio = audioProfileFor(telephonyProvider);

  const supportsDtmf = provider !== undefined && "dtmf" in provider && provider.dtmf;
  const supportsTransfer =
    provider !== undefined && "callTransfer" in provider && provider.callTransfer;

  return (
    <Stack gap="xxl">
      <Fieldset legend="Carrier" hint="Who carries the call, and what that fixes about the audio.">
        <Field
          label={TELEPHONY_GUIDANCE.provider.label}
          hint={TELEPHONY_GUIDANCE.provider.hint}
          required
          error={errorFor("telephonyProvider")}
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

        {/*
          Derived, not chosen. Shown because the engine branches on these values
          rather than on the provider's name, so an encoding surprise here is the
          first thing to check when a call connects and the transcript is nonsense.
        */}
        <Stack gap="sm">
          <Text size="xs" tone="muted">
            What this provider fixes
          </Text>
          <Row gap="sm" align="center">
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
        </Stack>
      </Fieldset>

      <Fieldset
        legend="Inbound number"
        hint="The number that reaches this agent when someone dials it. Saved immediately rather than with the rest of the form, because it is a binding between two records rather than part of the versioned config."
      >
        <Field
          label="Number"
          hint="A number can only ring one agent, so choosing one here releases it from whichever agent held it."
          error={errorFor("inboundPhoneNumberId")}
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
      </Fieldset>

      <Fieldset
        legend="Languages"
        hint="What the agent speaks. Separate from the transcriber's language, which may be unset so it can detect what it hears."
      >
        <Field
          label={TELEPHONY_GUIDANCE.primaryLanguage.label}
          hint={TELEPHONY_GUIDANCE.primaryLanguage.hint}
          required
          error={errorFor("primaryLanguage")}
        >
          {(control) => (
            <Input
              {...control}
              placeholder="en-US"
              value={primaryLanguage}
              onChange={(event) => onPrimaryLanguageChange(event.target.value.trim())}
            />
          )}
        </Field>

        <Field
          label={TELEPHONY_GUIDANCE.additionalLanguages.label}
          hint={TELEPHONY_GUIDANCE.additionalLanguages.hint}
          error={errorFor("additionalLanguages")}
        >
          {(control) => (
            <TagInput
              {...control}
              value={additionalLanguages}
              onChange={(next) => onAdditionalLanguagesChange(next)}
              placeholder="hi-IN"
              maxTags={10}
              itemNoun="language tag"
              normalize={(raw) => (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(raw) ? raw : null)}
            />
          )}
        </Field>
      </Fieldset>

      <Fieldset
        legend="Calling window"
        hint="When this agent may place outbound calls, in the recipient's own local time. Not a preference: calling outside a permitted window is illegal in most jurisdictions."
      >
        <Switch
          label={TELEPHONY_GUIDANCE.guardrailsEnabled.label}
          hint={TELEPHONY_GUIDANCE.guardrailsEnabled.hint}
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
                label={TELEPHONY_GUIDANCE.callStartHour.label}
                hint={TELEPHONY_GUIDANCE.callStartHour.hint}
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
                label={TELEPHONY_GUIDANCE.callEndHour.label}
                hint={TELEPHONY_GUIDANCE.callEndHour.hint}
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
            ) : null}

            <Field
              label={TELEPHONY_GUIDANCE.fallbackTimezone.label}
              hint={TELEPHONY_GUIDANCE.fallbackTimezone.hint}
              error={errorFor("guardrails.fallbackTimezone")}
            >
              {(control) => (
                <Input
                  {...control}
                  placeholder="UTC"
                  value={guardrails.fallbackTimezone}
                  onChange={(event) =>
                    onGuardrailsChange({
                      ...guardrails,
                      fallbackTimezone: event.target.value.trim(),
                    })
                  }
                />
              )}
            </Field>
          </>
        ) : (
          <HelpText tone="error">
            With no window, this agent may dial at any hour of the day or night.
          </HelpText>
        )}
      </Fieldset>
    </Stack>
  );
}
