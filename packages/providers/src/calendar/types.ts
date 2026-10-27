import type { CalendarSchedule, Result } from "@voxai/core";
import type { Credentials } from "../types";

/**
 * A booking calendar an agent checks free times in and books into mid-call.
 *
 * Each adapter translates one provider's API into these three operations and nothing
 * more: what can be booked, when, and booking it. Wording for the caller, time zones for
 * speech and the read-back before booking belong to the engine and the model.
 */

/** Something a caller can book, such as a 30-minute demo. */
export type CalendarEventType = {
  /** Cal.com's numeric id as text, Calendly's event type URI, or a Google calendar's id. */
  readonly id: string;
  readonly name: string;
  readonly durationMinutes?: number;
};

/** A booking the provider confirmed. */
export type CalendarBooking = {
  /** When it starts, in ISO 8601. */
  readonly start: string;
  /** A link the host or caller can use, such as a meeting URL, where the provider gives one. */
  readonly link?: string;
};

export type CalendarAttendee = {
  readonly name: string;
  /** Absent when the caller gave none. A provider that needs one refuses, saying so. */
  readonly email?: string;
  /** E.164, where the caller gave one. */
  readonly phone?: string;
  /** IANA zone the booking is made in. */
  readonly timeZone: string;
};

/** Every call takes a deadline: the caller is listening to silence while it runs. */
type CallParams = {
  readonly credentials: Credentials;
  readonly timeoutMs: number;
  readonly signal: AbortSignal | undefined;
};

export type CalendarAdapter = {
  readonly providerId: string;
  readonly listEventTypes: (params: CallParams) => Promise<Result<readonly CalendarEventType[]>>;
  /** Free start times between two dates, inclusive, as ISO 8601 instants, earliest first. */
  readonly availableTimes: (
    params: CallParams & {
      readonly eventTypeId: string;
      /** YYYY-MM-DD, in `timeZone`. */
      readonly fromDate: string;
      readonly toDate: string;
      readonly timeZone: string;
      /**
       * Visit length and opening hours, for a calendar with no booking pages of its own.
       * Undefined when the agent set none; Cal.com and Calendly ignore it either way.
       */
      readonly schedule: CalendarSchedule | undefined;
    },
  ) => Promise<Result<readonly string[]>>;
  readonly book: (
    params: CallParams & {
      readonly eventTypeId: string;
      readonly schedule: CalendarSchedule | undefined;
      /** One of the instants `availableTimes` returned. */
      readonly start: string;
      readonly attendee: CalendarAttendee;
      readonly notes?: string;
    },
  ) => Promise<Result<CalendarBooking>>;
};
