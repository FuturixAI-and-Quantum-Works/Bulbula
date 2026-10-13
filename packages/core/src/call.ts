import { z } from "zod";
import { telephonyProviderIdSchema } from "./provider-registry";
import { jsonValueSchema } from "./tool";

/**
 * Calls: their lifecycle, how they ended, and what they cost.
 */

// ------------------------------------------------------------------- status

/**
 * Where a call is in its lifecycle.
 *
 * The first four are ours and the rest come from the carrier, which matters when
 * reading them: `queued` means our worker has it, `initiated` means the carrier
 * accepted it. A call sitting in `queued` is our problem; one stuck in
 * `initiated` is the carrier's.
 */
export const callStatuses = [
  /** Accepted and waiting for its scheduled time. */
  "scheduled",
  /** Handed to the dispatcher, not yet sent to the carrier. */
  "queued",
  /** The carrier accepted it and is dialling. */
  "initiated",
  /** The callee's phone is ringing. */
  "ringing",
  /** Answered. Audio is flowing and the agent is talking. */
  "in_progress",
  /** Ended normally, by either party or by the agent. */
  "completed",
  /** Rang out with no answer. */
  "no_answer",
  /** The line was busy. */
  "busy",
  /** The callee rejected the call. */
  "rejected",
  /**
   * The media stream dropped while the call was still up. Distinct from
   * `completed` because the transcript is truncated and the recording may be
   * incomplete, which changes how the call should be reported.
   */
  "disconnected",
  /** Never placed, or failed at the carrier. `errorMessage` says why. */
  "failed",
  /** Stopped by a user or by a campaign being aborted. */
  "canceled",
] as const;

export const callStatusSchema = z.enum(callStatuses);
export type CallStatus = z.infer<typeof callStatusSchema>;

/** Statuses that will not change again. The worker stops polling at these. */
export const terminalCallStatuses = [
  "completed",
  "no_answer",
  "busy",
  "rejected",
  "disconnected",
  "failed",
  "canceled",
] as const satisfies readonly CallStatus[];

/**
 * Terminal statuses as a Set, for a membership test that does not need a widening
 * assertion. `Set<CallStatus>` accepts any `CallStatus` argument, where
 * `readonly ["completed", ...]` would only accept its own literal members.
 */
const terminalStatusSet: ReadonlySet<CallStatus> = new Set(terminalCallStatuses);

export function isTerminalStatus(status: CallStatus): boolean {
  return terminalStatusSet.has(status);
}

/**
 * Statuses worth retrying on a campaign.
 *
 * `failed` is deliberately absent: it usually means a bad number or a
 * misconfigured agent, and retrying burns carrier fees on something that will
 * fail again the same way.
 */
export const retryableCallStatuses = [
  "no_answer",
  "busy",
  "disconnected",
] as const satisfies readonly CallStatus[];

export const callDirections = ["inbound", "outbound", "web"] as const;
export const callDirectionSchema = z.enum(callDirections);
export type CallDirection = z.infer<typeof callDirectionSchema>;

// ------------------------------------------------------------------- hangup

/**
 * Who or what ended the call, and why.
 *
 * The most-read field in the product. "The agent hung up on 40% of calls" and
 * "callers hung up on 40% of calls" are the same duration and opposite problems,
 * and only this field separates them.
 */
export const hangupReasons = [
  /** The caller hung up. */
  "caller_hangup",
  /** The model decided the conversation was finished. */
  "agent_completed",
  /** Silence exceeded `hangupAfterSilenceSec`. */
  "silence_timeout",
  /** The call hit `maxDurationSec`. */
  "max_duration",
  /** An answering machine was detected. */
  "voicemail_detected",
  /** Handed to a human or another number. */
  "transferred",
  /** A user or an API call stopped it. */
  "stopped_by_user",
  /** A provider failed mid-call and the agent could not continue. */
  "provider_failure",
  /** The media stream dropped. */
  "network_failure",
  /** The workspace ran out of credit mid-call. */
  "balance_exhausted",
  /** Nothing in the log said why. Worth investigating rather than ignoring. */
  "unknown",
] as const;

