import { z } from "zod";
import { callStatusSchema, e164Schema, retryableCallStatuses } from "./call";

/**
 * Campaigns: calling a list of people with one agent.
 */

/**
 * When and whether to call someone back.
 *
 * The intervals are the part that matters. Retrying a no-answer two minutes later
 * reaches the same voicemail, and retrying a week later is a different
 * conversation. The defaults spread attempts across a day so the second call
 * lands at a genuinely different time of day from the first.
 */
export const retryConfigSchema = z.object({
  /** Attempts after the first. Zero disables retrying. */
  maxRetries: z.number().int().min(0).max(5).default(2),
  /**
   * Which outcomes are worth a second attempt. Defaults to the ones where nobody
   * heard the call: no answer, busy, and a dropped connection.
   *
   * `failed` is deliberately excluded from the default. It usually means a bad
   * number or a broken agent, and retrying spends carrier fees to fail the same
   * way again.
   */
  retryOn: z.array(callStatusSchema).default([...retryableCallStatuses]),
  /**
   * Minutes to wait before each successive attempt. The nth retry uses the nth
   * value, and the last value repeats if there are more retries than intervals.
   */
  intervalsMinutes: z.array(z.number().int().min(5).max(10_080)).min(1).default([45, 240]),
});

export type RetryConfig = z.infer<typeof retryConfigSchema>;

export const campaignStatuses = [
  /** Created, contacts may still be uploading. Not dialling. */
  "draft",
  /** Has a start time in the future. */
  "scheduled",
  /** Dialling now. */
  "running",
  /** Stopped by a user. Resumable, and keeps its progress. */
  "paused",
  /** Every contact reached a terminal state. */
  "completed",
  /** Stopped for good. Remaining contacts will not be called. */
  "aborted",
] as const;

export const campaignStatusSchema = z.enum(campaignStatuses);
export type CampaignStatus = z.infer<typeof campaignStatusSchema>;

export const contactStatuses = ["pending", "dialing", "done", "failed", "skipped"] as const;
export const contactStatusSchema = z.enum(contactStatuses);
export type ContactStatus = z.infer<typeof contactStatusSchema>;

/**
 * One row of an uploaded contact list.
 *
 * Every column other than the number becomes a prompt variable, which is what
 * makes a campaign personal rather than a form letter read aloud.
 */
export const campaignContactInputSchema = z.object({
  toNumber: e164Schema,
  variables: z.record(z.string(), z.string()).default({}),
  /**
   * The caller's own identifier for this row, so re-uploading a corrected list
   * does not call anyone twice.
   */
  referenceId: z.string().min(1).max(200).optional(),
});

export type CampaignContactInput = z.infer<typeof campaignContactInputSchema>;

// ------------------------------------------------------------------- the brief

/**
 * What a campaign is for and what it must find out, set by whoever creates it.
 *
 * The same agent can run a debt reminder one week and a feedback survey the next, so the
 * task lives on the campaign rather than in the agent's prompt. The engine adds it to the
 * agent's instructions on every call the campaign places, and after each call the worker
 * reads the transcript back against it: the fields become the call's collected data, and
 * one of the outcomes becomes its result.
 */

/** A name the analysis writes values under, and a CSV column header. */
const briefKeySchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]{0,39}$/,
    "Use lowercase letters, numbers and underscores, starting with a letter.",
  );

export const collectFieldTypes = [
  "text",
  "number",
  /** Money. Stored as a plain number, in whatever currency the campaign is about. */
  "amount",
  "yes_no",
  /** `YYYY-MM-DD`, with relative dates resolved against the day of the call. */
  "date",
  /** `HH:MM`, 24-hour. */
  "time",
  /** Exactly one of `options`. */
  "choice",
  "phone",
  "email",
] as const;

export type CollectFieldType = (typeof collectFieldTypes)[number];

