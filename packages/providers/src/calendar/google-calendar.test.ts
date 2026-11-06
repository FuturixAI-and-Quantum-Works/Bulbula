import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, mock, test } from "node:test";
import { z } from "zod";
import { freeSlots, googleCalendarAdapter } from "./google-calendar";
import { exchangeGoogleCode, googleAuthorizationUrl } from "./google-oauth";

/** Google Calendar through a faked network, and the free-time arithmetic on its own. */

afterEach(() => {
  mock.restoreAll();
});

type Captured = { url: string; method: string; headers: Record<string, string>; body: string };

/** Answers Google's token endpoint with a fresh access token, and `respond` for the rest. */
function fakeGoogle(respond: (url: string, body: string) => Response): Captured[] {
  const captured: Captured[] = [];
  mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = z.string().optional().parse(init?.body) ?? "";
    captured.push({
      url,
      method: init?.method ?? "GET",
      headers: z.record(z.string(), z.string()).parse(init?.headers ?? {}),
      body,
    });
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "access-1", expires_in: 3600, token_type: "Bearer" });
    }
    return respond(url, body);
  });
  return captured;
}

/** A sign-in of its own per test, since access tokens are cached by refresh token. */
function call() {
  return {
    credentials: { clientId: "client", clientSecret: "secret", refreshToken: randomUUID() },
    timeoutMs: 4_000,
    signal: undefined,
  };
}

// Every day, so the far-future dates below need no weekday arithmetic.
const everyDay = {
  slotMinutes: 30,
  days: [0, 1, 2, 3, 4, 5, 6],
  windows: [{ start: "10:00", end: "11:30" }],
};

test("freeSlots cuts each session into visits and leaves out what is busy or too soon", () => {
  // Monday 2 November 2026, open 10 to 12 and 5 to 6, in India.
  const slots = freeSlots({
    fromDate: "2026-11-01",
    toDate: "2026-11-02",
    timeZone: "Asia/Kolkata",
    schedule: {
      slotMinutes: 30,
      days: [1],
      windows: [
        { start: "10:00", end: "12:00" },
        { start: "17:00", end: "18:00" },
      ],
    },
    // 10:30 to 11:15 is taken, which also rules out the 11:00 visit it overlaps.
    busy: [{ start: Date.parse("2026-11-02T05:00:00Z"), end: Date.parse("2026-11-02T05:45:00Z") }],
    // 09:45 in India: the 10:00 visit is fifteen minutes off, too soon to book.
    nowMs: Date.parse("2026-11-02T04:15:00Z"),
  });
  // Sunday is closed; then 11:30, 17:00 and 17:30 India time.
  assert.deepEqual(slots, [
    "2026-11-02T06:00:00.000Z",
    "2026-11-02T11:30:00.000Z",
    "2026-11-02T12:00:00.000Z",
  ]);
});

test("freeSlots drops a visit that would run past closing", () => {
  const slots = freeSlots({
    fromDate: "2099-01-05",
    toDate: "2099-01-05",
    timeZone: "UTC",
    schedule: {
      slotMinutes: 45,
      days: [0, 1, 2, 3, 4, 5, 6],
      windows: [{ start: "10:00", end: "11:30" }],
    },
    busy: [],
    nowMs: 0,
  });
  // 10:00 and 10:45 fit; 11:30 would end at 12:15.
  assert.deepEqual(slots, ["2099-01-05T10:00:00.000Z", "2099-01-05T10:45:00.000Z"]);
});

