import { appError, err, ok, type Result } from "@voxai/core";
import { z } from "zod";
import { providerFetchJson, requireCredential, type ProviderRequest } from "../http";
import { probeRequest, type CredentialProbe } from "../probe";
import { schemaError } from "../sse";
import { emailNeeded } from "./email-needed";
import type { CalendarAdapter, CalendarEventType } from "./types";

/**
 * Cal.com's v2 API, for an agent booking appointments mid-call.
 *
 * Checked against cal.com/docs/api-reference/v2 on 2026-10-25. Each endpoint is pinned to
 * a version with the `cal-api-version` header, and a request without the right one is
 * served by an older version with a different shape, so every request names its own.
 */

const PROVIDER_ID = "cal-com";
const BASE_URL = "https://api.cal.com/v2";

const VERSIONS = {
  eventTypes: "2024-06-14",
  slots: "2024-09-04",
  bookings: "2024-08-13",
} as const;

type RequestDraft = { -readonly [Key in keyof ProviderRequest]: ProviderRequest[Key] };

function request(params: {
  readonly apiKey: string;
  readonly version: string;
  readonly path: string;
  readonly method?: "GET" | "POST";
  readonly body?: string;
  readonly timeoutMs: number;
  readonly signal: AbortSignal | undefined;
}): RequestDraft {
  const draft: RequestDraft = {
    url: `${BASE_URL}${params.path}`,
    method: params.method ?? "GET",
    headers: {
      authorization: `Bearer ${params.apiKey}`,
      "cal-api-version": params.version,
      "content-type": "application/json",
    },
    timeoutMs: params.timeoutMs,
    providerId: PROVIDER_ID,
  };
  if (params.body !== undefined) draft.body = params.body;
  if (params.signal !== undefined) draft.signal = params.signal;
  return draft;
}

const eventTypesSchema = z.object({
  data: z.array(
    z.object({
      id: z.number(),
      title: z.string(),
      lengthInMinutes: z.number().optional(),
      hidden: z.boolean().optional(),
    }),
  ),
});

/** A slot is `{ start }` in practice, though the schema also allows a bare string. */
const slotSchema = z.union([
  z.string(),
  z.object({ start: z.string() }).transform((slot) => slot.start),
]);

type AttendeeBody = { name: string; email: string; timeZone: string; phoneNumber?: string };

type BookingBody = {
  start: string;
  eventTypeId: number;
  attendee: AttendeeBody;
  bookingFieldsResponses?: { notes: string };
};

type EventTypeDraft = { -readonly [Key in keyof CalendarEventType]: CalendarEventType[Key] };
const slotsSchema = z.object({ data: z.record(z.string(), z.array(slotSchema)) });

const bookingSchema = z.object({
  data: z.object({
    start: z.string(),
    meetingUrl: z.string().nullish(),
    location: z.string().nullish(),
  }),
});

export const calComAdapter: CalendarAdapter = {
  providerId: PROVIDER_ID,

  async listEventTypes(params): Promise<Result<readonly CalendarEventType[]>> {
    const apiKey = requireCredential(params.credentials, PROVIDER_ID, "apiKey");
    if (!apiKey.ok) return apiKey;
    const response = await providerFetchJson<unknown>(
      request({
        apiKey: apiKey.value,
        version: VERSIONS.eventTypes,
        path: "/event-types",
        ...params,
      }),
    );
    if (!response.ok) return response;
    const parsed = eventTypesSchema.safeParse(response.value);
    if (!parsed.success) return err(schemaError(PROVIDER_ID, "event types", parsed.error));
    return ok(
      parsed.data.data
        .filter((type) => type.hidden !== true)
        .map((type) => {
          const entry: EventTypeDraft = { id: String(type.id), name: type.title };
          if (type.lengthInMinutes !== undefined) entry.durationMinutes = type.lengthInMinutes;
          return entry;
        }),
    );
  },

  async availableTimes(params): Promise<Result<readonly string[]>> {
    const apiKey = requireCredential(params.credentials, PROVIDER_ID, "apiKey");
    if (!apiKey.ok) return apiKey;
    const query = new URLSearchParams({
      eventTypeId: params.eventTypeId,
      start: params.fromDate,
      end: params.toDate,
      timeZone: params.timeZone,
    });
    const response = await providerFetchJson<unknown>(
      request({
        apiKey: apiKey.value,
        version: VERSIONS.slots,
        path: `/slots?${query.toString()}`,
        timeoutMs: params.timeoutMs,
        signal: params.signal,
      }),
    );
    if (!response.ok) return response;
    const parsed = slotsSchema.safeParse(response.value);
    if (!parsed.success) return err(schemaError(PROVIDER_ID, "slots", parsed.error));
    const starts = Object.values(parsed.data.data)
      .flat()
      .toSorted((a, b) => Date.parse(a) - Date.parse(b));
    return ok(starts);
  },

  async book(params) {
    const apiKey = requireCredential(params.credentials, PROVIDER_ID, "apiKey");
    if (!apiKey.ok) return apiKey;
    const eventTypeId = Number(params.eventTypeId);
    if (!Number.isInteger(eventTypeId)) {
      return err(
        appError("invalid_input", "This agent's Cal.com appointment type is not valid.", {
          details: { provider: PROVIDER_ID },
          retryable: false,
        }),
      );
    }

    const email = params.attendee.email;
    if (email === undefined) return err(emailNeeded("Cal.com"));

    const attendee: AttendeeBody = {
      name: params.attendee.name,
      email,
      timeZone: params.attendee.timeZone,
    };
    if (params.attendee.phone !== undefined) attendee.phoneNumber = params.attendee.phone;
    const body: BookingBody = {
      start: new Date(params.start).toISOString(),
      eventTypeId,
      attendee,
    };
    // `notes` is one of the booking fields every Cal.com event type has by default.
    if (params.notes !== undefined) body.bookingFieldsResponses = { notes: params.notes };

    const response = await providerFetchJson<unknown>(
      request({
        apiKey: apiKey.value,
        version: VERSIONS.bookings,
        path: "/bookings",
        method: "POST",
        body: JSON.stringify(body),
        timeoutMs: params.timeoutMs,
        signal: params.signal,
      }),
    );
    if (!response.ok) return response;
    const parsed = bookingSchema.safeParse(response.value);
    if (!parsed.success) return err(schemaError(PROVIDER_ID, "booking", parsed.error));
    const link = parsed.data.data.meetingUrl ?? parsed.data.data.location ?? undefined;
    return ok(
      link === undefined
        ? { start: parsed.data.data.start }
        : { start: parsed.data.data.start, link },
    );
  },
};

/** The key is checked by reading the account it belongs to, which costs nothing. */
export const calComCredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const apiKey = requireCredential(credentials, PROVIDER_ID, "apiKey");
  if (!apiKey.ok) return apiKey;
  return probeRequest({
    url: `${BASE_URL}/me`,
    headers: { authorization: `Bearer ${apiKey.value}` },
    providerId: PROVIDER_ID,
    signal,
  });
};
