/**
 * Relative timestamps, rendered the same way everywhere.
 *
 * A shared helper rather than a per-page snippet because "2 hours ago" and
 * "2h ago" appearing on two screens of the same product reads as two products.
 *
 * `Intl.RelativeTimeFormat` rather than a hand-written ladder of if-statements: it
 * handles pluralisation and localisation, both of which a bespoke version gets
 * wrong for exactly one value ("1 days ago") and nobody notices until a customer
 * does.
 */

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/**
 * Thresholds in seconds, largest first, each with the unit to divide into.
 *
 * Ordered coarse-to-fine and read top-down, so the first unit whose threshold the
 * elapsed time clears is the one used. Weeks are deliberately absent: "3 weeks ago"
 * is less legible than "last month" for a call log, and months are where the eye
 * switches to caring about the date instead.
 */
const UNITS = [
  { unit: "year", seconds: 31_536_000 },
  { unit: "month", seconds: 2_592_000 },
  { unit: "day", seconds: 86_400 },
  { unit: "hour", seconds: 3600 },
  { unit: "minute", seconds: 60 },
] as const satisfies readonly { unit: Intl.RelativeTimeFormatUnit; seconds: number }[];

/**
 * A timestamp as "3 hours ago".
 *
 * Anything under a minute reads as "just now" rather than "45 seconds ago", because
 * on a list that refreshes, second-level precision changes on every render and
 * draws the eye to a number that does not matter.
 */
export function relativeTime(value: Date): string {
  const elapsedSeconds = (Date.now() - value.getTime()) / 1000;
  const magnitude = Math.abs(elapsedSeconds);

  if (magnitude < 60) {
    return "just now";
  }

  for (const { unit, seconds } of UNITS) {
    if (magnitude >= seconds) {
      // Negated because `RelativeTimeFormat` takes a signed offset from now, and a
      // past timestamp is a negative one.
      return relative.format(-Math.round(elapsedSeconds / seconds), unit);
    }
  }

  return "just now";
}

/**
 * The full timestamp, for a `title` attribute beside a relative one.
 *
 * The pair matters on this product: "2 days ago" is what someone scanning a list
 * wants, and the exact moment is what someone correlating a call with a customer
 * complaint needs. Showing only one of them fails one of those two people.
 */
export function absoluteTime(value: Date): string {
  return value.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}
