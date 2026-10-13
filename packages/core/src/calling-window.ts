import { appError, err, ok, type Result } from "./result";
import type { CallGuardrails } from "./agent-config";

/**
 * Whether it is a legal hour to call someone, in *their* local time.
 *
 * `callGuardrailsSchema` says it plainly: calling outside the recipient's window is
 * a legal problem in most jurisdictions, not a preference. So this module answers
 * one question — may we dial this person right now — and answers it from the
 * recipient's zone rather than ours, the workspace's, or the server's.
 *
 * ## Why this lives in `@voxai/core`
 *
 * Three runtimes need the same answer. The worker applies it before dialling, the
 * scheduler applies it when pushing a retry forward, and the dashboard has to
 * *explain* it: a campaign showing 14 contacts "waiting" with no reason is the
 * surface that generates support tickets, while "outside the window until 09:00 in
 * Asia/Kolkata" is self-explanatory. A second copy of this logic in the web app
 * would be a second copy that could disagree with the one that actually gates the
 * call, and the disagreement would show up as a UI that confidently states the
 * wrong hour.
 *
 * Nothing here touches Node, the DOM, React, or the database — only `Intl`, which
 * is ECMA-402 and present in all three runtimes.
 *
 * ## Why this uses `Intl` and not arithmetic on a UTC offset
 *
 * The naive implementation stores an offset per contact and adds it to the UTC
 * hour. That is correct for about eight months of the year in any zone that
 * observes daylight saving, and silently wrong for the rest: an offset captured in
 * January is an hour off from March to November, so a 9pm window becomes a 10pm
 * call. `Intl.DateTimeFormat` resolves the zone against the IANA database at the
 * specific instant, which is the only way to get the offset that was actually in
 * force then.
 *
 * ## Why a local *hour* rather than a local time range
 *
 * The window is defined in whole hours, and asking for the wall-clock hour at an
 * instant is a total function — every UTC instant has exactly one local hour in
 * every zone. Constructing a local *datetime* is not: on a spring-forward day
 * 02:30 does not exist, and on a fall-back day 01:30 happens twice. Any
 * implementation that builds "today at `callStartHour` in the recipient's zone" has
 * to answer what that means on those two days a year, and every answer is wrong for
 * some zone. Mapping instant to hour avoids the question entirely, which is why
 * `isWithinCallingWindow` takes a `Date` and never produces one.
 */

/**
 * A window that does not wrap midnight, which is what the guardrail schema's
 * `min(0).max(23)` bounds permit but do not enforce.
 */
export type CallingWindow = {
  /** Earliest local hour, inclusive. */
  readonly startHour: number;
  /**
   * Latest local hour, inclusive as an hour: a window ending at 21 permits a call
   * placed at 21:59 local.
   *
   * Inclusive because that is what the field reads like to the person configuring
   * it — "call between 9 and 21" does not mean stop at 20:59 — and because the
   * regulatory limits it encodes (the US TCPA's 8pm, for instance) are expressed as
   * "not after 9pm", meaning the 21st hour is allowed and the 22nd is not.
   */
  readonly endHour: number;
  /** IANA zone the hours are read in. */
  readonly timezone: string;
};

/**
 * The recipient's local hour at an instant, 0-23.
 *
 * `hourCycle: "h23"` rather than the locale's default, because `en-US` formats
 * midnight as `24` under `hour12: false` on some ICU versions, and a window check
 * comparing against 24 admits calls it should refuse.
 */
function localHour(timezone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    hour: "2-digit",
  }).formatToParts(at);

  const hour = parts.find((part) => part.type === "hour");
  if (hour === undefined) {
    // Unreachable with `hour: "2-digit"` requested; treated as a bug rather than a
    // recoverable condition, because guessing an hour here would place a call.
    throw new Error("Intl.DateTimeFormat returned no hour part.");
  }
  return Number.parseInt(hour.value, 10);
}

/**
 * Whether a string is a zone this runtime can resolve.
 *
 * A contact's timezone arrives from a CSV column, so it can be anything. An
 * unresolvable zone makes `Intl` throw a `RangeError`, and a throw on the dialling
 * path would abort a whole campaign batch over one bad row.
 */
export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date());
    return true;
  } catch {
    // The only failure `Intl` reports here is an unknown or malformed zone, and
    // the answer to both is the same: not usable.
    return false;
  }
}

/**
 * Resolves the window to apply to one contact.
 *
 * Precedence is contact zone, then the guardrail's `fallbackTimezone`, then UTC.
 * An unresolvable contact zone falls back rather than failing, because the
 * fallback is by definition a zone the workspace chose for exactly this case —
 * but an unresolvable *fallback* is a configuration error worth reporting, since
 * silently substituting UTC would widen a customer's window without telling them.
 */
