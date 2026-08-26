import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { callGuardrailsSchema } from "@voxai/core";
import {
  isValidTimezone,
  isWithinCallingWindow,
  mayCallNow,
  millisecondsUntilWindowOpens,
  resolveCallingWindow,
  type CallingWindow,
} from "./calling-window";

/**
 * Tests for the calling window.
 *
 * These assert against **exact UTC instants**, not against relative offsets, because the
 * bug this module exists to prevent is arithmetic on a stale UTC offset — and a test
 * written in offsets would reproduce the same mistake and pass. Every expectation below
 * was derived from the IANA zone rules for the specific date, so a naive implementation
 * that adds a fixed offset fails the DST cases.
 */

/** A 9-21 window, which is the schema's default and the common configuration. */
const nineToNine = callGuardrailsSchema.parse({});

function windowIn(timezone: string, startHour = 9, endHour = 21): CallingWindow {
  return { startHour, endHour, timezone };
}

describe("isWithinCallingWindow, Asia/Kolkata", () => {
  // IST is UTC+5:30 year-round with no daylight saving, so the half-hour offset is the
  // interesting part: an implementation using whole-hour arithmetic is off by 30 minutes
  // and admits calls half an hour early.
  const kolkata = windowIn("Asia/Kolkata");

  it("is callable at the instant the window opens", () => {
    // 03:30Z is exactly 09:00 IST.
    assert.equal(isWithinCallingWindow(kolkata, new Date("2026-01-15T03:30:00Z")), true);
  });

  it("is not callable one minute before the window opens", () => {
    // 03:29Z is 08:59 IST. The half-hour offset is what makes this the real boundary;
    // a whole-hour implementation would place it inside the window.
    assert.equal(isWithinCallingWindow(kolkata, new Date("2026-01-15T03:29:00Z")), false);
  });

  it("is callable in the last minute of the closing hour", () => {
    // 16:29Z is 21:59 IST. The window's end is inclusive by hour, so 21:59 is legal.
    assert.equal(isWithinCallingWindow(kolkata, new Date("2026-01-15T16:29:00Z")), true);
  });

  it("is not callable once the closing hour has passed", () => {
    // 16:30Z is 22:00 IST.
    assert.equal(isWithinCallingWindow(kolkata, new Date("2026-01-15T16:30:00Z")), false);
  });

  it("is not callable in the middle of the Indian night", () => {
    // 20:00Z is 01:30 IST the next day. This is the case that catches a window check
    // run against UTC instead of the recipient's zone: 20:00 UTC is outside 9-21 too,
    // so it would pass for the wrong reason — but 22:00Z is 03:30 IST and *inside* a
    // UTC-evaluated window's complement, which the next assertion covers.
    assert.equal(isWithinCallingWindow(kolkata, new Date("2026-01-15T20:00:00Z")), false);
  });

  it("is not callable at an instant that would look legal in UTC", () => {
    // 09:00Z is 14:30 IST — legal. But 05:00Z is 10:30 IST, also legal, while 23:00Z is
    // 04:30 IST, which is not. A check that read the UTC hour would call 23:00Z illegal
    // for the right reason and 16:45Z (22:15 IST) legal for the wrong one.
    assert.equal(isWithinCallingWindow(kolkata, new Date("2026-01-15T16:45:00Z")), false);
    assert.equal(isWithinCallingWindow(kolkata, new Date("2026-01-15T05:00:00Z")), true);
  });
});

