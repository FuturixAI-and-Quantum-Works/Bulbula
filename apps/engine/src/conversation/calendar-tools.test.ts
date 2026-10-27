import assert from "node:assert/strict";
import { test } from "node:test";
import {
  availabilityRange,
  availabilityText,
  normalizePhone,
  parseBookingArguments,
  spokenTime,
  todayIn,
} from "./calendar-tools.js";

const now = new Date("2026-10-25T20:00:00Z"); // 26 Oct, 01:30 in Kolkata

test("a phone number becomes E.164, with +91 for an Indian number written without it", () => {
  const cases: readonly (readonly [string | null, string | undefined])[] = [
    ["+918766315644", "+918766315644"],
    ["8766315644", "+918766315644"],
    ["918766315644", "+918766315644"],
    ["08766315644", "+918766315644"],
    ["+91 87663-15644", "+918766315644"],
    ["0044 20 7946 0958", "+442079460958"],
    ["+14155550199", "+14155550199"],
    // Ten digits that are no Indian mobile, and a short code: dropped, not guessed at.
    ["4155550199", undefined],
    ["98765", undefined],
    [null, undefined],
  ];
  for (const [raw, expected] of cases) assert.equal(normalizePhone(raw), expected, String(raw));
});

test("today is the calendar's own date, not UTC's", () => {
  assert.equal(todayIn("Asia/Kolkata", now), "2026-10-26");
  assert.equal(todayIn("UTC", now), "2026-10-25");
});

test("a range defaults to a week from today, and is capped at two weeks", () => {
  assert.deepEqual(availabilityRange({}, "Asia/Kolkata", now), {
    fromDate: "2026-10-26",
    toDate: "2026-11-01",
  });
  assert.deepEqual(
    availabilityRange({ from_date: "2026-10-28", to_date: "2026-12-31" }, "Asia/Kolkata", now),
    { fromDate: "2026-10-28", toDate: "2026-11-10" },
  );
  // A start in the past, or not a date at all, means today.
  assert.equal(
    availabilityRange({ from_date: "2026-01-01" }, "Asia/Kolkata", now).fromDate,
    "2026-10-26",
  );
  assert.equal(
    availabilityRange({ from_date: "Thursday" }, "Asia/Kolkata", now).fromDate,
    "2026-10-26",
  );
});

test("free times read as the caller hears them, with the exact value to book", () => {
  const text = availabilityText(["2026-10-30T04:30:00Z", "2026-10-30T05:00:00Z"], "Asia/Kolkata", {
    fromDate: "2026-10-30",
    toDate: "2026-10-30",
  });
  assert.match(text, /Fri, 30 Oct, 10:00 am \(book with start=2026-10-30T04:30:00Z\)/);
  assert.match(text, /Offer the caller two or three/);
  assert.match(
    availabilityText([], "Asia/Kolkata", { fromDate: "2026-10-30", toDate: "2026-11-05" }),
    /No free times between 2026-10-30 and 2026-11-05/,
  );
  assert.equal(spokenTime("2026-10-30T04:30:00Z", "Asia/Kolkata"), "Fri, 30 Oct, 10:00 am");
});

test("a booking needs no email, and an empty one counts as none", () => {
  for (const args of [
    { start: "2026-10-30T04:30:00Z", name: "Ravi", phone: "+918766315644" },
    { start: "2026-10-30T04:30:00Z", name: "Ravi", phone: "+918766315644", email: "" },
  ]) {
    const parsed = parseBookingArguments(args, now);
    assert.ok(parsed.ok);
    assert.equal(parsed.value.email, undefined);
    assert.equal(parsed.value.phone, "+918766315644");
  }
});

test("a booking needs a future time, a name and a valid email if any; a bad phone is dropped", () => {
  const ok = parseBookingArguments(
    { start: "2026-10-30T04:30:00Z", name: "Priya", email: "priya@example.com", phone: "98765" },
    now,
  );
  assert.ok(ok.ok);
  assert.equal(ok.value.phone, undefined);

  const badEmail = parseBookingArguments(
    { start: "2026-10-30T04:30:00Z", name: "Priya", email: "priya at example" },
    now,
  );
  assert.match(badEmail.ok ? "" : badEmail.reason, /spell it again/);

  const past = parseBookingArguments(
    { start: "2026-10-01T04:30:00Z", name: "Priya", email: "priya@example.com" },
    now,
  );
  assert.match(past.ok ? "" : past.reason, /already passed/);
});
