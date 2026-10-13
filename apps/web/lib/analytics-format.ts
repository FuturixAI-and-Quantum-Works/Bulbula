/**
 * How the analytics page words a change and a long duration.
 *
 * Pure, so the awkward cases (a near-zero baseline, a rounding tie) are tested rather
 * than discovered in a screenshot.
 */

export type ChangeDirection = "up" | "down" | "flat";

export type Change = {
  /** What the chip says: "+12%", "-8%", "×4.2", "New", "No change". */
  readonly label: string;
  readonly direction: ChangeDirection;
};

/** From this multiple up, a percentage stops being readable and a multiplier takes over. */
const MULTIPLIER_FROM = 10;

/** Past this a multiplier is no more informative than "a lot", and reads as a typo. */
const MULTIPLIER_CAP = 100;

/**
 * A change between two periods, worded so a tiny baseline cannot produce nonsense.
 *
 * 1 call before and 44 now is not "+4300%", which reads as an error. It is "×44". Zero
 * before and anything now is "New", since there is nothing to divide by and inventing
 * "+100%" or an infinity is a number someone will screenshot. Both periods empty is
 * null: there is no change to report.
 */
export function describeChange(current: number, previous: number): Change | null {
  if (previous <= 0) {
    return current > 0 ? { label: "New", direction: "up" } : null;
  }

  const ratio = current / previous;
  if (ratio >= MULTIPLIER_FROM) {
    const capped = ratio >= MULTIPLIER_CAP;
    return { label: capped ? `×${MULTIPLIER_CAP}+` : `×${Math.round(ratio)}`, direction: "up" };
  }

  const percent = Math.round((ratio - 1) * 100);
  if (percent === 0) return { label: "No change", direction: "flat" };
  return percent > 0
    ? { label: `+${percent}%`, direction: "up" }
    : { label: `${percent}%`, direction: "down" };
}

/**
 * A change in a rate, in percentage points.
 *
 * A rate moving from 66% to 69% is "+3 pts". "+4.5%" would be ambiguous between a
 * relative and an absolute change, and for a rate the absolute one is what anyone means.
 */
export function describePointChange(
  current: number | null,
  previous: number | null,
): Change | null {
  if (current === null || previous === null) return null;
  const points = Math.round((current - previous) * 100);
  if (points === 0) return { label: "No change", direction: "flat" };
  return points > 0
    ? { label: `+${points} pts`, direction: "up" }
    : { label: `${points} pts`, direction: "down" };
}

/** How often the scheduler runs, from the cron schedule in `render.yaml`: every five minutes. */
export const ROLLUP_INTERVAL_MINUTES = 5;

/**
 * When the scheduler next fires, which is when today's rollup is next rewritten.
 *
 * The cron runs on the five-minute marks of the hour, so the next run is the next such
 * mark strictly after `now`. The rollup job itself takes a moment more, which the page
 * words as "by about" rather than promising the exact minute.
 */
export function nextRollupTick(now: Date): Date {
  const interval = ROLLUP_INTERVAL_MINUTES * 60_000;
  return new Date((Math.floor(now.getTime() / interval) + 1) * interval);
}

/**
 * A day for a chart, always read on the UTC day the rollup buckets by.
 *
 * Not the workspace's zone: a UTC midnight formatted in a zone west of UTC is the
 * previous evening, which would label every bar a day early.
 */
export function formatChartDay(date: Date, style: "short" | "long"): string {
  const options: Intl.DateTimeFormatOptions = { timeZone: "UTC", day: "numeric", month: "short" };
  if (style === "long") options.weekday = "short";
  return new Intl.DateTimeFormat("en-GB", options).format(date);
}

/**
 * A long duration at a glance: "4m 12s", "2h 05m", "34h 57m".
 *
 * `formatDuration` gives a clock reading, right for one call and unreadable for a
 * month of talk time, where "34:57:37" does not say whether it is hours or minutes.
 */
export function formatTotalTime(totalSeconds: number): string {
  const safe = Math.max(Math.round(totalSeconds), 0);
  if (safe < 60) return `${safe}s`;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (hours === 0) {
    const seconds = safe % 60;
    return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
  }
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

/** The same, for a y axis label, where every character counts: "45m", "2h", "2h 30m". */
export function formatAxisTime(totalSeconds: number): string {
  const safe = Math.max(Math.round(totalSeconds), 0);
  if (safe === 0) return "0";
  if (safe < 60) return `${safe}s`;
  // Rounded to whole minutes before splitting, so 3599s is "1h" and never "60m".
  const wholeMinutes = Math.round(safe / 60);
  const hours = Math.floor(wholeMinutes / 60);
  const minutes = wholeMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}
