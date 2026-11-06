"use client";

import Link from "next/link";
import { Calendar03Icon } from "@hugeicons/core-free-icons";
import { calendarProviders, defaultCalendarSchedule, type CalendarConfig } from "@voxai/core";
import { Icon, SettingRow, Switch, TextLink } from "@voxai/ui";
import { CalendarFields } from "../CalendarFields";
import type { AbilityProps } from "./ability-props";

/**
 * Booking appointments into a connected calendar. The calendar, the appointment type, the
 * time zone and, for Google, the opening hours open under the row while it is on.
 */

export type AbilityCalendarProps = AbilityProps & {
  /** Registry ids of the providers this workspace has a credential for. */
  connectedProviders: ReadonlySet<string>;
};

export function AbilityCalendar({
  config,
  updateConfig,
  errorFor,
  state,
  connectedProviders,
}: AbilityCalendarProps) {
  const connected = calendarProviders
    .filter((provider) => connectedProviders.has(provider.id))
    .map((provider) => ({ id: provider.id, name: provider.name }));
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const hasNone = connected.length === 0 && config.calendar === undefined;

  const setCalendar = (calendar: CalendarConfig | undefined) =>
    updateConfig((current) => ({ ...current, calendar }));

  function switchOn(): void {
    const first = connected[0];
    if (first === undefined) return;
    const next: CalendarConfig = { provider: first.id, eventTypeId: "", timeZone };
    // A calendar with no hours of its own starts open on a typical week.
    if (first.id === "google-calendar") next.schedule = defaultCalendarSchedule;
    setCalendar(next);
  }

  return (
    <SettingRow
      icon={<Icon icon={Calendar03Icon} size="sm" />}
      title="Book appointments"
      description={state.line}
      note={
        hasNone ? (
          <>
            Connect Google Calendar, Cal.com or Calendly first.{" "}
            <TextLink as={Link} href="/connections" tone="accent">
              Connect a calendar
            </TextLink>
          </>
        ) : undefined
      }
      control={
        <Switch
          label="Book appointments"
          labelHidden
          checked={state.isOn}
          disabled={hasNone}
          onChange={(event) => (event.target.checked ? switchOn() : setCalendar(undefined))}
        />
      }
    >
      {config.calendar === undefined ? null : (
        <CalendarFields
          value={config.calendar}
          onChange={setCalendar}
          connected={connected}
          defaultTimeZone={timeZone}
          errorFor={(field) => errorFor(`config.calendar.${field}`)}
        />
      )}
    </SettingRow>
  );
}
