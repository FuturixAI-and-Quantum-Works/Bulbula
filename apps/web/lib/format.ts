/**
 * Formatting for the values a call surface shows.
 *
 * Every function here takes the workspace's timezone or a raw integer and returns
 * a string. None of them touch the DOM, so a server component can format and hand
 * the result to a client component as a plain string — which is the point. A date
 * formatted in the browser is formatted in the *browser's* zone, and a call
 * timeline read in the wrong zone is worse than no timeline: "the agent called at
 * 3am" is a compliance question, and it is only true in one zone.
 */

/**
 * A timestamp in the workspace's zone, as a date and a time.
 *
 * `Intl.DateTimeFormat` with an explicit `timeZone` rather than any
 * `toLocaleString` default, because the default is the *host's* zone: on Render
 * that is UTC, on a developer's laptop it is wherever they are, and neither is
 * the customer's. `workspace.timezone` is the only correct answer and it is
 * already loaded by `requireWorkspace`.
 */
export function formatDateTime(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(at);
}

/**
 * The same instant, split so a dense table can put the time above the date.
 *
 * Two fields rather than one string, because a call list is scanned by time
 * within today and by date across weeks, and one line reading
 * "26 Aug 2026, 14:32" makes both harder than either alone.
 */
export function formatDateTimeParts(at: Date, timeZone: string) {
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(at);

  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
  }).format(at);

  // Inferred rather than annotated. An explicit anonymous return type would discard
  // the evidence the compiler already has about these two fields, which is what
  // `anti-slop/no-known-value-widening` objects to.
  return { time, date } as const;
}

/**
 * A moment on one line without the year: "31 Oct, 14:27".
 *
 * For a table's "When" column, where every row is recent enough that the year is noise
 * and the exact clock time is what someone matching a call to a complaint reads.
 */
export function formatShortDateTime(at: Date, timeZone: string): string {
  const { date, time } = formatDateTimeParts(at, timeZone);
  return `${date}, ${time}`;
}

/**
 * A wall-clock slot as typed into a date and a time field: "2 Nov, 16:00".
 *
 * Takes the two field values as they are (`YYYY-MM-DD` and `HH:MM`) and does no time zone
 * arithmetic, because the slot is read in the workspace's zone and never converted here.
 * Null when either is empty or the date is not a real one.
 */
export function formatLocalSlot(date: string, time: string): string | null {
  if (date === "" || time === "") return null;
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return null;
  const label = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
  }).format(day);
  return `${label}, ${time}`;
}

/**
 * A language code by its English name: "hi" becomes "Hindi", and a regional tag such as
 * "hi-IN" is read as its language. The code itself when the runtime has no name for it.
 */
export function languageName(code: string): string {
  const language = code.split("-")[0] ?? code;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(language) ?? code;
  } catch {
    return code;
  }
}

/** A day, for a chart axis: "26 Aug". */
export function formatDayLabel(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
  }).format(at);
}

