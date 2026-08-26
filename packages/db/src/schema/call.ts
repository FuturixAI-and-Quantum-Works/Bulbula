import { relations, sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { CallDirection, CallStatus, HangupReason, JsonValue } from "@voxai/core";
import { agent } from "./agent";
import { workspace } from "./workspace";

/**
 * Calls and their transcripts. The largest tables in the product by a wide
 * margin, so the indexes here are chosen against the queries that actually run
 * rather than added per column.
 */

export const call = pgTable(
  "call",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),

    /**
     * Restrict rather than cascade. A call is the billing record and the audit
     * trail, so deleting an agent must not silently delete the evidence of what it
     * did. Agents are archived instead, which is why `agent.archivedAt` exists.
     */
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agent.id, { onDelete: "restrict" }),

    /** The exact config version this call ran, pinned at setup. */
    agentVersion: integer("agent_version").notNull(),

    /** Set when the call came from a campaign. */
    batchId: uuid("batch_id"),

    direction: text("direction").$type<CallDirection>().notNull(),
    status: text("status").$type<CallStatus>().notNull(),
    hangupReason: text("hangup_reason").$type<HangupReason>(),

    /** Written for a user rather than a log. Present when the call failed. */
    errorMessage: text("error_message"),

    // --- telephony -------------------------------------------------------
    telephonyProvider: text("telephony_provider").notNull(),
    /** The carrier's own id. The only way to correlate with their dashboard. */
    providerCallId: text("provider_call_id"),
    /** Null on a browser call, which has no number on either end. */
    fromNumber: text("from_number"),
    toNumber: text("to_number"),
    /** Answer to hangup. Zero for a call that was never answered. */
    durationSec: integer("duration_sec").notNull().default(0),
    /** Dial to answer. Long values across a campaign mean the list is cold. */
    ringDurationSec: integer("ring_duration_sec"),
    /**
     * The carrier's own URL for the recording, as they reported it.
     *
     * Time-limited: providers delete recordings after a retention window, and some
     * sign these URLs so they expire sooner than that. It is the input to the fetch,
     * never the thing the product serves.
     */
    recordingUrl: text("recording_url"),

    /**
     * Where our own copy lives in object storage, once the worker has fetched it.
     *
     * Null until then, and that is what makes the fetch idempotent: the worker writes
     * this key conditionally on it still being null, so a job delivered twice stores
     * one object and a restart mid-download leaves the call eligible rather than
     * finished. It is also the reconciliation query — a call with a `recordingUrl` and
     * no `recordingStorageKey` is work outstanding, which is how a recording survives
     * the queue losing its job.
     *
     * Deliberately not the same column as `recordingUrl`. Overwriting the provider's
     * URL with ours would erase the only evidence of where the audio came from, and
     * would make "have we fetched this yet?" unanswerable.
     */
    recordingStorageKey: text("recording_storage_key"),
    /** Size of the stored copy, for the storage bill and for a download's headers. */
    recordingBytes: bigint("recording_bytes", { mode: "number" }),

    /** The carrier's hangup code, kept verbatim for support tickets. */
    providerHangupCode: text("provider_hangup_code"),

    // --- money -----------------------------------------------------------
    //
    // Integer micro-dollars per provider, never a float. A single call costs
    // fractions of a cent from each of five services, and summing thousands of
    // IEEE 754 values drifts in a way that turns an invoice into an argument.
    // Kept split rather than totalled because the parts have different units
    // underneath, and a user debugging an expensive agent needs to see which one
    // dominates. It is usually synthesis, which surprises people.
    costTranscriberMicros: bigint("cost_transcriber_micros", { mode: "number" })
      .notNull()
      .default(0),
    costLlmMicros: bigint("cost_llm_micros", { mode: "number" }).notNull().default(0),
    costSynthesizerMicros: bigint("cost_synthesizer_micros", { mode: "number" })
      .notNull()
      .default(0),
    costTelephonyMicros: bigint("cost_telephony_micros", { mode: "number" }).notNull().default(0),
    costPlatformMicros: bigint("cost_platform_micros", { mode: "number" }).notNull().default(0),

    // --- content ---------------------------------------------------------
    /** Prompt variables for this call, such as the recipient's name. */
    variables: jsonb("variables").$type<Record<string, string>>().notNull().default({}),
    /** Structured fields pulled from the conversation after it ended. */
    extractedData: jsonb("extracted_data").$type<Record<string, JsonValue>>(),
    summary: text("summary"),
    /** Whether an answering machine was detected. */
    answeredByVoicemail: boolean("answered_by_voicemail").notNull().default(false),

    // --- conversation quality --------------------------------------------
    //
    // Denormalised onto the call rather than computed from turns on read. The
    // analytics page aggregates these across thousands of calls, and recomputing
    // them from the turn table each time would mean scanning every transcript in
    // the workspace.
    turnCount: integer("turn_count").notNull().default(0),
    userInterruptedAgent: integer("user_interrupted_agent").notNull().default(0),
    agentInterruptedUser: integer("agent_interrupted_user").notNull().default(0),
    /** Median and worst-case time from the caller finishing to the agent speaking. */
    medianResponseMs: integer("median_response_ms"),
    p95ResponseMs: integer("p95_response_ms"),
    /** Agent speech over caller speech. Above about 3 the agent is lecturing. */
    talkToListenRatio: real("talk_to_listen_ratio"),

    // --- idempotency -----------------------------------------------------
    /**
     * Caller-supplied key. A retried request with the same key returns the
     * original call rather than dialling the recipient twice, which is the kind of
     * bug that gets an account reported.
     */
    idempotencyKey: text("idempotency_key"),

    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    // The call history page: one workspace, newest first. Descending in the index
    // so the first page needs no sort at all.
    index("call_workspace_created_idx").on(table.workspaceId, table.createdAt.desc()),
    // Filtering that history by agent, which is the most common narrowing.
    index("call_agent_created_idx").on(table.agentId, table.createdAt.desc()),
    // The dispatcher: find work to do. Partial on the pending statuses, because a
    // full index here would cover millions of finished calls the query never
    // touches.
    index("call_dispatch_idx")
      .on(table.status, table.scheduledAt)
      .where(sql`${table.status} in ('scheduled', 'queued')`),
    // Campaign progress.
    index("call_batch_idx")
      .on(table.batchId)
      .where(sql`${table.batchId} is not null`),
    // Idempotency lookup. Unique per workspace rather than globally, so two
    // customers cannot collide on the same key.
    uniqueIndex("call_idempotency_key")
      .on(table.workspaceId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    // The recording reconciler: calls whose audio the worker has not stored yet.
    // Partial, and the predicate is the whole point — the set it covers is small and
    // empties as recordings are fetched, where a full index would span every call
    // ever recorded to answer a question about a handful of them. Ordered by
    // `ended_at` because the oldest outstanding recording is the one closest to its
    // provider's retention deadline.
    index("call_recording_pending_idx")
      .on(table.endedAt)
      .where(sql`${table.recordingUrl} is not null and ${table.recordingStorageKey} is null`),
  ],
);