test("free times come from freeBusy over the whole days, in the calendar's zone", async () => {
  const captured = fakeGoogle(() =>
    Response.json({
      calendars: {
        "clinic@group.calendar.google.com": {
          busy: [{ start: "2099-01-05T05:00:00Z", end: "2099-01-05T05:30:00Z" }],
        },
      },
    }),
  );
  const times = await googleCalendarAdapter.availableTimes({
    ...call(),
    eventTypeId: "clinic@group.calendar.google.com",
    fromDate: "2099-01-05",
    toDate: "2099-01-05",
    timeZone: "Asia/Kolkata",
    schedule: everyDay,
  });

  const [token, freeBusy] = captured;
  assert.match(token?.body ?? "", /grant_type=refresh_token/);
  assert.equal(freeBusy?.url, "https://www.googleapis.com/calendar/v3/freeBusy");
  assert.equal(freeBusy?.headers["authorization"], "Bearer access-1");
  assert.deepEqual(JSON.parse(freeBusy?.body ?? "{}"), {
    timeMin: "2099-01-04T18:30:00.000Z",
    timeMax: "2099-01-05T18:30:00.000Z",
    timeZone: "Asia/Kolkata",
    items: [{ id: "clinic@group.calendar.google.com" }],
  });
  // 10:00, 10:30 and 11:00 India time, less the 10:30 visit that is taken.
  assert.deepEqual(times, {
    ok: true,
    value: ["2099-01-05T04:30:00.000Z", "2099-01-05T05:30:00.000Z"],
  });
});

test("an access token is reused until it nears expiry", async () => {
  const captured = fakeGoogle(() => Response.json({ calendars: { primary: { busy: [] } } }));
  const params = {
    ...call(),
    eventTypeId: "primary",
    fromDate: "2099-01-05",
    toDate: "2099-01-05",
    timeZone: "UTC",
    schedule: everyDay,
  };
  await googleCalendarAdapter.availableTimes(params);
  await googleCalendarAdapter.availableTimes(params);
  assert.equal(captured.filter((request) => request.url.includes("oauth2")).length, 1);
});

test("a revoked sign-in says to connect again", async () => {
  mock.method(globalThis, "fetch", async () =>
    Response.json(
      { error: "invalid_grant", error_description: "Token has been revoked." },
      { status: 400 },
    ),
  );
  const times = await googleCalendarAdapter.availableTimes({
    ...call(),
    eventTypeId: "primary",
    fromDate: "2099-01-05",
    toDate: "2099-01-05",
    timeZone: "UTC",
    schedule: everyDay,
  });
  assert.equal(times.ok, false);
  assert.equal(times.ok ? null : times.error.code, "credential_missing");
  assert.match(times.ok ? "" : times.error.message, /Connect Google Calendar again/);
});

test("a booking checks the time is still free, then adds the event", async () => {
  const captured = fakeGoogle((url) =>
    url.endsWith("/freeBusy")
      ? Response.json({ calendars: { "clinic@x": { busy: [] } } })
      : Response.json({ id: "event-1", start: { dateTime: "2099-01-05T10:00:00+05:30" } }),
  );
  const booked = await googleCalendarAdapter.book({
    ...call(),
    eventTypeId: "clinic@x",
    schedule: everyDay,
    start: "2099-01-05T10:00:00+05:30",
    attendee: { name: "Ravi Kumar", phone: "+918766315644", timeZone: "Asia/Kolkata" },
    notes: "Toothache, lower left",
  });

  assert.deepEqual(booked, { ok: true, value: { start: "2099-01-05T04:30:00.000Z" } });
  const insert = captured.at(-1);
  assert.equal(
    insert?.url,
    "https://www.googleapis.com/calendar/v3/calendars/clinic%40x/events?sendUpdates=none",
  );
  assert.deepEqual(JSON.parse(insert?.body ?? "{}"), {
    summary: "Appointment: Ravi Kumar",
    description:
      "Booked on a phone call with the Bulbula agent.\nPhone: +918766315644\n\nToothache, lower left",
    start: { dateTime: "2099-01-05T04:30:00.000Z", timeZone: "Asia/Kolkata" },
    end: { dateTime: "2099-01-05T05:00:00.000Z", timeZone: "Asia/Kolkata" },
  });
});

