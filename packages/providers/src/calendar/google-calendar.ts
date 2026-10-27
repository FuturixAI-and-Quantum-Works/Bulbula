import {
  appError,
  defaultCalendarSchedule,
  err,
  ok,
  utcToZonedLocal,
  zonedLocalToUtc,
  type CalendarSchedule,
  type Result,
} from "@voxai/core";
import { z } from "zod";
import { providerFetchJson, requireCredential, type ProviderRequest } from "../http";
import { PROBE_TIMEOUT_MS, probeRequest, type CredentialProbe } from "../probe";
import { schemaError } from "../sse";
import type { Credentials } from "../types";
import { GOOGLE_CALENDAR_PROVIDER_ID, GOOGLE_TOKEN_URL } from "./google-oauth";
import type {
  CalendarAdapter,
  CalendarAttendee,
  CalendarBooking,
  CalendarEventType,
} from "./types";

/**
 * Google Calendar's v3 API, for an agent booking appointments mid-call.
 *
 * Checked against developers.google.com/calendar/api/v3/reference on 2026-10-27.
 *
 * Google has no booking pages to read free times from, unlike Cal.com and Calendly. A
 * calendar is a list of events, so free times are worked out here: the opening hours the
 * agent was given, cut into visits of its length, less anything the calendar already has
 * in that time (`freeBusy`), less anything too soon to reach. A booking is an event added
 * to the chosen calendar, after checking once more that its time is still free, since a
 * receptionist may have filled it while the caller was deciding.
 *
 * The stored credential is the sign-in's refresh token with the OAuth client it belongs
 * to. Access tokens are minted from it and kept in memory until shortly before they lapse.
 */

const PROVIDER_ID = GOOGLE_CALENDAR_PROVIDER_ID;
const BASE_URL = "https://www.googleapis.com/calendar/v3";

/** The soonest a visit can start, so nobody is booked for a time already on its way. */
const MIN_NOTICE_MS = 30 * 60 * 1000;

/** How long before its stated expiry a cached access token is replaced. */
const TOKEN_MARGIN_MS = 5 * 60 * 1000;

/** The most access tokens kept, one per connected workspace a process has served. */
const MAX_CACHED_TOKENS = 500;

type CachedToken = { readonly accessToken: string; readonly expiresAtMs: number };
const tokenCache = new Map<string, CachedToken>();

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
});

type CallParams = {
  readonly credentials: Credentials;
  readonly timeoutMs: number;
  readonly signal: AbortSignal | undefined;
};

type RequestDraft = { -readonly [Key in keyof ProviderRequest]: ProviderRequest[Key] };

function withSignal(draft: RequestDraft, signal: AbortSignal | undefined): RequestDraft {
  if (signal !== undefined) draft.signal = signal;
  return draft;
}

/**
 * An access token for the stored sign-in, from memory while it has five minutes left.
 *
 * A refresh Google refuses as `invalid_grant` means the person removed Bulbula's access or
 * the grant expired, and only connecting again fixes that, so it is reported as a missing
 * credential rather than as an outage.
 */
async function accessToken(params: CallParams): Promise<Result<string>> {
  const clientId = requireCredential(params.credentials, PROVIDER_ID, "clientId");
  if (!clientId.ok) return clientId;
  const clientSecret = requireCredential(params.credentials, PROVIDER_ID, "clientSecret");
  if (!clientSecret.ok) return clientSecret;
  const refreshToken = requireCredential(params.credentials, PROVIDER_ID, "refreshToken");
  if (!refreshToken.ok) return refreshToken;

  const cached = tokenCache.get(refreshToken.value);
  if (cached !== undefined && cached.expiresAtMs - TOKEN_MARGIN_MS > Date.now()) {
    return ok(cached.accessToken);
  }

  const response = await providerFetchJson<unknown>(
    withSignal(
      {
        url: GOOGLE_TOKEN_URL,
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: clientId.value,
          client_secret: clientSecret.value,
          refresh_token: refreshToken.value,
          grant_type: "refresh_token",
        }).toString(),
        timeoutMs: params.timeoutMs,
        providerId: PROVIDER_ID,
      },
      params.signal,
    ),
  );
  if (!response.ok) {
    if (response.error.message.includes("invalid_grant")) {
      return err(
        appError(
          "credential_missing",
          "Google Calendar access was removed or has expired. Connect Google Calendar again in Connections.",
          { details: { provider: PROVIDER_ID }, retryable: false },
        ),
      );
    }
    return response;
  }
  const parsed = tokenResponseSchema.safeParse(response.value);
  if (!parsed.success) return err(schemaError(PROVIDER_ID, "token", parsed.error));

  if (tokenCache.size >= MAX_CACHED_TOKENS) tokenCache.clear();
  tokenCache.set(refreshToken.value, {
    accessToken: parsed.data.access_token,
    expiresAtMs: Date.now() + parsed.data.expires_in * 1000,
  });
  return ok(parsed.data.access_token);
}

