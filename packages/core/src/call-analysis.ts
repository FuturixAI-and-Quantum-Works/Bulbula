import { z } from "zod";
import type { CampaignBrief, CollectField } from "./campaign";
import { jsonValueSchema, type JsonValue } from "./tool";

/**
 * Reading a finished call back against its campaign's brief.
 *
 * The worker asks a model to fill in the brief's fields from the transcript and pick an
 * outcome. The model's reply is untrusted text, so everything it says passes through here
 * before it is stored: a field gets a value of its own type or null, an outcome is one the
 * campaign defined or null, and nothing else survives. A result table that sometimes holds
 * "next Tuesday" in a date column, or an outcome nobody defined, is worse than a gap.
 */

/** A value the analysis stores for one field. */
export type CollectedValue = string | number | boolean;

/** What one call's analysis stored. */
export type CallAnalysis = {
  /** By field key. Null where the call did not establish the answer. */
  readonly data: Readonly<Record<string, CollectedValue | null>>;
  /** One of the campaign's outcome keys, or null when none fits. */
  readonly outcome: string | null;
  /** A sentence or two on how the call went, for the results table. */
  readonly summary: string;
};

const MAX_TEXT = 500;
const MAX_SUMMARY = 1_000;

const YES = ["yes", "true", "y", "haan", "हाँ", "हां"] as const;
const NO = ["no", "false", "n", "nahi", "नहीं"] as const;

/** A scalar the model wrote, as text, for a field that is text-like. */
const scalarText = z
  .union([z.string(), z.number(), z.boolean()])
  .transform((value) => String(value).trim());

/**
 * What each field type accepts, as a schema that turns a model's value into the stored
 * one or fails.
 *
 * Lenient about form and strict about meaning: "45,000" is a number and "yes" is true, but
 * a date that is not a real calendar date, or a choice that is not one of the options,
 * fails rather than being guessed at.
 */
const answerSchemas = {
  text: scalarText.pipe(z.string().min(1)).transform((text) => text.slice(0, MAX_TEXT)),

  number: z.union([
    z.number().finite(),
    z
      .string()
      // Thousands separators and a currency sign or code are how people and models write
      // amounts; neither changes the number.
      .transform((text) => text.replace(/[,\s₹$€£]|rs\.?|inr/gi, ""))
      .pipe(z.string().regex(/^-?\d+(\.\d+)?$/))
      .transform(Number),
  ]),

  yesNo: z.union([
    z.boolean(),
    z
      .string()
      .transform((text) => text.trim().toLowerCase())
      .pipe(z.enum([...YES, ...NO]))
      .transform((answer) => YES.some((yes) => yes === answer)),
  ]),

  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    // Round-tripped, so 2026-02-30 is refused rather than read as 2 March.
    .refine((day) => {
      const date = new Date(`${day}T00:00:00Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day;
    }),

  time: z
    .string()
    .trim()
    .regex(/^\d{1,2}:\d{2}$/)
    .transform((time) => time.split(":").map(Number))
    .refine(([hours = 0, minutes = 0]) => hours <= 23 && minutes <= 59)
    .transform(
      ([hours = 0, minutes = 0]) =>
        `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
    ),

  phone: scalarText
    .transform((text) => text.replace(/[^\d+]/g, ""))
    .refine((digits) => digits.replace(/\D/g, "").length >= 7),

  email: z.string().trim().toLowerCase().pipe(z.string().email()),
};

/** The schema for one field, built per field for a choice, whose options are its own. */
function answerSchemaFor(field: CollectField): z.ZodType<CollectedValue, JsonValue> {
  switch (field.type) {
    case "text":
      return answerSchemas.text;
    case "number":
    case "amount":
      return answerSchemas.number;
    case "yes_no":
      return answerSchemas.yesNo;
    case "date":
      return answerSchemas.date;
    case "time":
      return answerSchemas.time;
    case "phone":
      return answerSchemas.phone;
    case "email":
      return answerSchemas.email;
    case "choice":
      return z
        .string()
        .transform((answer) => {
          const wanted = answer.trim().toLowerCase();
          return field.options.find((option) => option.toLowerCase() === wanted);
        })
        .pipe(z.string());
  }
}

/** A model's value for one field, as that field's type, or null when it is not one. */
export function coerceCollectedValue(
  field: CollectField,
  raw: JsonValue | undefined,
): CollectedValue | null {
  if (raw === undefined || raw === null) return null;
  const parsed = answerSchemaFor(field).safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const jsonObjectSchema = z.record(z.string(), jsonValueSchema);

/**
 * The JSON object in a model's reply.
 *
 * Models wrap JSON in a code fence or a sentence of preamble often enough that requiring a
 * bare object would fail a fair share of calls. The outermost braces are taken instead.
 */
export function extractJsonObject(reply: string): Record<string, JsonValue> | null {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let json: unknown;
  try {
    json = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return null;
  }
  const parsed = jsonObjectSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** The shape asked of the model, every part optional so a partial answer is kept. */
const analysisReplySchema = z.object({
  data: jsonObjectSchema.catch({}),
  outcome: z.string().trim().nullable().catch(null),
  summary: z.string().trim().catch(""),
});

/**
 * A model's reply, checked against the brief. Null when there is no JSON object in it at
 * all, which is worth a retry; anything else is kept as far as it is valid.
 */
export function parseAnalysisReply(reply: string, brief: CampaignBrief): CallAnalysis | null {
  const json = extractJsonObject(reply);
  if (json === null) return null;
  const answer = analysisReplySchema.parse({
    data: json["data"],
    outcome: json["outcome"],
    summary: json["summary"],
  });

  const data: Record<string, CollectedValue | null> = {};
  for (const field of brief.fields) {
    data[field.key] = coerceCollectedValue(field, answer.data[field.key]);
  }

  return {
    data,
    outcome: brief.outcomes.find((candidate) => candidate.key === answer.outcome)?.key ?? null,
    summary: answer.summary.slice(0, MAX_SUMMARY),
  };
}
