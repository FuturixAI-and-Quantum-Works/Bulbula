import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { z } from "zod";
import { calComAdapter } from "./cal-com";
import { bookingLocation, calendlyAdapter, dateStartUtc } from "./calendly";

/** Cal.com and Calendly through a faked network: what each request sends and reads. */

afterEach(() => {
  mock.restoreAll();
});

type Captured = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
};

function fakeFetch(respond: (url: string) => Response): Captured[] {
  const captured: Captured[] = [];
  mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const raw = z.string().optional().parse(init?.body);
    captured.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers: z.record(z.string(), z.string()).parse(init?.headers ?? {}),
      body: raw === undefined ? undefined : JSON.parse(raw),
    });
    return respond(String(input));
  });
  return captured;
}

// Cal.com and Calendly carry their own hours, so neither is given a schedule.
const call = {
  credentials: { apiKey: "key" },
  timeoutMs: 4_000,
  signal: undefined,
  schedule: undefined,
};

test("Cal.com: free times come from /v2/slots with its version header, earliest first", async () => {
  const captured = fakeFetch(() =>
    Response.json({
      status: "success",
      data: {
        "2026-10-31": [{ start: "2026-10-31T10:00:00.000+05:30" }],
        "2026-10-30": [{ start: "2026-10-30T10:00:00.000+05:30" }, "2026-10-30T11:00:00.000+05:30"],
      },
    }),
  );
  const times = await calComAdapter.availableTimes({
    ...call,
    eventTypeId: "42",
    fromDate: "2026-10-30",
    toDate: "2026-10-31",
    timeZone: "Asia/Kolkata",
  });
  const [request] = captured;
  assert.equal(
    request?.url,
    "https://api.cal.com/v2/slots?eventTypeId=42&start=2026-10-30&end=2026-10-31&timeZone=Asia%2FKolkata",
  );
  assert.equal(request?.headers["cal-api-version"], "2024-09-04");
  assert.equal(request?.headers["authorization"], "Bearer key");
  assert.deepEqual(times, {
    ok: true,
    value: [
      "2026-10-30T10:00:00.000+05:30",
      "2026-10-30T11:00:00.000+05:30",
      "2026-10-31T10:00:00.000+05:30",
    ],
  });
});

test("Cal.com: a booking sends a UTC start, the attendee and notes", async () => {
  const captured = fakeFetch(() =>
    Response.json({
      status: "success",
      data: { start: "2026-10-30T04:30:00.000Z", location: "https://cal.com/video/abc" },
    }),
  );
  const booked = await calComAdapter.book({
    ...call,
    eventTypeId: "42",
    start: "2026-10-30T10:00:00.000+05:30",
    attendee: {
      name: "Priya",
      email: "p@example.com",
      phone: "+919876543210",
      timeZone: "Asia/Kolkata",
    },
    notes: "Tender team",
  });
  assert.deepEqual(captured[0]?.body, {
    start: "2026-10-30T04:30:00.000Z",
    eventTypeId: 42,
    attendee: {
      name: "Priya",
      email: "p@example.com",
      timeZone: "Asia/Kolkata",
      phoneNumber: "+919876543210",
    },
    bookingFieldsResponses: { notes: "Tender team" },
  });
  assert.deepEqual(booked, {
    ok: true,
    value: { start: "2026-10-30T04:30:00.000Z", link: "https://cal.com/video/abc" },
  });
});

test("Cal.com and Calendly: a booking with no email asks for one, without a request", async () => {
  const captured = fakeFetch(() => Response.json({}));
  for (const [adapter, eventTypeId] of [
    [calComAdapter, "42"],
    [calendlyAdapter, "https://api.calendly.com/event_types/E1"],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- two adapters, one after the other
    const booked = await adapter.book({
      ...call,
      eventTypeId,
      start: "2026-10-30T04:30:00Z",
      attendee: { name: "Priya", timeZone: "Asia/Kolkata" },
    });
    assert.equal(booked.ok, false);
    assert.match(booked.ok ? "" : booked.error.message, /needs the caller's email/);
  }
  assert.equal(captured.length, 0);
});

test("Calendly: event types come from the token's own user", async () => {
  const captured = fakeFetch((url) =>
    url.endsWith("/users/me")
      ? Response.json({ resource: { uri: "https://api.calendly.com/users/U1" } })
      : Response.json({
          collection: [
            { uri: "https://api.calendly.com/event_types/E1", name: "Demo", duration: 30 },
          ],
        }),
  );
  const types = await calendlyAdapter.listEventTypes(call);
  assert.match(
    captured[1]?.url ?? "",
    /event_types\?user=https%3A%2F%2Fapi\.calendly\.com%2Fusers%2FU1/,
  );
  assert.deepEqual(types, {
    ok: true,
    value: [{ id: "https://api.calendly.com/event_types/E1", name: "Demo", durationMinutes: 30 }],
  });
});

test("Calendly: a booking reads the event type and sends its location", async () => {
  const captured = fakeFetch((url) =>
    url.endsWith("/invitees")
      ? Response.json(
          { resource: { cancel_url: "https://calendly.com/cancellations/x" } },
          { status: 201 },
        )
      : Response.json({ resource: { locations: [{ kind: "google_conference" }] } }),
  );
  const booked = await calendlyAdapter.book({
    ...call,
    eventTypeId: "https://api.calendly.com/event_types/E1",
    start: "2026-10-30T04:30:00Z",
    attendee: { name: "Priya", email: "p@example.com", timeZone: "Asia/Kolkata" },
  });
  assert.equal(captured[0]?.url, "https://api.calendly.com/event_types/E1");
  assert.deepEqual(captured[1]?.body, {
    event_type: "https://api.calendly.com/event_types/E1",
    start_time: "2026-10-30T04:30:00.000Z",
    invitee: { name: "Priya", email: "p@example.com", timezone: "Asia/Kolkata" },
    location: { kind: "google_conference" },
  });
  assert.ok(booked.ok);
});

test("Calendly: a paid-plan refusal reaches the caller as an error", async () => {
  fakeFetch((url) =>
    url.endsWith("/invitees")
      ? new Response('{"message":"Free plan"}', { status: 403 })
      : Response.json({ resource: { locations: [] } }),
  );
  const booked = await calendlyAdapter.book({
    ...call,
    eventTypeId: "https://api.calendly.com/event_types/E1",
    start: "2026-10-30T04:30:00Z",
    attendee: { name: "Priya", email: "p@example.com", timeZone: "Asia/Kolkata" },
  });
  assert.equal(booked.ok, false);
});

test("bookingLocation and dateStartUtc", () => {
  assert.deepEqual(bookingLocation([{ kind: "physical", location: "Office" }], undefined), {
    kind: "physical",
    location: "Office",
  });
  assert.deepEqual(bookingLocation([{ kind: "outbound_call" }], "+919876543210"), {
    kind: "outbound_call",
    location: "+919876543210",
  });
  assert.equal(bookingLocation([], undefined), undefined);
  assert.equal(dateStartUtc("2026-10-30", "Asia/Kolkata", false), "2026-10-29T18:30:00.000Z");
  assert.equal(dateStartUtc("2026-10-30", "Asia/Kolkata", true), "2026-10-30T18:29:59.000Z");
});
