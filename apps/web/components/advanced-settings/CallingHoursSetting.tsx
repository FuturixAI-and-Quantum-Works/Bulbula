"use client";

import type { CallGuardrails } from "@voxai/core";
import { Field, HelpText, HoursStrip, Row, Select, Stack, Switch } from "@voxai/ui";
import { guided, TELEPHONY_GUIDANCE } from "../../lib/agent-guidance";
import { timezoneOptions } from "../../lib/timezones";
import { guide } from "./guide";

/**
 * The calling window for outbound calls: a switch, the earliest and latest hour, the
 * fallback time zone, and a strip showing the window across the day.
 *
 * The one setting here with a legal dimension rather than only a quality one, so it says
 * what having no window means. Ported from the old Phone tab with its behaviour kept: a
 * window that is switched off keeps its hours, so switching it on again does not silently
 * reset what someone chose deliberately.
 */

export type CallingHoursSettingProps = {
  /** The registry's name for the setting, which the switch is labelled with. */
  label: string;
  /** Optional in the schema, so `undefined` means the window has never been configured. */
  guardrails: CallGuardrails | undefined;
  onChange: (next: CallGuardrails) => void;
  /** The error for the window as a whole. */
  error: string | undefined;
  /** For a field inside the window, by full dotted path from `config`. */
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

export function CallingHoursSetting({
  label,
  guardrails,
  onChange,
  error,
  errorFor,
}: CallingHoursSettingProps) {
  return (
    <Stack gap="md">
      <Switch
        {...guide(`Enforce ${label.toLowerCase()}`, TELEPHONY_GUIDANCE.guardrailsEnabled)}
        labelFirst
        checked={guardrails?.enabled ?? false}
        invalid={error !== undefined}
        onChange={(event) =>
          // Kept rather than dropped when switched off, so on-and-off again leaves the hours.
          onChange({ ...(guardrails ?? GUARDRAIL_DEFAULTS), enabled: event.target.checked })
        }
      />

      {error === undefined ? null : (
        <HelpText tone="error" role="alert">
          {error}
        </HelpText>
      )}

      {guardrails?.enabled === true ? (
        <>
          <Row gap="lg" align="start" stackOnMobile>
            <Field
              {...guided(TELEPHONY_GUIDANCE.callStartHour)}
              error={errorFor("config.guardrails.callStartHour")}
              className="flex-1"
            >
              {(control) => (
                <Select
                  {...control}
                  value={String(guardrails.callStartHour)}
                  onChange={(event) =>
                    onChange({ ...guardrails, callStartHour: Number(event.target.value) })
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
              error={errorFor("config.guardrails.callEndHour")}
              className="flex-1"
            >
              {(control) => (
                <Select
                  {...control}
                  value={String(guardrails.callEndHour)}
                  onChange={(event) =>
                    onChange({ ...guardrails, callEndHour: Number(event.target.value) })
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
            The schema accepts any two hours, including a start after an end, and cannot
            express the relationship between them. An inverted window means no call is ever
            inside it, which reads as the dialler being broken, so it is caught here.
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
            error={errorFor("config.guardrails.fallbackTimezone")}
          >
            {(control) => (
              <Select
                {...control}
                value={guardrails.fallbackTimezone}
                onChange={(event) =>
                  onChange({ ...guardrails, fallbackTimezone: event.target.value })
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
    </Stack>
  );
}
