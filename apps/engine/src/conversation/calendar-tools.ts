import type { JsonValue } from "@voxai/core";
import { z } from "zod";

/**
 * Turning the calendar tools' arguments and results into what a model can use on a call.
 *
 * Pure, so the read-out and the checks on a booking are tested without a provider.
 */

/** The longest range one availability check covers. A caller rarely means more. */
export const MAX_AVAILABILITY_DAYS = 14;

/** The most free times read to the model, which offers the caller two or three of them. */
const MAX_TIMES = 12;

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Today's date in a time zone, as YYYY-MM-DD. */
export function todayIn(timeZone: string, now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
}

function addDays(date: string, days: number): string {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * The date range to check, from the model's arguments: today if it gave no start or one in
 * the past, a week from the start if it gave no end, and never more than two weeks.
 */
/** A range of days, both ends inclusive, as YYYY-MM-DD in the agent's time zone. */
export type DateRange = { readonly fromDate: string; readonly toDate: string };

export function availabilityRange(
  args: Readonly<Record<string, JsonValue>>,
  timeZone: string,
  now: Date,
): DateRange {
  const today = todayIn(timeZone, now);
  const from = dateSchema.safeParse(args["from_date"]);
  const fromDate = from.success && from.data >= today ? from.data : today;
  const to = dateSchema.safeParse(args["to_date"]);
  const latest = addDays(fromDate, MAX_AVAILABILITY_DAYS - 1);
  const toDate =
    to.success && to.data >= fromDate
      ? to.data > latest
        ? latest
        : to.data
      : addDays(fromDate, 6);
  return { fromDate, toDate };
}

/** A start time as a caller hears it, such as "Thu 30 Oct, 10:00 am". */
export function spokenTime(start: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(start));
}

/**
 * Free times as the model reads them: each as the caller would hear it, followed by the
 * exact value to book it with. Capped, because the model offers two or three and reads
 * every one before it can speak.
 */
export function availabilityText(
  starts: readonly string[],
  timeZone: string,
  range: DateRange,
): string {
  if (starts.length === 0) {
    return `No free times between ${range.fromDate} and ${range.toDate}. Offer to check other dates.`;
  }
  const lines = starts
    .slice(0, MAX_TIMES)
    .map((start) => `${spokenTime(start, timeZone)} (book with start=${start})`);
  const more = starts.length > MAX_TIMES ? `\n…and ${starts.length - MAX_TIMES} more.` : "";
  return `Free times, in ${timeZone}:\n${lines.join("\n")}${more}\nOffer the caller two or three of these.`;
}

const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * A phone number as E.164, or undefined when it cannot be one.
 *
 * Models and carriers both drop the "+": the first booking call passed "8766315644", and
 * Vobiz reports callers as "918766315644". A number without a country code is taken as
 * Indian (+91) when it is ten digits starting 6 to 9, alone or after a trunk 0 or 91,
 * which is how every Indian mobile number is written. Anything else without a "+" is
 * dropped rather than guessed at.
 */
export function normalizePhone(raw: string | null | undefined): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  const compact = raw.replace(/[\s().-]/g, "").replace(/^00/, "+");
  if (E164.test(compact)) return compact;
  const indian = /^(?:0|91)?([6-9]\d{9})$/.exec(compact);
  return indian?.[1] === undefined ? undefined : `+91${indian[1]}`;
}

const bookingArgumentsSchema = z.object({
  start: z.string().refine((value) => !Number.isNaN(Date.parse(value)), "not a valid time"),
  name: z.string().trim().min(1),
  // Optional, but one given and garbled is asked again rather than dropped: the caller
  // expects their confirmation to arrive.
  email: z
    .union([z.literal("").transform(() => undefined), z.string().trim().email()])
    .optional(),
  phone: z.string().transform(normalizePhone).optional().catch(undefined),
  notes: z.string().trim().max(500).optional().catch(undefined),
});

export type BookingArguments = z.infer<typeof bookingArgumentsSchema>;

/**
 * The model's booking arguments, or what is wrong with them, said so the model can ask
 * the caller again. A phone or notes that do not parse are dropped rather than failing the
 * booking: neither is needed to book. An empty email counts as none.
 */
export function parseBookingArguments(
  args: Readonly<Record<string, JsonValue>>,
  now: Date,
):
  | { readonly ok: true; readonly value: BookingArguments }
  | { readonly ok: false; readonly reason: string } {
  const parsed = bookingArgumentsSchema.safeParse(args);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return {
      ok: false,
      reason:
        field === "email"
          ? "the email address is not valid. Ask the caller to spell it again"
          : field === "name"
            ? "the caller's name is missing. Ask for it"
            : "the time is missing or not valid. Use a start value check_availability returned",
    };
  }
  if (Date.parse(parsed.data.start) <= now.getTime()) {
    return { ok: false, reason: "that time has already passed. Check availability again" };
  }
  return { ok: true, value: parsed.data };
}
