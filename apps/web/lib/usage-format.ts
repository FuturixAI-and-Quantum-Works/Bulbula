/**
 * How the Usage page words a quantity.
 *
 * Pure, so the rounding rules are tested rather than found in a screenshot. Every
 * figure is a count of something the engine measured: minutes, calls, tokens or
 * characters.
 */

/** Whole minutes from seconds, rounded. */
export function wholeMinutes(seconds: number): number {
  return Math.round(Math.max(seconds, 0) / 60);
}

/**
 * A large count at a glance: "11.6 M", "412 k", "980".
 *
 * Tokens and characters run to millions, where "11,640,203" hides the order of
 * magnitude the reader came for. Two significant decimals under ten million, one over,
 * and plain digits under a thousand.
 */
export function formatCompactCount(value: number): string {
  const safe = Math.max(Math.round(value), 0);
  if (safe < 1_000) return String(safe);
  // Below the point where rounding to whole thousands would read "1000 k".
  if (safe < 999_500) {
    const thousands = safe / 1_000;
    return `${thousands < 100 ? thousands.toFixed(1).replace(/\.0$/, "") : Math.round(thousands)} k`;
  }
  const millions = safe / 1_000_000;
  return `${millions < 10 ? millions.toFixed(2) : millions.toFixed(1)} M`;
}

/**
 * The window a page is showing, from two `YYYY-MM-DD` days: "1 Oct to 31 Oct 2026".
 *
 * The year is said once, at the end, when both days share it, and on each day when they do
 * not. Read in UTC, since the days are UTC days.
 */
export function formatUsageDates(fromDay: string, toDay: string): string {
  const sameYear = fromDay.slice(0, 4) === toDay.slice(0, 4);
  return `${formatDay(fromDay, !sameYear)} to ${formatDay(toDay, true)}`;
}

/** One `YYYY-MM-DD` day as "1 Oct", or "1 Oct 2026" with the year. */
function formatDay(isoDay: string, withYear: boolean): string {
  const format = withYear ? DAY_WITH_YEAR : DAY_ONLY;
  return format.format(new Date(`${isoDay}T00:00:00Z`));
}

const DAY_ONLY = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});

const DAY_WITH_YEAR = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** A share of a total as a whole percentage, zero when there is no total. */
export function shareOf(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 100);
}

/** A share as the fraction a meter fills to, clamped to the track. */
export function shareFraction(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(Math.max(part / total, 0), 1);
}