describe("isWithinCallingWindow, US daylight saving", () => {
  // The case that breaks naive implementations. New York is UTC-5 in winter and UTC-4 in
  // summer, so a single stored offset is wrong for roughly eight months of the year — and
  // wrong in the direction that places calls an hour outside the legal window.
  const newYork = windowIn("America/New_York");

  it("opens at 14:00Z in January, when the offset is -5", () => {
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-01-15T14:00:00Z")), true);
    // 13:59Z is 08:59 EST.
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-01-15T13:59:00Z")), false);
  });

  it("opens an hour earlier in July, when the offset is -4", () => {
    // The assertion a fixed-offset implementation fails. Having captured -5 in January,
    // it would compute 13:00Z as 08:00 local and refuse a call that is legally 09:00 EDT.
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-07-15T13:00:00Z")), true);
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-07-15T12:59:00Z")), false);
  });

  it("handles the spring-forward transition, where a local hour does not exist", () => {
    // 8 March 2026, 02:00 EST jumps to 03:00 EDT: local 02:xx never happens. An
    // implementation that builds "today at 02:00 in this zone" has no correct answer
    // here; asking for the hour at an instant always does.
    //
    // 06:59Z is 01:59 EST, still outside a 9-21 window.
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-03-08T06:59:00Z")), false);
    // 07:00Z is 03:00 EDT — the clock skipped 02:00 entirely.
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-03-08T07:00:00Z")), false);
    // 13:00Z is 09:00 EDT on the transition day, so the window opens an hour earlier in
    // UTC terms than it did the day before.
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-03-08T13:00:00Z")), true);
    // The day *before* the transition, 13:00Z was 08:00 EST and out of hours. Same UTC
    // instant, opposite answer, one day apart — which is exactly what a fixed offset
    // cannot express.
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-03-07T13:00:00Z")), false);
  });

  it("handles the fall-back transition, where a local hour happens twice", () => {
    // 1 November 2026, 02:00 EDT falls back to 01:00 EST: local 01:xx occurs twice, once
    // at 05:xxZ and again at 06:xxZ. Both are outside a 9-21 window, and neither throws
    // or double-counts.
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-11-01T05:30:00Z")), false);
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-11-01T06:30:00Z")), false);
    // 13:00Z is 08:00 EST after the change — out of hours, where the day before it was
    // 09:00 EDT and legal.
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-11-01T13:00:00Z")), false);
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-10-31T13:00:00Z")), true);
    // 14:00Z is 09:00 EST, so the window opens here instead.
    assert.equal(isWithinCallingWindow(newYork, new Date("2026-11-01T14:00:00Z")), true);
  });
});

describe("isWithinCallingWindow, other window shapes", () => {
  it("treats a single-hour window as that hour only", () => {
    const noonOnly = windowIn("UTC", 12, 12);
    assert.equal(isWithinCallingWindow(noonOnly, new Date("2026-01-15T12:00:00Z")), true);
    assert.equal(isWithinCallingWindow(noonOnly, new Date("2026-01-15T12:59:00Z")), true);
    assert.equal(isWithinCallingWindow(noonOnly, new Date("2026-01-15T13:00:00Z")), false);
    assert.equal(isWithinCallingWindow(noonOnly, new Date("2026-01-15T11:59:00Z")), false);
  });

  it("handles a window that includes midnight hour zero", () => {
    // 0-23 is every hour. Worth asserting because hour 0 is where an implementation that
    // formatted midnight as 24 would fail closed and refuse every call.
    const allDay = windowIn("UTC", 0, 23);
    assert.equal(isWithinCallingWindow(allDay, new Date("2026-01-15T00:00:00Z")), true);
    assert.equal(isWithinCallingWindow(allDay, new Date("2026-01-15T23:59:00Z")), true);
  });

  it("reads the hour in a zone ahead of UTC across the date line", () => {
    // Pacific/Kiritimati is UTC+14, so its local day is ahead of UTC's. 20:00Z on the
    // 14th is 10:00 on the 15th there — inside the window, on a different date.
    const kiritimati = windowIn("Pacific/Kiritimati");
    assert.equal(isWithinCallingWindow(kiritimati, new Date("2026-01-14T20:00:00Z")), true);
    // 00:00Z on the 15th is 14:00 the same day there, still inside.
    assert.equal(isWithinCallingWindow(kiritimati, new Date("2026-01-15T00:00:00Z")), true);
    // 12:00Z is 02:00 on the 16th — outside.
    assert.equal(isWithinCallingWindow(kiritimati, new Date("2026-01-15T12:00:00Z")), false);
  });
});