export const hangupReasonSchema = z.enum(hangupReasons);
export type HangupReason = z.infer<typeof hangupReasonSchema>;

// --------------------------------------------------------------------- money

/**
 * Money as integer micro-dollars: 1,000,000 = $1.
 *
 * Never a float. A single call costs fractions of a cent per provider, and
 * summing thousands of IEEE 754 values drifts in a way that turns an invoice into
 * an argument. Micro-dollars keep six decimal places of a dollar in exact
 * integer arithmetic, which covers the smallest per-token price any provider
 * charges.
 *
 * Stored as bigint in Postgres for the same reason.
 */
export const microDollarsSchema = z.number().int().min(0);
export type MicroDollars = number;

/** One dollar, in micro-dollars. */
export const MICRO_PER_DOLLAR = 1_000_000;

/** Formats micro-dollars for display, defaulting to cent precision. */
export function formatMicroDollars(micro: MicroDollars, fractionDigits = 2): string {
  return `$${(micro / MICRO_PER_DOLLAR).toFixed(fractionDigits)}`;
}

/**
 * What a call cost, split by what incurred it.
 *
 * Kept separate rather than summed because the parts have different units under
 * the hood (transcription per second, generation per token, speech per character,
 * carrier per minute), and a user debugging an expensive agent needs to see which
 * one dominates. Usually it is speech synthesis, which surprises people.
 */
export const costBreakdownSchema = z.object({
  transcriber: microDollarsSchema.default(0),
  llm: microDollarsSchema.default(0),
  synthesizer: microDollarsSchema.default(0),
  telephony: microDollarsSchema.default(0),
  /** Our own per-minute fee. */
  platform: microDollarsSchema.default(0),
});

export type CostBreakdown = z.infer<typeof costBreakdownSchema>;

export function totalCost(breakdown: CostBreakdown): MicroDollars {
  return (
    breakdown.transcriber +
    breakdown.llm +
    breakdown.synthesizer +
    breakdown.telephony +
    breakdown.platform
  );
}

// ----------------------------------------------------------------- telephony

export const telephonyMetadataSchema = z.object({
  provider: telephonyProviderIdSchema,
  /** The carrier's own call id. The only way to correlate with their dashboard. */
  providerCallId: z.string().max(200).optional(),
  /** E.164, or `null` for a browser call, which has no number on either end. */
  fromNumber: z.string().max(20).nullable(),
  toNumber: z.string().max(20).nullable(),
  /** Billable duration: answer to hangup. Zero for a call never answered. */
  durationSec: z.number().int().min(0).default(0),
  /**
   * Dial to answer. Long values on a campaign usually mean the numbers are cold
   * rather than that the carrier is slow.
   */
  ringDurationSec: z.number().int().min(0).optional(),
  recordingUrl: z.string().url().optional(),
  /** The carrier's own hangup code, kept verbatim for support tickets. */
  providerHangupCode: z.string().max(50).optional(),
});

export type TelephonyMetadata = z.infer<typeof telephonyMetadataSchema>;

// ---------------------------------------------------------------- the record

export const callRecordSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  agentId: z.string().uuid(),
  /**
   * The exact agent version this call ran. Pinned at start, so a call already in
   * progress is unaffected by an edit and a historical call can be explained by
   * the config it actually used.
   */
  agentVersion: z.number().int().min(1),
  /** Set when the call came from a campaign. */
  batchId: z.string().uuid().nullable(),
  direction: callDirectionSchema,
  status: callStatusSchema,
  telephony: telephonyMetadataSchema,
  cost: costBreakdownSchema,
  hangupReason: hangupReasonSchema.nullable(),
  /** Present when `status` is `failed`. Written for a user, not a log. */
  errorMessage: z.string().max(2000).nullable(),
  /**
   * Variables substituted into the prompt for this call, such as the recipient's
   * name. Also what a campaign row contributes.
   */
  variables: z.record(z.string(), z.string()).default({}),
  /** Structured fields pulled from the conversation after it ended. */
  extractedData: z.record(z.string(), jsonValueSchema).nullable(),
  /** One-paragraph summary, generated after the call. */
  summary: z.string().max(4000).nullable(),
  scheduledAt: z.coerce.date().nullable(),
  startedAt: z.coerce.date().nullable(),
  endedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type CallRecord = z.infer<typeof callRecordSchema>;

