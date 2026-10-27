import { appError, err, ok, type Result } from "@voxai/core";
import { z } from "zod";
import { providerFetchJson, requireCredential, type ProviderRequest } from "../http";
import { probeRequest, type CredentialProbe } from "../probe";
import { schemaError } from "../sse";
import { emailNeeded } from "./email-needed";
import type { CalendarAdapter, CalendarBooking, CalendarEventType } from "./types";

/**
 * Calendly's v2 API and its Scheduling API, for an agent booking appointments mid-call.
 *
 * Checked against Calendly's OpenAPI spec (developer.calendly.com/openapi) on 2026-10-25.
 * Booking (`POST /invitees`) needs a paid Calendly plan; on Free it answers 403, which is
 * reported to the agent and in the Test button as it is.
 *
 * Calendly refuses a booking whose location does not match the event type's, so a booking
 * reads the event type first and sends the location it names.
 */

const PROVIDER_ID = "calendly";
const BASE_URL = "https://api.calendly.com";

/** Calendly refuses an availability range longer than this. */
const MAX_RANGE_DAYS = 31;

type RequestDraft = { -readonly [Key in keyof ProviderRequest]: ProviderRequest[Key] };

function request(params: {
  readonly token: string;
  readonly url: string;
  readonly method?: "GET" | "POST";
  readonly body?: string;
  readonly timeoutMs: number;
  readonly signal: AbortSignal | undefined;
}): RequestDraft {
  const draft: RequestDraft = {
    url: params.url,
    method: params.method ?? "GET",
    headers: { authorization: `Bearer ${params.token}`, "content-type": "application/json" },
    timeoutMs: params.timeoutMs,
    providerId: PROVIDER_ID,
  };
  if (params.body !== undefined) draft.body = params.body;
  if (params.signal !== undefined) draft.signal = params.signal;
  return draft;
}

const meSchema = z.object({ resource: z.object({ uri: z.string() }) });

const eventTypesSchema = z.object({
  collection: z.array(
    z.object({
      uri: z.string(),
      name: z.string(),
      duration: z.number().optional(),
      active: z.boolean().optional(),
    }),
  ),
});

const availableTimesSchema = z.object({
  collection: z.array(z.object({ status: z.string(), start_time: z.string() })),
});

const eventTypeLocationSchema = z.object({
  kind: z.string(),
  location: z.string().nullish(),
  phone_number: z.string().nullish(),
});

/** One location an event type is configured with, as Calendly describes it. */
export type EventTypeLocation = z.infer<typeof eventTypeLocationSchema>;

const eventTypeSchema = z.object({
  resource: z.object({ locations: z.array(eventTypeLocationSchema).nullish() }),
});

const inviteeSchema = z.object({
  resource: z.object({ cancel_url: z.string().nullish() }),
});

/** A Calendly location for a booking, from the event type's first configured location. */
type BookingLocation = { kind: string; location?: string };

/**
 * The location a booking must send, or undefined when the event type names none.
 *
 * Conference kinds (Zoom, Google Meet and the like) need only their kind. A physical or
 * custom location repeats the event type's own text. A call Calendly expects the host to
 * place needs the invitee's number, and one where the invitee names the place gets the
 * phone call this booking is made on.
 */
export function bookingLocation(
  locations: readonly EventTypeLocation[],
  phone: string | undefined,
): BookingLocation | undefined {
  const [first] = locations;
  if (first === undefined) return undefined;
  switch (first.kind) {
    case "physical":
    case "custom":
      return { kind: first.kind, location: first.location ?? "" };
    case "inbound_call":
      return { kind: first.kind, location: first.phone_number ?? first.location ?? "" };
    case "outbound_call":
      return phone === undefined ? { kind: first.kind } : { kind: first.kind, location: phone };
    case "ask_invitee":
      return { kind: first.kind, location: phone ?? "Phone call" };
    default:
      return { kind: first.kind };
  }
}

/** The instant a date starts in a time zone, as UTC ISO. Calendly takes UTC instants. */
export function dateStartUtc(date: string, timeZone: string, endOfDay: boolean): string {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  const guess = Date.UTC(
    year,
    month - 1,
    day,
    endOfDay ? 23 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 59 : 0,
  );
  // The zone's offset at that moment, found by formatting the guess there and comparing.
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(guess));
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asLocal = Date.UTC(
    value("year"),
    value("month") - 1,
    value("day"),
    value("hour"),
    value("minute"),
    value("second"),
  );
  return new Date(guess - (asLocal - guess)).toISOString();
}