describe("isValidTimezone", () => {
  it("accepts real IANA zones", () => {
    assert.equal(isValidTimezone("Asia/Kolkata"), true);
    assert.equal(isValidTimezone("America/New_York"), true);
    assert.equal(isValidTimezone("UTC"), true);
  });

  it("rejects anything the runtime cannot resolve", () => {
    // A CSV column can contain anything. Each of these would make `Intl` throw a
    // `RangeError`, which on the dialling path would abort a whole batch over one row.
    assert.equal(isValidTimezone("Not/AZone"), false);
    assert.equal(isValidTimezone("EST5EDT7"), false);
    assert.equal(isValidTimezone(""), false);
    assert.equal(isValidTimezone("Mountain Time"), false);
  });
});

describe("resolveCallingWindow", () => {
  it("prefers the contact's own zone", () => {
    const resolved = resolveCallingWindow({
      guardrails: nineToNine,
      contactTimezone: "Asia/Kolkata",
    });
    assert.equal(resolved.ok, true);
    assert.equal(resolved.ok && resolved.value.timezone, "Asia/Kolkata");
  });

  it("falls back when the contact has no zone", () => {
    const guardrails = callGuardrailsSchema.parse({ fallbackTimezone: "Europe/Berlin" });
    const resolved = resolveCallingWindow({ guardrails, contactTimezone: null });
    assert.equal(resolved.ok && resolved.value.timezone, "Europe/Berlin");
  });

  it("falls back when the contact's zone is unusable rather than failing the contact", () => {
    // The fallback exists for exactly this case, so a typo in one CSV row must not stop
    // that row being called — it gets the workspace's chosen default instead.
    const guardrails = callGuardrailsSchema.parse({ fallbackTimezone: "Europe/Berlin" });
    const resolved = resolveCallingWindow({ guardrails, contactTimezone: "Mars/Olympus" });
    assert.equal(resolved.ok && resolved.value.timezone, "Europe/Berlin");
  });

  it("reports an unusable fallback rather than silently substituting UTC", () => {
    // Substituting UTC here would widen a customer's window without telling them, which
    // for a legal constraint is the wrong direction to fail.
    const guardrails = callGuardrailsSchema.parse({ fallbackTimezone: "Nowhere/Real" });
    const resolved = resolveCallingWindow({ guardrails, contactTimezone: null });
    assert.equal(resolved.ok, false);
    assert.equal(!resolved.ok && resolved.error.code, "invalid_input");
    assert.equal(!resolved.ok && resolved.error.retryable, false);
  });

  it("refuses a window that ends before it starts", () => {
    // The schema bounds each hour to 0-23 but cannot express the relation between them,
    // so 21-9 passes validation and reaches this function. Interpreting it as wrapping
    // midnight would mean dialling people at 3am on the strength of a guess.
    const guardrails = callGuardrailsSchema.parse({ callStartHour: 21, callEndHour: 9 });
    const resolved = resolveCallingWindow({ guardrails, contactTimezone: "UTC" });
    assert.equal(resolved.ok, false);
    assert.equal(!resolved.ok && resolved.error.code, "invalid_input");
  });
});

