/**
 * The date range the analytics page is showing, read from the URL.
 *
 * ## One range, in the address
 *
 * `?range=7d|30d|90d` for a preset, or `?from=YYYY-MM-DD&to=YYYY-MM-DD` for a custom
 * window. Every panel on the page reads the same resolved range, so the KPI tiles, the
 * charts and the breakdowns cannot describe different windows, and a view can be
 * bookmarked or sent to a colleague. `from` and `to` are the names the Calls page
 * already uses for its date filter, which is what lets a chart bar link straight into
 * a filtered call list.
 *
 * ## Days are UTC days
 *
 * `daily_usage` buckets calls by UTC day (see `usage-rollup.ts`), so the range does too.
 * Reading it on a workspace-timezone boundary would put a different set of calls in
 * each bar than the rollup counted. The Calls page treats `from` and `to` as UTC days
 * as well, so a drill-through from a bar lands on the same calls the bar counted.
 *
 * Pure and free of any database import, so the page, the picker and the tests can all
 * use it.
 */

export const RANGE_PRESETS = [
  { id: "7d", days: 7, label: "Last 7 days" },
  { id: "30d", days: 30, label: "Last 30 days" },
  { id: "90d", days: 90, label: "Last 90 days" },
] as const;

export type RangePresetId = (typeof RANGE_PRESETS)[number]["id"];

export const DEFAULT_RANGE_PRESET: RangePresetId = "30d";

/** A year and a day. Past that a daily chart is a smear and the query scans a lot of calls. */
export const MAX_RANGE_DAYS = 366;

const DAY_MS = 86_400_000;

export type AnalyticsRange = {
  /** The preset in force, or null for a custom window. */
  readonly preset: RangePresetId | null;
  /** First day shown, at UTC midnight. */
  readonly start: Date;
  /** The day after the last one shown, at UTC midnight. Exclusive. */
  readonly end: Date;
  readonly days: number;
  /** The same number of days immediately before `start`, for the change figures. */
  readonly previousStart: Date;
  /** First and last day shown as `YYYY-MM-DD`, the form the Calls page filters on. */
  readonly fromDay: string;
  readonly toDay: string;
  /** True when the URL asked for a custom range that could not be used. */
  readonly rejectedCustom: boolean;
};

export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** A `YYYY-MM-DD` string as UTC midnight, or null when it is not a real calendar day. */
function parseDay(value: string | undefined): Date | null {
  if (value === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  // `2026-02-31` parses to a date in March; round-tripping catches it.
  return Number.isNaN(parsed.getTime()) || isoDay(parsed) !== value ? null : parsed;
}

function build(
  start: Date,
  endInclusive: Date,
  preset: RangePresetId | null,
  rejectedCustom: boolean,
): AnalyticsRange {
  const end = new Date(endInclusive.getTime() + DAY_MS);
  const days = Math.round((end.getTime() - start.getTime()) / DAY_MS);
  return {
    preset,
    start,
    end,
    days,
    previousStart: new Date(start.getTime() - days * DAY_MS),
    fromDay: isoDay(start),
    toDay: isoDay(endInclusive),
    rejectedCustom,
  };
}

function presetRange(id: RangePresetId, today: Date, rejectedCustom: boolean): AnalyticsRange {
  const preset = RANGE_PRESETS.find((candidate) => candidate.id === id) ?? RANGE_PRESETS[1];
  return build(
    new Date(today.getTime() - (preset.days - 1) * DAY_MS),
    today,
    preset.id,
    rejectedCustom,
  );
}

/**
 * The range for a request.
 *
 * Total: a stale or hand-edited query string loses the part that does not parse and
 * falls back to the default preset rather than failing the page. `rejectedCustom` lets
 * the page say so, because silently showing 30 days for a link that asked for March
 * would be a quiet lie.
 */
export function resolveRange(
  params: Readonly<Record<string, string | undefined>>,
  now: Date,
): AnalyticsRange {
  const today = startOfUtcDay(now);

  const presetId = RANGE_PRESETS.find((candidate) => candidate.id === params["range"])?.id;
  if (presetId !== undefined) return presetRange(presetId, today, false);

  const hasCustom = params["from"] !== undefined || params["to"] !== undefined;
  if (!hasCustom) return presetRange(DEFAULT_RANGE_PRESET, today, false);

  const from = parseDay(params["from"]);
  const requestedTo = parseDay(params["to"]);
  // An open end means "up to today", which is what someone typing only a start expects.
  const to = params["to"] === undefined ? today : requestedTo;
  if (from === null || to === null) return presetRange(DEFAULT_RANGE_PRESET, today, true);

  // A future end day has no calls in it. Clamping keeps the charts from ending in a
  // run of empty bars that look like an outage.
  const last = to.getTime() > today.getTime() ? today : to;
  if (from.getTime() > last.getTime()) return presetRange(DEFAULT_RANGE_PRESET, today, true);

  const span = Math.round((last.getTime() - from.getTime()) / DAY_MS) + 1;
  if (span > MAX_RANGE_DAYS) return presetRange(DEFAULT_RANGE_PRESET, today, true);

  return build(from, last, null, false);
}

/** Every day in the range as `YYYY-MM-DD`, oldest first. */
export function rangeDays(range: AnalyticsRange): string[] {
  return Array.from({ length: range.days }, (_, offset) =>
    isoDay(new Date(range.start.getTime() + offset * DAY_MS)),
  );
}

/** The query string for a range, in the form `resolveRange` reads. */
export function rangeQuery(range: AnalyticsRange): string {
  return range.preset === null
    ? `from=${range.fromDay}&to=${range.toDay}`
    : `range=${range.preset}`;
}