test("a caller with an email is invited to the event", async () => {
  const captured = fakeGoogle((url) =>
    url.endsWith("/freeBusy")
      ? Response.json({ calendars: { primary: { busy: [] } } })
      : Response.json({ id: "event-1" }),
  );
  await googleCalendarAdapter.book({
    ...call(),
    eventTypeId: "primary",
    schedule: everyDay,
    start: "2099-01-05T05:00:00Z",
    attendee: { name: "Priya", email: "p@example.com", timeZone: "Asia/Kolkata" },
  });
  const insert = captured.at(-1);
  assert.match(insert?.url ?? "", /sendUpdates=all$/);
  assert.deepEqual(JSON.parse(insert?.body ?? "{}").attendees, [
    { email: "p@example.com", displayName: "Priya" },
  ]);
});

test("a booking is refused for a time someone took, or one the clinic is closed", async () => {
  const captured = fakeGoogle(() =>
    Response.json({
      calendars: {
        primary: { busy: [{ start: "2099-01-05T04:30:00Z", end: "2099-01-05T05:00:00Z" }] },
      },
    }),
  );
  for (const start of ["2099-01-05T04:30:00Z", "2099-01-05T15:00:00Z"]) {
    // oxlint-disable-next-line no-await-in-loop -- two refusals, one after the other
    const booked = await googleCalendarAdapter.book({
      ...call(),
      eventTypeId: "primary",
      schedule: everyDay,
      start,
      attendee: { name: "Priya", timeZone: "Asia/Kolkata" },
    });
    assert.match(booked.ok ? "" : booked.error.message, /no longer free/);
  }
  assert.ok(captured.every((request) => !request.url.includes("/events")));
});

test("the calendars listed are the writable ones, the main one first", async () => {
  const captured = fakeGoogle(() =>
    Response.json({
      items: [
        { id: "team@x", summary: "Team" },
        { id: "me@x", summary: "me@x", primary: true },
        { id: "clinic@x", summary: "Clinic", summaryOverride: "Dr Mehta's chair" },
      ],
    }),
  );
  const listed = await googleCalendarAdapter.listEventTypes(call());
  assert.match(captured.at(-1)?.url ?? "", /calendarList\?minAccessRole=writer/);
  assert.deepEqual(listed, {
    ok: true,
    value: [
      { id: "me@x", name: "me@x (main)" },
      { id: "team@x", name: "Team" },
      { id: "clinic@x", name: "Dr Mehta's chair" },
    ],
  });
});

test("the sign-in asks for offline calendar access with PKCE", () => {
  const url = new URL(
    googleAuthorizationUrl({
      clientId: "client",
      redirectUri: "https://vox.example.com/api/calendar/google/callback",
      state: "state-1",
      codeChallenge: "challenge-1",
    }),
  );
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.match(url.searchParams.get("scope") ?? "", /auth\/calendar\.events/);
});

function idToken(claims: { readonly email: string }): string {
  return `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
}

const exchange = {
  client: { clientId: "client", clientSecret: "secret" },
  code: "code-1",
  codeVerifier: "verifier-1",
  redirectUri: "https://vox.example.com/api/calendar/google/callback",
  timeoutMs: 4_000,
};

const bothScopes =
  "openid https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events";

test("a finished sign-in yields the refresh token and the account it belongs to", async () => {
  const captured: string[] = [];
  mock.method(globalThis, "fetch", async (_input: string | URL | Request, init?: RequestInit) => {
    captured.push(z.string().parse(init?.body));
    return Response.json({
      access_token: "access-1",
      refresh_token: "refresh-1",
      expires_in: 3600,
      scope: bothScopes,
      id_token: idToken({ email: "clinic@example.com" }),
    });
  });
  const grant = await exchangeGoogleCode(exchange);
  assert.deepEqual(grant, {
    ok: true,
    value: { refreshToken: "refresh-1", account: "clinic@example.com" },
  });
  assert.match(captured[0] ?? "", /code_verifier=verifier-1/);
});

test("a sign-in without the calendar permissions is refused", async () => {
  mock.method(globalThis, "fetch", async () =>
    Response.json({ access_token: "a", refresh_token: "r", scope: "openid email" }),
  );
  const grant = await exchangeGoogleCode(exchange);
  assert.match(grant.ok ? "" : grant.error.message, /leave both calendar permissions ticked/);
});