describe("mayCallNow", () => {
  it("permits any hour when guardrails are disabled", () => {
    // The explicit opt-out, for a callback the recipient asked for. 03:00 IST would
    // otherwise be firmly refused.
    const guardrails = callGuardrailsSchema.parse({ enabled: false });
    const allowed = mayCallNow({
      guardrails,
      contactTimezone: "Asia/Kolkata",
      at: new Date("2026-01-15T21:30:00Z"),
    });
    assert.equal(allowed.ok && allowed.value, true);
  });

  it("short-circuits a disabled guardrail before validating the zone", () => {
    // A disabled window means no zone is consulted, so an unusable fallback must not
    // block a call the user explicitly authorised.
    const guardrails = callGuardrailsSchema.parse({
      enabled: false,
      fallbackTimezone: "Nowhere/Real",
    });
    const allowed = mayCallNow({ guardrails, contactTimezone: null, at: new Date() });
    assert.equal(allowed.ok && allowed.value, true);
  });

  it("refuses an out-of-hours contact without erroring", () => {
    // Out of hours is an ordinary "not yet", not a failure: the contact stays pending and
    // a later tick reconsiders it.
    const allowed = mayCallNow({
      guardrails: nineToNine,
      contactTimezone: "Asia/Kolkata",
      at: new Date("2026-01-15T20:00:00Z"),
    });
    assert.equal(allowed.ok, true);
    assert.equal(allowed.ok && allowed.value, false);
  });

  it("errors only when the configuration itself cannot be applied", () => {
    const guardrails = callGuardrailsSchema.parse({ callStartHour: 22, callEndHour: 6 });
    const allowed = mayCallNow({ guardrails, contactTimezone: "UTC", at: new Date() });
    assert.equal(allowed.ok, false);
  });
});

describe("millisecondsUntilWindowOpens", () => {
  it("returns zero inside the window", () => {
    const kolkata = windowIn("Asia/Kolkata");
    assert.equal(millisecondsUntilWindowOpens(kolkata, new Date("2026-01-15T06:00:00Z")), 0);
  });

  it("lands inside the window rather than before it", () => {
    // The safe rounding direction: a call delayed to 09:xx is legal, one placed at 08:59
    // is not. 20:00Z is 01:30 IST, so the wait must reach 09:00 IST the same day.
    const kolkata = windowIn("Asia/Kolkata");
    const from = new Date("2026-01-15T20:00:00Z");
    const waitMs = millisecondsUntilWindowOpens(kolkata, from);
    const opensAt = new Date(from.getTime() + waitMs);

    assert.equal(isWithinCallingWindow(kolkata, opensAt), true);
    // 01:30 IST to 09:00 IST is between 7 and 8 hours; the probe is hour-granular so it
    // lands at 09:30 IST, which is 8 hours.
    assert.equal(waitMs, 8 * 3_600_000);
  });

  it("always produces an instant inside the window, across a DST transition", () => {
    // The spring-forward day loses an hour, so an hour-stepping probe could overshoot or
    // undershoot a computed boundary. The invariant that matters is not the exact
    // duration but that the answer is inside the window — asserted directly.
    const newYork = windowIn("America/New_York");
    for (const from of [
      new Date("2026-03-08T04:00:00Z"),
      new Date("2026-03-08T06:30:00Z"),
      new Date("2026-03-08T07:30:00Z"),
      new Date("2026-11-01T04:00:00Z"),
      new Date("2026-11-01T05:30:00Z"),
      new Date("2026-11-01T06:30:00Z"),
    ]) {
      const waitMs = millisecondsUntilWindowOpens(newYork, from);
      const opensAt = new Date(from.getTime() + waitMs);
      assert.equal(
        isWithinCallingWindow(newYork, opensAt),
        true,
        `expected an in-window instant when waiting from ${from.toISOString()}`,
      );
      // Never more than a day, or a contact would be stranded.
      assert.ok(waitMs <= 25 * 3_600_000, "wait should never exceed 25 hours");
    }
  });

  it("never returns a negative or absurd wait for a narrow window", () => {
    const narrow = windowIn("UTC", 12, 12);
    const waitMs = millisecondsUntilWindowOpens(narrow, new Date("2026-01-15T13:00:00Z"));
    assert.ok(waitMs > 0);
    assert.equal(
      isWithinCallingWindow(narrow, new Date(new Date("2026-01-15T13:00:00Z").getTime() + waitMs)),
      true,
    );
  });
});