/** An authenticated Calendar API request. */
async function calendarRequest(
  params: CallParams & {
    readonly path: string;
    readonly method?: "GET" | "POST";
    readonly body?: string;
  },
): Promise<Result<unknown>> {
  const token = await accessToken(params);
  if (!token.ok) return token;
  const draft: RequestDraft = {
    url: `${BASE_URL}${params.path}`,
    method: params.method ?? "GET",
    headers: { authorization: `Bearer ${token.value}`, "content-type": "application/json" },
    timeoutMs: params.timeoutMs,
    providerId: PROVIDER_ID,
  };
  if (params.body !== undefined) draft.body = params.body;
  return providerFetchJson<unknown>(withSignal(draft, params.signal));
}

const calendarListSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        summary: z.string().optional(),
        summaryOverride: z.string().optional(),
        primary: z.boolean().optional(),
      }),
    )
    .default([]),
});

const freeBusySchema = z.object({
  calendars: z.record(
    z.string(),
    z.object({
      busy: z.array(z.object({ start: z.string(), end: z.string() })).default([]),
      errors: z.array(z.object({ reason: z.string() })).optional(),
    }),
  ),
});

const insertedEventSchema = z.object({
  id: z.string(),
  start: z.object({ dateTime: z.string().optional() }).optional(),
});

/** A span of time a calendar is taken, as epoch milliseconds. */
export type BusySpan = { readonly start: number; readonly end: number };

function addDays(date: string, days: number): string {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** 0 for Sunday to 6 for Saturday. A date's weekday is the same in every zone. */
function weekdayOf(date: string): number {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function minutesOf(clock: string): number {
  const [hours = 0, minutes = 0] = clock.split(":").map(Number);
  return hours * 60 + minutes;
}

function clockOf(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return `${String(hours).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** The longest range laid out, matching the engine's own cap with room to spare. */
const MAX_DAYS = 31;

/**
 * The free start times between two dates, inclusive, as ISO instants, earliest first.
 *
 * Each open day's sessions are cut into visits of the schedule's length, starting on the
 * session's opening time; a visit that would run past closing is dropped. A visit is free
 * when nothing busy overlaps it and it starts at least half an hour from now. Pure, so the
 * arithmetic is tested without Google.
 */
export function freeSlots(params: {
  readonly fromDate: string;
  readonly toDate: string;
  readonly timeZone: string;
  readonly schedule: CalendarSchedule;
  readonly busy: readonly BusySpan[];
  readonly nowMs: number;
}): string[] {
  const { schedule } = params;
  const slotMs = schedule.slotMinutes * 60 * 1000;
  const earliest = params.nowMs + MIN_NOTICE_MS;
  const starts: number[] = [];

  let date = params.fromDate;
  for (let day = 0; day < MAX_DAYS && date <= params.toDate; day += 1) {
    if (schedule.days.includes(weekdayOf(date))) {
      for (const window of schedule.windows) {
        const close = minutesOf(window.end);
        for (
          let minute = minutesOf(window.start);
          minute + schedule.slotMinutes <= close;
          minute += schedule.slotMinutes
        ) {
          const start = zonedLocalToUtc(`${date}T${clockOf(minute)}`, params.timeZone)?.getTime();
          if (start === undefined || start < earliest) continue;
          const end = start + slotMs;
          const isTaken = params.busy.some((span) => span.start < end && start < span.end);
          if (!isTaken) starts.push(start);
        }
      }
    }
    date = addDays(date, 1);
  }

  return [...new Set(starts)]
    .toSorted((a, b) => a - b)
    .map((start) => new Date(start).toISOString());
}

/** What is already in the calendar between two dates, inclusive, in its zone. */
async function busySpans(
  params: CallParams & {
    readonly calendarId: string;
    readonly fromDate: string;
    readonly toDate: string;
    readonly timeZone: string;
  },
): Promise<Result<readonly BusySpan[]>> {
  const timeMin = zonedLocalToUtc(`${params.fromDate}T00:00`, params.timeZone);
  const timeMax = zonedLocalToUtc(`${addDays(params.toDate, 1)}T00:00`, params.timeZone);
  if (timeMin === null || timeMax === null) {
    return err(
      appError("invalid_input", `The time zone ${params.timeZone} is not one Google knows.`, {
        retryable: false,
      }),
    );
  }

  const response = await calendarRequest({
    ...params,
    path: "/freeBusy",
    method: "POST",
    body: JSON.stringify({
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      timeZone: params.timeZone,
      items: [{ id: params.calendarId }],
    }),
  });
  if (!response.ok) return response;
  const parsed = freeBusySchema.safeParse(response.value);
  if (!parsed.success) return err(schemaError(PROVIDER_ID, "free/busy", parsed.error));

  const calendar = parsed.data.calendars[params.calendarId];
  const failure = calendar?.errors?.[0];
  if (calendar === undefined || failure !== undefined) {
    return err(
      appError(
        "provider_error",
        failure?.reason === "notFound"
          ? "The Google calendar this agent books into was not found. Choose another in the agent's Tools tab."
          : `Google could not read the calendar's free times${failure === undefined ? "" : ` (${failure.reason})`}.`,
        { details: { provider: PROVIDER_ID }, retryable: failure?.reason !== "notFound" },
      ),
    );
  }
  return ok(
    calendar.busy.map((span) => ({ start: Date.parse(span.start), end: Date.parse(span.end) })),
  );
}