/** A day as an ISO date in the workspace's zone, for a stable chart key. */
export function formatIsoDay(at: Date, timeZone: string): string {
  // `en-CA` yields `YYYY-MM-DD`, which sorts lexicographically. Building the
  // string from `toISOString` instead would be the UTC day, which is a different
  // day for a workspace east of UTC for several hours every night.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/**
 * A call's length as a clock reading: "3:42", or "1:02:18" past an hour.
 *
 * Minutes and seconds rather than "222 seconds", because a call is a duration
 * someone experienced and nobody thinks in raw seconds past about ninety of them.
 */
export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(Math.trunc(totalSeconds), 0);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * A duration spelled out, for an accessible name.
 *
 * "3:42" is read as a number or a time of day by most screen readers, so
 * anywhere the clock form is the only label it needs this beside it. Same
 * reasoning as `WaveformScrubber`'s `aria-valuetext`.
 */
export function spokenDuration(totalSeconds: number): string {
  const safe = Math.max(Math.round(totalSeconds), 0);
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  const minutePart = minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const secondPart = seconds === 1 ? "1 second" : `${seconds} seconds`;
  if (minutes === 0) return secondPart;
  if (seconds === 0) return minutePart;
  return `${minutePart} ${secondPart}`;
}

/**
 * A position within a recording, as `mm:ss`, for a transcript turn's timestamp.
 *
 * Offsets from the start of the call rather than wall-clock times, because a
 * transcript is read against the recording: "00:19" is a place you can scrub to,
 * where "14:32:19" is not.
 */
export function formatOffset(milliseconds: number): string {
  return formatDuration(Math.round(Math.max(milliseconds, 0) / 1000));
}

/**
 * A latency in milliseconds, switching to seconds once it stops being a
 * millisecond figure anyone reads as one.
 *
 * The threshold is 1000 rather than higher: past a second, a caller has noticed
 * the silence, and "1.4s" says that where "1400ms" reads as just another number
 * in a column of them.
 */
export function formatLatency(milliseconds: number): string {
  const safe = Math.max(Math.round(milliseconds), 0);
  if (safe < 1000) return `${safe}ms`;
  return `${(safe / 1000).toFixed(1)}s`;
}

/** `formatLatency` as its digits and its unit, for a figure that sets the unit small. */
export function splitLatency(milliseconds: number): { value: string; unit: "ms" | "s" } {
  const text = formatLatency(milliseconds);
  return text.endsWith("ms")
    ? { value: text.slice(0, -2), unit: "ms" }
    : { value: text.slice(0, -1), unit: "s" };
}

/**
 * A phone number, spaced for reading rather than for dialling.
 *
 * E.164 is stored, and a fourteen-digit unbroken string is genuinely hard to
 * compare against another one down the column, which is what someone scanning a
 * call list is doing. Grouped from the right, so a number of any length keeps its
 * subscriber digits together.
 *
 * Deliberately not a full libphonenumber-style national format. That needs a
 * per-country rule set, and getting it half right — formatting a UK number as a
 * US one — is worse than the plain grouping, because it implies a precision that
 * is not there.
 */
export function formatPhoneNumber(number: string | null): string | null {
  if (number === null) return null;
  const trimmed = number.trim();
  if (trimmed === "") return null;

  const hasPlus = trimmed.startsWith("+");
  const digits = hasPlus ? trimmed.slice(1) : trimmed;
  // Anything that is not a bare run of digits is shown exactly as stored. A
  // number we cannot parse must not be silently reshaped.
  if (!/^\d+$/.test(digits)) return trimmed;

  // The two country codes most of this product's numbers carry get their own
  // national grouping, because the right-to-left default splits a +91 mobile as
  // "+919 845 012 345", which reads as a different country code.
  if (hasPlus) {
    const indian = /^91(\d{5})(\d{5})$/.exec(digits);
    if (indian !== null) return `+91 ${indian[1]} ${indian[2]}`;
    const northAmerican = /^1(\d{3})(\d{3})(\d{4})$/.exec(digits);
    if (northAmerican !== null) {
      return `+1 ${northAmerican[1]} ${northAmerican[2]} ${northAmerican[3]}`;
    }
  }

  const groups: string[] = [];
  for (let end = digits.length; end > 0; end -= 3) {
    groups.unshift(digits.slice(Math.max(end - 3, 0), end));
  }

  return `${hasPlus ? "+" : ""}${groups.join(" ")}`;
}

/** A percentage from a ratio, with no decimals. For an answer rate. */
export function formatPercent(fraction: number): string {
  if (!Number.isFinite(fraction)) return "—";
  return `${Math.round(fraction * 100)}%`;
}

/**
 * An integer with thousands separators, so a four-digit call count is legible.
 */
export function formatCount(value: number): string {
  return new Intl.NumberFormat("en-GB").format(value);
}