// -------------------------------------------------------------- placing calls

/**
 * E.164: a plus sign and 8 to 15 digits.
 *
 * Enforced at the edge rather than normalised, because guessing a country code
 * for a bare national number is how a call ends up in the wrong country. A user
 * who typed the wrong format should be told.
 */
export const e164Schema = z
  .string()
  .regex(/^\+[1-9]\d{7,14}$/, "Use full international format, for example +14155551234.");

export const placeCallRequestSchema = z.object({
  agentId: z.string().uuid(),
  toNumber: e164Schema,
  /**
   * Which of our numbers to call from. Omit to use the agent's default, which is
   * the usual case.
   */
  fromNumber: e164Schema.optional(),
  /** Prompt variables for this call. */
  variables: z.record(z.string(), z.string()).default({}),
  /** Place the call later. Must be in the future. */
  scheduledAt: z.coerce.date().optional(),
  /** Ignore the agent's calling-hours window. For a requested callback. */
  bypassGuardrails: z.boolean().default(false),
  /**
   * Caller-supplied idempotency key. A retried request with the same key returns
   * the original call rather than dialling the recipient twice, which is the kind
   * of bug that gets an account reported.
   */
  idempotencyKey: z.string().min(8).max(200).optional(),
});

export type PlaceCallRequest = z.infer<typeof placeCallRequestSchema>;

/**
 * The engine's internal `POST /calls` request, which the worker sends and the engine parses.
 *
 * One schema for both sides, because they drifted when each kept its own: the worker sent the
 * workspace in a header the engine never read, and every campaign call failed with a 400.
 * Narrower than `placeCallRequestSchema`, with only the fields the engine acts on, so a
 * sender cannot set one (`bypassGuardrails`, `scheduledAt`) that is then silently ignored.
 */
export const engineCallRequestSchema = placeCallRequestSchema
  .pick({ agentId: true, toNumber: true, fromNumber: true, variables: true, idempotencyKey: true })
  .extend({
    workspaceId: z.string().uuid(),
    /** The campaign this call belongs to. Campaign progress counts calls by it. */
    batchId: z.string().uuid().optional(),
  });

/** What a sender builds. `variables` may be omitted, which the engine reads as none. */
export type EngineCallRequest = z.input<typeof engineCallRequestSchema>;

export const engineCallResponseSchema = z.object({
  callId: z.string().uuid(),
  /** True when the idempotency key matched an existing call, so nothing was dialled. */
  reused: z.boolean(),
});

export type EngineCallResponse = z.infer<typeof engineCallResponseSchema>;

// -------------------------------------------------------------------- filters

export const callFilterSchema = z.object({
  agentId: z.string().uuid().optional(),
  batchId: z.string().uuid().optional(),
  status: z.array(callStatusSchema).optional(),
  direction: callDirectionSchema.optional(),
  hangupReason: z.array(hangupReasonSchema).optional(),
  /** Inclusive lower bound on `createdAt`. */
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  /** Matches a phone number, an agent name, or transcript text. */
  search: z.string().max(200).optional(),
  /**
   * Cursor pagination rather than offset. Call history is append-heavy and
   * ordered by time, so an offset page shifts under the reader as new calls
   * arrive and rows get skipped or repeated.
   */
  cursor: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(100).default(25),
});

export type CallFilter = z.infer<typeof callFilterSchema>;
