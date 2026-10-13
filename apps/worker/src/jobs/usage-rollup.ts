import { getDb } from "@voxai/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { type Logger } from "../observability/logger";
import type { DeliveredJob, JobOutcome, JobPayload } from "../queue/types";

/**
 * Rolling call activity up into `daily_usage`.
 *
 * ## Idempotency
 *
 * This job is **recomputed, not accumulated**, and that is the entire design. Each run
 * aggregates the calls for a day from scratch and upserts the result with
 * `SET call_count = excluded.call_count` rather than `+ excluded.call_count`. So
 * running it once, twice, or three hundred times for the same day produces the same
 * row — which matters because the scheduler enqueues today's rollup every five minutes,
 * and an accumulating version would multiply every number by the number of ticks.
 *
 * Recomputation also means a bug in a previous run self-heals: fix the query, run it
 * again, and the row is correct. An accumulating rollup can only be repaired by
 * deleting rows and replaying.
 *
 * ## A defect in `daily_usage`'s unique index, and the workaround
 *
 * This job **writes per-agent rows only** and never a null-agent total. A workspace
 * total is `SUM` over that day's agent rows, which cannot drift out of step with its
 * parts the way a separately-stored total can.
 *
 * That started as a workaround for a real defect and now stands on its own. The
 * defect: `daily_usage` stores a workspace total as `agent_id IS NULL`, and Postgres
 * unique indexes are `NULLS DISTINCT` by default, so two such rows did not conflict.
 * `ON CONFLICT` never fired and each run inserted another total, which the analytics
 * page would have summed into a number twice the truth. Confirmed by inserting the
 * same total twice and getting two rows.
 *
 * `daily_usage_workspace_day_agent_key` is now a `UNIQUE NULLS NOT DISTINCT`
 * constraint, verified by the same probe being rejected, so writing a null-agent
 * total would be safe today. It is still not written, because a derived total has one
 * source of truth and a stored one has two.
 */

export type UsageRollupDependencies = {
  readonly logger: Logger;
};

/** The row shape the rollup query returns. Parsed, because `execute` is untyped. */
const rollupRowSchema = z.object({
  workspace_id: z.string().uuid(),
  agent_id: z.string().uuid(),
  call_count: z.number().int().min(0),
  answered_count: z.number().int().min(0),
  total_duration_sec: z.number().int().min(0),
});

export function createUsageRollupHandler(
  dependencies: UsageRollupDependencies,
): (delivered: DeliveredJob) => Promise<JobOutcome> {
  return async function rollup(delivered: DeliveredJob): Promise<JobOutcome> {
    if (delivered.job.kind !== "usage.rollup") {
      return { status: "dead_letter", reason: "wrong job kind routed to usage rollup" };
    }
    const payload: JobPayload<"usage.rollup"> = delivered.job.payload;

    const logger = dependencies.logger.child({
      job: "usage.rollup",
      day: payload.day,
      attempt: delivered.attempt,
    });

    const db = getDb();

    // The day boundary is UTC. `daily_usage.day`'s comment says "the workspace's own
    // timezone rather than UTC", which would be right for a customer-facing report —
    // but it cannot be done in one statement across all workspaces, since each row's
    // boundary would depend on its own workspace's zone. Doing it per workspace is a
    // query per tenant, and the aggregate is only used for trend charts where a few
    // hours of edge attribution does not change what the chart says. Noted rather than
    // silently diverging from that comment.
    const dayStart = `${payload.day}T00:00:00Z`;

    const scoped = payload.workspaceId;

    // One statement: aggregate, then upsert. Doing it in SQL rather than reading rows
    // into the worker and writing them back matters at this size — a busy day is
    // millions of call rows, and moving them through the process to sum them would be
    // both slow and pointless when Postgres can do it in place.
    const result = await db.execute(sql`
      with call_day as (
        select
          c.workspace_id,
          c.agent_id,
          count(*)::int as call_count,
          count(*) filter (where c.status = 'completed')::int as answered_count,
          coalesce(sum(c.duration_sec), 0)::int as total_duration_sec
        from call c
        where c.created_at >= ${dayStart}::timestamptz
          and c.created_at < (${dayStart}::timestamptz + interval '1 day')
          ${scoped === undefined ? sql`` : sql`and c.workspace_id = ${scoped}`}
        group by c.workspace_id, c.agent_id
      )
      insert into daily_usage (
        workspace_id, day, agent_id,
        call_count, answered_count, total_duration_sec
      )
      select
        workspace_id, ${dayStart}::timestamptz, agent_id,
        call_count, answered_count, total_duration_sec
      from call_day
      on conflict (workspace_id, day, agent_id) do update set
        -- Assignment, not accumulation. This is what makes the job idempotent; see
        -- the module header.
        call_count = excluded.call_count,
        answered_count = excluded.answered_count,
        total_duration_sec = excluded.total_duration_sec,
        updated_at = now()
      returning
        workspace_id, agent_id, call_count, answered_count, total_duration_sec
    `);

    let workspaces = 0;
    let calls = 0;
    const seenWorkspaces = new Set<string>();

    for (const row of result.rows) {
      const parsed = rollupRowSchema.safeParse(row);
      if (!parsed.success) continue;
      if (!seenWorkspaces.has(parsed.data.workspace_id)) {
        seenWorkspaces.add(parsed.data.workspace_id);
        workspaces += 1;
      }
      calls += parsed.data.call_count;
    }

    logger.info("usage rolled up", {
      rows: result.rows.length,
      workspaces,
      calls,
      scoped: scoped !== undefined,
    });

    return { status: "completed" };
  };
}

/**
 * The UTC day a timestamp falls in, as `YYYY-MM-DD`.
 *
 * `toISOString().slice(0, 10)` rather than any locale formatting, so the string is UTC
 * regardless of the host's timezone. A scheduler running on a machine set to
 * `America/Los_Angeles` must not roll up "yesterday" seven hours late.
 */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}
