import type { CampaignOutcome, CollectField, CollectFieldType, JsonValue } from "@voxai/core";
import { z } from "zod";

/**
 * The campaign brief as the dashboard edits and shows it: what to collect, how a call can
 * end, and the collected values in the results.
 *
 * Pure and client-safe, so the builder and the results table format and name things the
 * same way, and so it can be tested without a browser.
 */

/** Each field type as the builder's type select names it. */
export const FIELD_TYPE_LABELS = {
  text: "Text",
  number: "Number",
  amount: "Amount of money",
  yes_no: "Yes or no",
  date: "Date",
  time: "Time",
  choice: "One of a list",
  phone: "Phone number",
  email: "Email address",
} satisfies Record<CollectFieldType, string>;

/**
 * A key for a new field or outcome from its label: `Payment date` becomes `payment_date`.
 *
 * Keys are what the analysis writes values under and what the CSV's columns are called,
 * so they are derived rather than typed, and suffixed when one is already taken. A label
 * with no usable letters, such as one in Devanagari, falls back to `field_1` and so on.
 */
export function keyFromLabel(label: string, taken: ReadonlySet<string>, prefix: string): string {
  const base =
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^(\d)/, "_$1")
      .replace(/^_/, `${prefix}_`)
      .slice(0, 36) || prefix;
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}_${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** A new, empty field for the builder, with a key nothing else has. */
export function newField(existing: readonly CollectField[]): CollectField {
  const taken = new Set(existing.map((field) => field.key));
  return {
    key: keyFromLabel("", taken, "field"),
    label: "",
    description: "",
    type: "text",
    required: false,
    options: [],
  };
}

/** A new, empty outcome for the builder, with a key nothing else has. */
export function newOutcome(existing: readonly CampaignOutcome[]): CampaignOutcome {
  const taken = new Set(existing.map((outcome) => outcome.key));
  return { key: keyFromLabel("", taken, "outcome"), label: "", description: "", isSuccess: false };
}

/**
 * A field renamed in the builder, with its key following the new label.
 *
 * The key follows the label until the campaign is created, which is the only time it can
 * change: after that it names a column in results that already exist.
 */
export function relabelField(
  fields: readonly CollectField[],
  index: number,
  label: string,
): readonly CollectField[] {
  const others = new Set(fields.filter((_, at) => at !== index).map((field) => field.key));
  return fields.map((field, at) =>
    at === index ? { ...field, label, key: keyFromLabel(label, others, "field") } : field,
  );
}

/** An outcome renamed in the builder; see `relabelField`. */
export function relabelOutcome(
  outcomes: readonly CampaignOutcome[],
  index: number,
  label: string,
): readonly CampaignOutcome[] {
  const others = new Set(outcomes.filter((_, at) => at !== index).map((outcome) => outcome.key));
  return outcomes.map((outcome, at) =>
    at === index ? { ...outcome, label, key: keyFromLabel(label, others, "outcome") } : outcome,
  );
}

/**
 * A collected value for a person to read: "Yes", "₹45,000", "30 Oct 2026".
 *
 * Empty for a value the call did not establish, so the table shows a gap rather than
 * "null". Amounts are shown with Indian grouping because that is who the product calls;
 * the CSV keeps the raw number.
 */
export function formatCollectedValue(field: CollectField, value: JsonValue | undefined): string {
  if (value === undefined || value === null) return "";
  // Parsed rather than trusted: the column is `jsonb`, and a value written before a
  // field's type changed may not be of the type it now has.
  switch (field.type) {
    case "yes_no": {
      const answer = z.boolean().safeParse(value);
      return answer.success ? (answer.data ? "Yes" : "No") : "";
    }
    case "amount": {
      const amount = z.number().safeParse(value);
      return amount.success
        ? new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(amount.data)
        : "";
    }
    case "number": {
      const number = z.number().safeParse(value);
      return number.success ? new Intl.NumberFormat("en-IN").format(number.data) : "";
    }
    case "date": {
      const day = z.string().date().safeParse(value);
      return day.success
        ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(
            new Date(`${day.data}T00:00:00Z`),
          )
        : "";
    }
    default: {
      const text = z.string().safeParse(value);
      return text.success ? text.data : JSON.stringify(value);
    }
  }
}

/** How many of a campaign's latest calls ended one way, as the database counts them. */
export type OutcomeCount = {
  /** The outcome key the analysis picked, or null. */
  readonly outcome: string | null;
  /** Whether the analysis has run on these calls yet. */
  readonly analyzed: boolean;
  readonly total: number;
};

export type OutcomeTally = {
  /** One row per outcome the campaign defined, in its order, with zeros kept. */
  readonly rows: readonly {
    readonly key: string;
    readonly label: string;
    readonly isSuccess: boolean;
    readonly total: number;
  }[];
  /** Analysed calls the analysis could not sort into any outcome. */
  readonly unsorted: number;
  /** Calls that ended and are still waiting for their analysis. */
  readonly pending: number;
  /** Analysed calls in total, the denominator of the success rate. */
  readonly analyzed: number;
  /** Successful outcomes over analysed calls, or null before any call is analysed. */
  readonly successRate: number | null;
};

/**
 * The campaign's outcomes with how many contacts' latest calls reached each.
 *
 * Counted over each contact's latest call rather than every call, so a contact retried
 * three times counts once, with the result that stands.
 */
export function tallyOutcomes(
  outcomes: readonly CampaignOutcome[],
  counts: readonly OutcomeCount[],
): OutcomeTally {
  const byKey = new Map<string, number>();
  let unsorted = 0;
  let pending = 0;
  for (const count of counts) {
    if (!count.analyzed) {
      pending += count.total;
    } else if (
      count.outcome === null ||
      !outcomes.some((outcome) => outcome.key === count.outcome)
    ) {
      unsorted += count.total;
    } else {
      byKey.set(count.outcome, (byKey.get(count.outcome) ?? 0) + count.total);
    }
  }

  const rows = outcomes.map((outcome) => ({
    key: outcome.key,
    label: outcome.label,
    isSuccess: outcome.isSuccess,
    total: byKey.get(outcome.key) ?? 0,
  }));
  const analyzed = rows.reduce((sum, row) => sum + row.total, 0) + unsorted;
  const successes = rows.filter((row) => row.isSuccess).reduce((sum, row) => sum + row.total, 0);
  return {
    rows,
    unsorted,
    pending,
    analyzed,
    successRate: analyzed === 0 ? null : successes / analyzed,
  };
}

/**
 * One CSV cell, quoted when it must be.
 *
 * A cell starting with `=`, `+`, `-` or `@` is prefixed with an apostrophe, because a
 * spreadsheet runs it as a formula and a caller's words should never execute on the
 * machine of whoever opens the export.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@]/.test(value) && !/^[+-]?\d/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