export function resolveCallingWindow(params: {
  readonly guardrails: CallGuardrails;
  /** The contact's own IANA zone, when the uploaded list carried one. */
  readonly contactTimezone?: string | null;
}): Result<CallingWindow> {
  const { guardrails } = params;

  if (guardrails.callStartHour > guardrails.callEndHour) {
    // The schema bounds each hour to 0-23 but cannot express the relation between
    // them, so a window like 21-9 passes validation and reaches here. Refused
    // rather than interpreted as wrapping midnight: a wrapping window is a
    // plausible thing to want, and guessing that is what the user meant would mean
    // dialling people at 3am on the strength of a guess.
    return err(
      appError(
        "invalid_input",
        `Calling window ${guardrails.callStartHour}-${guardrails.callEndHour} ends before it starts. A window may not span midnight.`,
        {
          details: {
            callStartHour: guardrails.callStartHour,
            callEndHour: guardrails.callEndHour,
          },
          retryable: false,
        },
      ),
    );
  }

  const contactZone = params.contactTimezone ?? undefined;
  if (contactZone !== undefined && contactZone !== "" && isValidTimezone(contactZone)) {
    return ok({
      startHour: guardrails.callStartHour,
      endHour: guardrails.callEndHour,
      timezone: contactZone,
    });
  }

  if (!isValidTimezone(guardrails.fallbackTimezone)) {
    return err(
      appError(
        "invalid_input",
        `The agent's fallback timezone "${guardrails.fallbackTimezone}" is not a recognised IANA zone. Set a valid zone in the agent's call guardrails.`,
        { details: { fallbackTimezone: guardrails.fallbackTimezone }, retryable: false },
      ),
    );
  }

  return ok({
    startHour: guardrails.callStartHour,
    endHour: guardrails.callEndHour,
    timezone: guardrails.fallbackTimezone,
  });
}

/**
 * Whether `at` falls inside the window, read in the window's own zone.
 *
 * Both bounds inclusive by hour, per the note on `CallingWindow.endHour`.
 */
export function isWithinCallingWindow(window: CallingWindow, at: Date): boolean {
  const hour = localHour(window.timezone, at);
  return hour >= window.startHour && hour <= window.endHour;
}

/**
 * The window decision for one contact, as a single call.
 *
 * The dialling path's entry point. Returns `false` rather than an error when a
 * contact is merely out of hours, because that is an ordinary "not yet" — the
 * contact stays pending and the next tick reconsiders it. An `Err` here means the
 * configuration itself cannot be applied.
 */
export function mayCallNow(params: {
  readonly guardrails: CallGuardrails;
  readonly contactTimezone?: string | null;
  readonly at: Date;
}): Result<boolean> {
  // A disabled guardrail is an explicit opt-out — a callback the recipient asked
  // for — so it short-circuits before the zone is even resolved. Checked here
  // rather than in `resolveCallingWindow` so a caller that wants the window itself
  // still gets one.
  if (!params.guardrails.enabled) {
    return ok(true);
  }

  const window = resolveCallingWindow({
    guardrails: params.guardrails,
    contactTimezone: params.contactTimezone ?? null,
  });
  if (!window.ok) return window;

  return ok(isWithinCallingWindow(window.value, params.at));
}

/**
 * Milliseconds until the window next opens, from `from`.
 *
 * Used to set `nextAttemptAt` on a contact that is out of hours, so the scheduler
 * skips it cheaply instead of re-evaluating every contact in every campaign on
 * every five-minute tick.
 *
 * Deliberately a coarse probe rather than a computed boundary: it steps forward an
 * hour at a time and asks the same `isWithinCallingWindow` the dialling path asks.
 * A computed boundary would need to construct a local datetime, which is the
 * operation with no correct answer on the two DST days a year (see this module's
 * header). Stepping is at most 24 cheap `Intl` calls and cannot disagree with the
 * predicate that actually gates the call.
 *
 * The returned instant is therefore accurate to the hour and always lands *inside*
 * the window rather than before it, which is the safe direction to round: a call
 * delayed to 09:xx is legal, one placed at 08:59 is not.
 */
export function millisecondsUntilWindowOpens(window: CallingWindow, from: Date): number {
  if (isWithinCallingWindow(window, from)) return 0;

  const hourMs = 3_600_000;
  // 25 rather than 24, so a fall-back day — which has 25 local hours — cannot end
  // the search one hour short of the window opening.
  for (let step = 1; step <= 25; step += 1) {
    const candidate = new Date(from.getTime() + step * hourMs);
    if (isWithinCallingWindow(window, candidate)) {
      return step * hourMs;
    }
  }

  // Unreachable for any non-empty window, since every zone passes through every
  // local hour within 25 hours. A window that is somehow never open is reported as
  // a full day's wait rather than as an infinite one, so the contact is
  // reconsidered tomorrow instead of being stranded.
  return 24 * hourMs;
}

/**
 * Header names a contact's timezone may arrive under, in precedence order.
 *
 * Several spellings because this is a column heading a customer typed or a CRM
 * exported. `campaign_contact` has **no timezone column** — a real gap, given that
 * the calling window is a legal constraint measured in the recipient's local time —
 * so the zone has to come out of the `variables` JSON where the CSV's other columns
 * land.
 */
const TIMEZONE_KEYS = ["timezone", "timeZone", "tz", "time_zone"] as const;

/**
 * The recipient's timezone for one contact, read from its uploaded columns.
 *
 * Returns `null` rather than a default, which keeps the fallback decision in
 * `resolveCallingWindow` — the function that knows what a missing zone means. A
 * default here would quietly substitute one, and the caller could no longer tell a
 * contact that specified UTC from one that specified nothing.
 */
export function contactTimezone(variables: Readonly<Record<string, string>>): string | null {
  for (const key of TIMEZONE_KEYS) {
    const value = variables[key];
    if (value !== undefined && value.trim() !== "") return value.trim();
  }
  return null;
}

/**
 * The window's opening hour as a wall-clock string, for a surface that has to
 * explain a wait rather than merely enforce it.
 *
 * Zero-padded and 24-hour, matching how the hours are configured. Not localised to
 * the *reader*, deliberately: the number that matters is the hour in the
 * recipient's zone, and rendering it in the operator's own locale is how "09:00"
 * becomes "9:00 AM" for a window nobody set in twelve-hour time.
 */
export function formatWindowHour(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}
