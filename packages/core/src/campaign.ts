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

export const createCampaignSchema = z.object({
  agentId: z.string().uuid(),
  name: z.string().min(1).max(200),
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
  contacts: z.array(campaignContactInputSchema).min(1).max(150_000),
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
  spentMicros: z.number().int().min(0),
});

export type CampaignProgress = z.infer<typeof campaignProgressSchema>;