/** The event a booking adds, in the shape `events.insert` takes. */
type EventBody = {
  summary: string;
  description: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  attendees?: { email: string; displayName: string }[];
};

/** The event's description: who booked, how to reach them, and why they are coming. */
function eventDescription(attendee: CalendarAttendee, notes: string | undefined): string {
  const lines = ["Booked on a phone call with the Bulbula agent."];
  if (attendee.phone !== undefined) lines.push(`Phone: ${attendee.phone}`);
  if (attendee.email !== undefined) lines.push(`Email: ${attendee.email}`);
  if (notes !== undefined) lines.push("", notes);
  return lines.join("\n");
}

export const googleCalendarAdapter: CalendarAdapter = {
  providerId: PROVIDER_ID,

  /**
   * The calendars the account can add events to. Google has no appointment types, so the
   * agent's "appointment type" is the calendar it books into, and its schedule says the rest.
   */
  async listEventTypes(params): Promise<Result<readonly CalendarEventType[]>> {
    const query = new URLSearchParams({ minAccessRole: "writer", maxResults: "250" });
    const response = await calendarRequest({
      ...params,
      path: `/users/me/calendarList?${query.toString()}`,
    });
    if (!response.ok) return response;
    const parsed = calendarListSchema.safeParse(response.value);
    if (!parsed.success) return err(schemaError(PROVIDER_ID, "calendar list", parsed.error));
    return ok(
      parsed.data.items
        .toSorted((a, b) => Number(b.primary === true) - Number(a.primary === true))
        .map((calendar) => {
          const name = calendar.summaryOverride ?? calendar.summary ?? calendar.id;
          return { id: calendar.id, name: calendar.primary === true ? `${name} (main)` : name };
        }),
    );
  },

  async availableTimes(params): Promise<Result<readonly string[]>> {
    const busy = await busySpans({ ...params, calendarId: params.eventTypeId });
    if (!busy.ok) return busy;
    return ok(
      freeSlots({
        fromDate: params.fromDate,
        toDate: params.toDate,
        timeZone: params.timeZone,
        schedule: params.schedule ?? defaultCalendarSchedule,
        busy: busy.value,
        nowMs: Date.now(),
      }),
    );
  },

  async book(params): Promise<Result<CalendarBooking>> {
    const schedule = params.schedule ?? defaultCalendarSchedule;
    const timeZone = params.attendee.timeZone;
    const startMs = Date.parse(params.start);
    if (Number.isNaN(startMs)) {
      return err(
        appError("invalid_input", "That time is not valid. Check availability again.", {
          retryable: false,
        }),
      );
    }
    const start = new Date(startMs).toISOString();

    // The day's free times again, so a time someone filled in the meantime, or one the
    // clinic is not open for, is refused rather than double-booked.
    const day = utcToZonedLocal(new Date(startMs), timeZone).slice(0, 10);
    const busy = await busySpans({
      ...params,
      calendarId: params.eventTypeId,
      fromDate: day,
      toDate: day,
      timeZone,
    });
    if (!busy.ok) return busy;
    const free = freeSlots({
      fromDate: day,
      toDate: day,
      timeZone,
      schedule,
      busy: busy.value,
      nowMs: Date.now(),
    });
    if (!free.includes(start)) {
      return err(
        appError(
          "invalid_input",
          "That time is no longer free. Check availability again and offer the caller another time.",
          { retryable: false },
        ),
      );
    }

    const end = new Date(startMs + schedule.slotMinutes * 60 * 1000).toISOString();
    const event: EventBody = {
      summary: `Appointment: ${params.attendee.name}`,
      description: eventDescription(params.attendee, params.notes),
      start: { dateTime: start, timeZone },
      end: { dateTime: end, timeZone },
    };
    const email = params.attendee.email;
    if (email !== undefined) event.attendees = [{ email, displayName: params.attendee.name }];
    // An invitation goes out only to a caller who gave an address to send it to.
    const query = new URLSearchParams({ sendUpdates: email === undefined ? "none" : "all" });

    const response = await calendarRequest({
      ...params,
      path: `/calendars/${encodeURIComponent(params.eventTypeId)}/events?${query.toString()}`,
      method: "POST",
      body: JSON.stringify(event),
    });
    if (!response.ok) return response;
    const parsed = insertedEventSchema.safeParse(response.value);
    if (!parsed.success) return err(schemaError(PROVIDER_ID, "event", parsed.error));
    return ok({ start });
  },
};

/** The sign-in is checked by minting a token and reading one calendar, which costs nothing. */
export const googleCalendarCredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const token = await accessToken({ credentials, timeoutMs: PROBE_TIMEOUT_MS, signal });
  if (!token.ok) return token;
  return probeRequest({
    url: `${BASE_URL}/users/me/calendarList?maxResults=1`,
    headers: { authorization: `Bearer ${token.value}` },
    providerId: PROVIDER_ID,
    signal,
  });
};