/**
 * One turn of a conversation.
 *
 * The highest-volume table in the product: a five-minute call produces perhaps
 * forty rows, so a busy workspace writes millions. It is only ever queried by
 * call, in order, which is exactly what the single index below serves.
 */
export const transcriptTurn = pgTable(
  "transcript_turn",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    callId: uuid("call_id")
      .notNull()
      // Cascade: a turn has no meaning without its call, and if a call is ever
      // hard-deleted for a data request, its turns must go with it.
      .references(() => call.id, { onDelete: "cascade" }),

    /** Position in the conversation, from 0. */
    sequence: integer("sequence").notNull(),
    /** `agent`, `user`, `system`, or `tool`. */
    role: text("role").notNull(),
    text: text("text").notNull(),

    /** Milliseconds from call start, so a turn lines up with the recording. */
    startMs: integer("start_ms").notNull(),
    endMs: integer("end_ms").notNull(),

    /**
     * Whether the other party cut this turn off. A transcript full of interrupted
     * agent turns means the agent talks too long, which no other field reveals.
     */
    interrupted: boolean("interrupted").notNull().default(false),

    // Per-stage latency, on agent turns. Split because the fixes differ: slow
    // transcription means retuning endpointing, slow generation means a smaller
    // model, slow synthesis means a smaller buffer.
    latencyTranscriberMs: integer("latency_transcriber_ms"),
    latencyLlmMs: integer("latency_llm_ms"),
    latencySynthesizerMs: integer("latency_synthesizer_ms"),
    /**
     * Speech end to first audio out. Not the sum of the three above: the stages
     * overlap, since synthesis starts while the model is still generating.
     */
    latencyTotalMs: integer("latency_total_ms"),

    /** Tools invoked during this turn, with their arguments and timings. */
    toolCalls: jsonb("tool_calls").$type<JsonValue[]>(),

    /** Transcriber confidence on user turns. A low score explains a bad reply. */
    confidence: real("confidence"),
    /** Detected language, when the caller switched mid-call. */
    language: text("language"),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // The only query this table serves: one call's turns in order.
    uniqueIndex("transcript_turn_call_sequence_key").on(table.callId, table.sequence),
  ],
);

export const callRelations = relations(call, ({ one, many }) => ({
  workspace: one(workspace, { fields: [call.workspaceId], references: [workspace.id] }),
  agent: one(agent, { fields: [call.agentId], references: [agent.id] }),
  turns: many(transcriptTurn),
}));

export const transcriptTurnRelations = relations(transcriptTurn, ({ one }) => ({
  call: one(call, { fields: [transcriptTurn.callId], references: [call.id] }),
}));