export const calendlyAdapter: CalendarAdapter = {
  providerId: PROVIDER_ID,

  async listEventTypes(params): Promise<Result<readonly CalendarEventType[]>> {
    const token = requireCredential(params.credentials, PROVIDER_ID, "apiKey");
    if (!token.ok) return token;
    const me = await providerFetchJson<unknown>(
      request({ token: token.value, url: `${BASE_URL}/users/me`, ...params }),
    );
    if (!me.ok) return me;
    const user = meSchema.safeParse(me.value);
    if (!user.success) return err(schemaError(PROVIDER_ID, "user", user.error));

    const query = new URLSearchParams({
      user: user.data.resource.uri,
      active: "true",
      count: "100",
    });
    const listed = await providerFetchJson<unknown>(
      request({
        token: token.value,
        url: `${BASE_URL}/event_types?${query.toString()}`,
        ...params,
      }),
    );
    if (!listed.ok) return listed;
    const parsed = eventTypesSchema.safeParse(listed.value);
    if (!parsed.success) return err(schemaError(PROVIDER_ID, "event types", parsed.error));
    return ok(
      parsed.data.collection.map((type) =>
        type.duration === undefined
          ? { id: type.uri, name: type.name }
          : { id: type.uri, name: type.name, durationMinutes: type.duration },
      ),
    );
  },

  async availableTimes(params): Promise<Result<readonly string[]>> {
    const token = requireCredential(params.credentials, PROVIDER_ID, "apiKey");
    if (!token.ok) return token;

    // Calendly refuses a start in the past, so a range that begins today starts now.
    const from = Math.max(
      Date.parse(dateStartUtc(params.fromDate, params.timeZone, false)),
      Date.now() + 60_000,
    );
    const to = Math.min(
      Date.parse(dateStartUtc(params.toDate, params.timeZone, true)),
      from + MAX_RANGE_DAYS * 24 * 60 * 60 * 1000 - 60_000,
    );
    if (to <= from) return ok([]);

    const query = new URLSearchParams({
      event_type: params.eventTypeId,
      start_time: new Date(from).toISOString(),
      end_time: new Date(to).toISOString(),
    });
    const response = await providerFetchJson<unknown>(
      request({
        token: token.value,
        url: `${BASE_URL}/event_type_available_times?${query.toString()}`,
        timeoutMs: params.timeoutMs,
        signal: params.signal,
      }),
    );
    if (!response.ok) return response;
    const parsed = availableTimesSchema.safeParse(response.value);
    if (!parsed.success) return err(schemaError(PROVIDER_ID, "available times", parsed.error));
    return ok(
      parsed.data.collection
        .filter((slot) => slot.status === "available")
        .map((slot) => slot.start_time)
        .toSorted((a, b) => Date.parse(a) - Date.parse(b)),
    );
  },

  async book(params): Promise<Result<CalendarBooking>> {
    const token = requireCredential(params.credentials, PROVIDER_ID, "apiKey");
    if (!token.ok) return token;
    if (!params.eventTypeId.startsWith(`${BASE_URL}/event_types/`)) {
      return err(
        appError("invalid_input", "This agent's Calendly appointment type is not valid.", {
          details: { provider: PROVIDER_ID },
          retryable: false,
        }),
      );
    }

    const email = params.attendee.email;
    if (email === undefined) return err(emailNeeded("Calendly"));

    const eventType = await providerFetchJson<unknown>(
      request({
        token: token.value,
        url: params.eventTypeId,
        timeoutMs: params.timeoutMs,
        signal: params.signal,
      }),
    );
    if (!eventType.ok) return eventType;
    const parsedType = eventTypeSchema.safeParse(eventType.value);
    if (!parsedType.success) return err(schemaError(PROVIDER_ID, "event type", parsedType.error));

    const invitee: InviteeBody = {
      name: params.attendee.name,
      email,
      timezone: params.attendee.timeZone,
    };
    if (params.attendee.phone !== undefined) invitee.text_reminder_number = params.attendee.phone;
    const body: BookingBody = {
      event_type: params.eventTypeId,
      start_time: new Date(params.start).toISOString(),
      invitee,
    };
    const location = bookingLocation(
      parsedType.data.resource.locations ?? [],
      params.attendee.phone,
    );
    if (location !== undefined) body.location = location;

    const response = await providerFetchJson<unknown>(
      request({
        token: token.value,
        url: `${BASE_URL}/invitees`,
        method: "POST",
        body: JSON.stringify(body),
        timeoutMs: params.timeoutMs,
        signal: params.signal,
      }),
    );
    if (!response.ok) return response;
    const parsed = inviteeSchema.safeParse(response.value);
    if (!parsed.success) return err(schemaError(PROVIDER_ID, "booking", parsed.error));
    return ok({ start: body.start_time });
  },
};

type InviteeBody = { name: string; email: string; timezone: string; text_reminder_number?: string };

type BookingBody = {
  event_type: string;
  start_time: string;
  invitee: InviteeBody;
  location?: BookingLocation;
};

/** The token is checked by reading the user it belongs to, which costs nothing. */
export const calendlyCredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const token = requireCredential(credentials, PROVIDER_ID, "apiKey");
  if (!token.ok) return token;
  return probeRequest({
    url: `${BASE_URL}/users/me`,
    headers: { authorization: `Bearer ${token.value}` },
    providerId: PROVIDER_ID,
    signal,
  });
};
