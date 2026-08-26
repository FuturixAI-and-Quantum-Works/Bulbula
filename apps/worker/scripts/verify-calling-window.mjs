/**
 * Checks the calling window against UTC instants worked out by hand.
 *
 * The unit tests assert this too, but they and the implementation were written
 * together — so they agree with each other by construction, and a shared
 * misunderstanding of an offset would pass both. These instants are derived
 * independently: New York is UTC-5 in January and UTC-4 in July, Kolkata is UTC+5:30
 * year-round, so a 9-21 local window opens at 14:00Z, 13:00Z, and 03:30Z respectively.
 *
 * The pair that matters most is 13:30Z in January versus July. The same instant is
 * outside the window in winter and inside it in summer, which is the whole reason this
 * cannot be a fixed offset — and calling outside the window is a legal problem rather
 * than a preference.
 */
import { isWithinCallingWindow } from "../src/scheduling/calling-window.ts";

const NEW_YORK = { startHour: 9, endHour: 21, timezone: "America/New_York" };
const KOLKATA = { startHour: 9, endHour: 21, timezone: "Asia/Kolkata" };

const cases = [
  { label: "NY Jan 13:59Z = 08:59 local", at: "2026-01-15T13:59:00Z", window: NEW_YORK, expect: false },
  { label: "NY Jan 14:00Z = 09:00 local", at: "2026-01-15T14:00:00Z", window: NEW_YORK, expect: true },
  { label: "NY Jul 12:59Z = 08:59 local", at: "2026-07-15T12:59:00Z", window: NEW_YORK, expect: false },
  { label: "NY Jul 13:00Z = 09:00 local", at: "2026-07-15T13:00:00Z", window: NEW_YORK, expect: true },
  // The DST pair: one instant, two answers.
  { label: "NY 13:30Z in January (08:30 local)", at: "2026-01-15T13:30:00Z", window: NEW_YORK, expect: false },
  { label: "NY 13:30Z in July (09:30 local)", at: "2026-07-15T13:30:00Z", window: NEW_YORK, expect: true },
  // The half-hour offset, which a naive hour-based implementation gets wrong.
  { label: "Kolkata 03:29Z = 08:59 local", at: "2026-06-15T03:29:00Z", window: KOLKATA, expect: false },
  { label: "Kolkata 03:30Z = 09:00 local", at: "2026-06-15T03:30:00Z", window: KOLKATA, expect: true },
  // The inclusive end hour: 21:59 local is permitted, 22:00 is not.
  { label: "NY Jul 01:59Z = 21:59 local", at: "2026-07-16T01:59:00Z", window: NEW_YORK, expect: true },
  { label: "NY Jul 02:00Z = 22:00 local", at: "2026-07-16T02:00:00Z", window: NEW_YORK, expect: false },
];

let failures = 0;
for (const testCase of cases) {
  const actual = isWithinCallingWindow(testCase.window, new Date(testCase.at));
  const ok = actual === testCase.expect;
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"}  ${testCase.label} -> ${actual} (expected ${testCase.expect})`);
}

console.log(failures === 0 ? "\nverify:calling-window ok" : `\n${failures} mismatch(es)`);
process.exit(failures === 0 ? 0 : 1);
