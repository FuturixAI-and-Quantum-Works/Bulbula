"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { defaultCalendarSchedule, type CalendarConfig } from "@voxai/core";
import { Field, HelpText, Select, Stack, TextLink } from "@voxai/ui";
import {
  listCalendarEventTypes,
  type CalendarEventTypesResult,
} from "../../app/(dashboard)/agents/calendar-actions";
import { timezoneOptions } from "../../lib/timezones";
import { CalendarScheduleFields } from "./CalendarScheduleFields";

/**
 * Which calendar the agent books into, which appointment type, and in what time zone.
 *
 * Choosing one is what offers the model its check-availability and book-appointment tools.
 * The appointment types are read live from the calendar, so the list matches what Cal.com
 * or Calendly offers today; the chosen type's name is stored too, so the builder can show
 * it before the list arrives.
 *
 * Google Calendar has no appointment types: the choice there is which of the account's
 * calendars to book into, and the visit length and opening hours are set here instead.
 */

/** Whether a calendar needs its hours set here, having no booking pages of its own. */
function needsSchedule(provider: CalendarConfig["provider"]): boolean {
  return provider === "google-calendar";
}

export type CalendarOption = { readonly id: CalendarConfig["provider"]; readonly name: string };

export type CalendarFieldsProps = {
  value: CalendarConfig | undefined;
  onChange: (next: CalendarConfig | undefined) => void;
  /** The calendars this workspace has connected. */
  connected: readonly CalendarOption[];
  /** The zone a new calendar starts in, usually the workspace's own. */
  defaultTimeZone: string;
  /** A field's error, by its path under the calendar, such as `timeZone` or `schedule.days`. */
  errorFor: (field: string) => string | undefined;
  /**
   * Leaves out the opening hours a Google calendar needs, for a caller that sends the
   * person to the builder for them. A new Google calendar still starts on the default
   * week, so booking works before anyone has set hours.
   */
  scheduleHidden?: boolean;
};

export function CalendarFields({
  value,
  onChange,
  connected,
  defaultTimeZone,
  errorFor,
  scheduleHidden = false,
}: CalendarFieldsProps) {
  const [listing, setListing] = useState<CalendarEventTypesResult | null>(null);
  const provider = value?.provider;

  useEffect(() => {
    if (provider === undefined) return;
    let isCurrent = true;
    setListing(null);
    void listCalendarEventTypes(provider).then((result) => {
      if (isCurrent) setListing(result);
    });
    return () => {
      isCurrent = false;
    };
  }, [provider]);

  if (connected.length === 0 && value === undefined) {
    return (
      <HelpText>
        Connect Google Calendar, Cal.com or Calendly to let the agent book appointments.{" "}
        <TextLink as={Link} href="/connections">
          Connect a calendar
        </TextLink>
      </HelpText>
    );
  }

  const eventTypes = listing?.status === "listed" ? listing.eventTypes : [];
  const isStoredTypeListed = eventTypes.some((type) => type.id === value?.eventTypeId);
  const isGoogle = value !== undefined && needsSchedule(value.provider);

  return (
    <Stack gap="md">
      <Field label="Calendar" hint="Where the agent books. Choose None to turn booking off.">
        {(control) => (
          <Select
            {...control}
            value={value?.provider ?? ""}
            onChange={(event) => {
              const chosen = connected.find((option) => option.id === event.target.value);
              if (chosen === undefined) {
                onChange(undefined);
                return;
              }
              const next: CalendarConfig = {
                provider: chosen.id,
                eventTypeId: "",
                timeZone: value?.timeZone ?? defaultTimeZone,
              };
              // A calendar with no hours of its own starts open on a typical week.
              if (needsSchedule(chosen.id))
                next.schedule = value?.schedule ?? defaultCalendarSchedule;
              onChange(next);
            }}
          >
            <option value="">None</option>
            {connected.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </Select>
        )}
      </Field>

      {value === undefined ? null : (
        <>
          <Field
            label={isGoogle ? "Book into" : "Appointment type"}
            hint={
              isGoogle
                ? "The Google calendar visits are added to. Its existing events count as busy."
                : "What the agent books, such as a 30-minute demo."
            }
            required
            error={errorFor("eventTypeId")}
          >
            {(control) => (
              <Select
                {...control}
                value={value.eventTypeId}
                placeholder={listing === null ? "Loading…" : "Choose one"}
                onChange={(event) => {
                  const chosen = eventTypes.find((type) => type.id === event.target.value);
                  if (chosen !== undefined) {
                    onChange({ ...value, eventTypeId: chosen.id, eventTypeName: chosen.name });
                  }
                }}
              >
                {/* The stored choice stays visible while the list loads, or if it was removed. */}
                {value.eventTypeId !== "" && !isStoredTypeListed ? (
                  <option value={value.eventTypeId}>
                    {value.eventTypeName ?? value.eventTypeId}
                  </option>
                ) : null}
                {eventTypes.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.durationMinutes === undefined
                      ? type.name
                      : `${type.name} (${type.durationMinutes} min)`}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {listing?.status === "error" ? <HelpText tone="error">{listing.message}</HelpText> : null}
          {listing?.status === "listed" && eventTypes.length === 0 ? (
            <HelpText tone="error">
              {isGoogle
                ? "This Google account has no calendar it can add events to."
                : "This calendar has no active appointment types to book."}
            </HelpText>
          ) : null}

          <Field
            label="Time zone"
            hint="Free times are read out, and bookings made, in this zone."
            required
            error={errorFor("timeZone")}
          >
            {(control) => (
              <Select
                {...control}
                value={value.timeZone}
                onChange={(event) => onChange({ ...value, timeZone: event.target.value })}
              >
                {timezoneOptions(value.timeZone).map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          {isGoogle && !scheduleHidden ? (
            <CalendarScheduleFields
              value={value.schedule ?? defaultCalendarSchedule}
              onChange={(schedule) => onChange({ ...value, schedule })}
              timeZone={value.timeZone}
              errorFor={errorFor}
            />
          ) : null}
        </>
      )}
    </Stack>
  );
}