export const collectFieldSchema = z
  .object({
    key: briefKeySchema,
    label: z.string().trim().min(1, "Give the field a name.").max(80),
    /**
     * What to find out, in the creator's words. The agent reads it to know what to ask,
     * and the analysis reads it to know what counts as an answer.
     */
    description: z.string().trim().max(500).default(""),
    type: z.enum(collectFieldTypes),
    /** Whether the agent should keep at it until it has an answer. */
    required: z.boolean().default(false),
    /** The allowed answers of a `choice` field. Ignored for every other type. */
    options: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  })
  .refine((field) => field.type !== "choice" || field.options.length >= 2, {
    message: "A choice needs at least two options.",
    path: ["options"],
  });

export type CollectField = z.infer<typeof collectFieldSchema>;

/**
 * One way a call can end, such as "Promised to pay" or "Wrong person".
 *
 * Named by the campaign's creator rather than fixed by us, because what counts as a
 * result differs completely between a debt reminder and a feedback survey. The analysis
 * picks one per call, and `isSuccess` is what the success rate counts.
 */
export const campaignOutcomeSchema = z.object({
  key: briefKeySchema,
  label: z.string().trim().min(1, "Give the outcome a name.").max(60),
  /** When to pick it, for the analysis. */
  description: z.string().trim().max(300).default(""),
  isSuccess: z.boolean().default(false),
});

export type CampaignOutcome = z.infer<typeof campaignOutcomeSchema>;

/** Whether every item in a list has a different key, for a refinement message. */
function hasUniqueKeys(items: readonly { readonly key: string }[]): boolean {
  return new Set(items.map((item) => item.key)).size === items.length;
}

export const campaignBriefSchema = z.object({
  /**
   * What the calls are for and how to go about them, such as "Remind the customer of
   * their overdue EMI and agree a date to pay". Added to the agent's own instructions,
   * with the contact's columns filled in where it names them as `{column}`.
   */
  goal: z.string().trim().max(4000).default(""),
  fields: z
    .array(collectFieldSchema)
    .max(30)
    .default([])
    .refine(hasUniqueKeys, "Two fields have the same key."),
  outcomes: z
    .array(campaignOutcomeSchema)
    .max(12)
    .default([])
    .refine(hasUniqueKeys, "Two outcomes have the same key."),
});

export type CampaignBrief = z.infer<typeof campaignBriefSchema>;

export const emptyCampaignBrief: CampaignBrief = { goal: "", fields: [], outcomes: [] };

/** Whether a brief asks the analysis for anything, so a call needs analysing at all. */
export function briefNeedsAnalysis(brief: CampaignBrief): boolean {
  return brief.fields.length > 0 || brief.outcomes.length > 0 || brief.goal !== "";
}

export const createCampaignSchema = z.object({
  agentId: z.string().uuid(),
  name: z.string().min(1).max(200),
  brief: campaignBriefSchema.default(emptyCampaignBrief),
  /** Numbers to dial from, rotated across contacts when several are given. */
  fromNumberIds: z.array(z.string().uuid()).max(50).default([]),
  /**
   * Calls in flight at once.
   *
   * The setting that decides whether a campaign works. Too high and the carrier
   * rate-limits or flags the traffic as spam, and the agent's own providers all
   * slow down together. Ten is a conservative start.
   */
  concurrency: z.number().int().min(1).max(100).default(10),
  retryConfig: retryConfigSchema.optional(),
  scheduledAt: z.coerce.date().optional(),
  /**
   * Who to call. May be empty only when the campaign calls a saved contact list instead,
   * which the code creating the campaign checks: a schema cannot see the other argument.
   */
  contacts: z.array(campaignContactInputSchema).max(150_000),
});

export type CreateCampaign = z.infer<typeof createCampaignSchema>;

/** Progress counts for the campaign page. */
export const campaignProgressSchema = z.object({
  total: z.number().int().min(0),
  pending: z.number().int().min(0),
  dialing: z.number().int().min(0),
  done: z.number().int().min(0),
  failed: z.number().int().min(0),
  skipped: z.number().int().min(0),
  /** Answered divided by attempted. The number a campaign is judged on. */
  connectRate: z.number().min(0).max(1),
});

export type CampaignProgress = z.infer<typeof campaignProgressSchema>;
