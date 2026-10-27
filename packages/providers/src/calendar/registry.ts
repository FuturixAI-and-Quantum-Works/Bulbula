import type { RunnableCalendarProviderId } from "@voxai/core";
import { ownEntry } from "../lookup";
import { calComAdapter } from "./cal-com";
import { calendlyAdapter } from "./calendly";
import { googleCalendarAdapter } from "./google-calendar";
import type { CalendarAdapter } from "./types";

/**
 * The booking calendars, by id.
 *
 * Keyed by exactly the catalogue's runnable calendar ids, so a runnable provider with no
 * adapter, or an adapter for one marked not runnable, fails the typecheck.
 */
export const calendarAdapters = {
  "cal-com": calComAdapter,
  calendly: calendlyAdapter,
  "google-calendar": googleCalendarAdapter,
} satisfies Readonly<Record<RunnableCalendarProviderId, CalendarAdapter>>;

export function calendarFor(providerId: string): CalendarAdapter | undefined {
  return ownEntry(calendarAdapters, providerId);
}
