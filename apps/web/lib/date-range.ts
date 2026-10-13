/**
 * The date presets on the call filter bar, resolved to a start instant.
 *
 * Presets are stored in the URL by name (`range=7d`) rather than as dates. A date
 * baked into a bookmark goes stale the next day, whereas "the last 7 days" stays true,
 * and a shared link should mean what its sender saw.
 *
 * They resolve in the workspace's timezone, never the server's or the browser's:
 * "today" for a workspace in Kolkata begins at a different instant than "today" on a
 * UTC host, and a call placed at 00:30 local would otherwise land on the wrong side.
 */

export const callRanges = ["today", "7d", "30d"] as const;
export type CallRange = (typeof callRanges)[number];

/** How many local days back each preset reaches, counting today. */
const DAYS_BACK = {
  today: 0,
  "7d": 6,
  "30d": 29,
} as const satisfies Record<CallRange, number>;

/** A zone's offset from UTC at an instant, in milliseconds. East of UTC is positive. */
function zoneOffsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);

  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");

  const asUtc = Date.UTC(
    read("year"),
    read("month") - 1,
    read("day"),
    read("hour"),
    read("minute"),
    read("second"),
  );
  // Whole seconds only, which is what the formatter gives; drop the sub-second part
  // of `at` so the difference is a clean offset.
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * Midnight at the start of a preset's first day, in the given zone.
 *
 * Computed by finding the local calendar day, then converting its midnight back to an
 * instant. The offset is read twice: once at a guess and once at the corrected
 * instant, so a day that contains a daylight-saving change still lands on midnight.
 */
export function rangeStart(range: CallRange, now: Date, timeZone: string): Date {
  const localNow = new Date(now.getTime() + zoneOffsetMs(now, timeZone));
  const localMidnight = Date.UTC(
    localNow.getUTCFullYear(),
    localNow.getUTCMonth(),
    localNow.getUTCDate() - DAYS_BACK[range],
  );

  const guess = new Date(localMidnight - zoneOffsetMs(new Date(localMidnight), timeZone));
  return new Date(localMidnight - zoneOffsetMs(guess, timeZone));
}
