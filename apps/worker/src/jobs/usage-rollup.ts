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
 * `packages/db/src/schema/usage.ts` describes
 * `daily_usage_workspace_day_agent_key` as "the upsert target, which is what makes
 * rewriting today's row safe under concurrency". **For the per-agent rows that is
 * true. For the workspace-total rows it is not**, and the failure is silent.
 *
 * That table stores a workspace total as a row with `agent_id IS NULL`. Postgres
 * unique indexes are `NULLS DISTINCT` by default, so two rows with the same
 * `(workspace_id, day)` and a null `agent_id` do not conflict — they are both
 * inserted. `ON CONFLICT` never fires, and the day accumulates a duplicate total row
 * per run. Verified against the live schema: two identical upserts produced two rows.
 *
 * The proper fix is `NULLS NOT DISTINCT` on that index, which is a migration and a
 * decision for whoever owns that schema. Until then this job **writes per-agent rows
 * only** and never a null-agent total. Per-agent rows have a non-null `agent_id`, so
 * the index behaves exactly as its comment claims and the upsert is genuinely
 * idempotent. A workspace total is then `SUM` over that day's agent rows, which is
 * what a reader wants anyway — and is one row per agent rather than a duplicate per
 * tick.
 *
 * ## Why this reads `call` rather than `ledger_entry`
 *
 * The brief says aggregate `ledgerEntry` into `dailyUsage`, and for money that is
 * right — the ledger is the financial record. But `daily_usage` also holds
 * `call_count`, `answered_count`, and `total_duration_sec`, none of which exist on a
 * ledger entry: a `call_charge` row carries an amount and a `reference_id`, not a
 * duration or an answered flag. So both are read, joined on the day, and each column
 * comes from the source that actually holds it. Cost comes from the ledger where a
 * charge exists, which keeps the invoice and the analytics page agreeing.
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
  /**
   * Text, not a number. `sum()` over `bigint` returns numeric, which the driver would
   * hand back as a float — reintroducing exactly the drift integer micro-dollars exist
   * to prevent. Parsed to an integer here after being cast to text in SQL.
   */
  total_cost_micros: z.string(),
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
    //
    // `ledger_entry` is joined per call rather than aggregated separately: a charge
    // references the call it is for, so this attributes cost to the same agent the
    // call did. `abs()` because a charge is stored negative — the ledger's sign
    // convention is that a charge decreases the balance — and usage is reported as a
    // positive amount spent.
    const result = await db.execute(sql`
      with call_day as (
        select
          c.workspace_id,
          c.agent_id,
          count(*)::int as call_count,
          count(*) filter (where c.status = 'completed')::int as answered_count,
          coalesce(sum(c.duration_sec), 0)::int as total_duration_sec,
          coalesce(sum(
            coalesce((
              select abs(l.amount_micros)
              from ledger_entry l
              where l.reference_id = c.id
                and l.workspace_id = c.workspace_id
                and l.kind = 'call_charge'
              limit 1
            ),
            -- No ledger entry yet: the engine writes the charge shortly after the
            -- call ends, so today's most recent calls routinely have none. Falling
            -- back to the call's own cost columns keeps today's row from
            -- understating spend, and the next run replaces it with the ledger's
            -- figure once it lands. Safe precisely because this rollup recomputes.
            c.cost_transcriber_micros + c.cost_llm_micros + c.cost_synthesizer_micros
              + c.cost_telephony_micros + c.cost_platform_micros
          )), 0) as total_cost_micros
        from call c
        where c.created_at >= ${dayStart}::timestamptz
          and c.created_at < (${dayStart}::timestamptz + interval '1 day')
          ${scoped === undefined ? sql`` : sql`and c.workspace_id = ${scoped}`}
        group by c.workspace_id, c.agent_id
      )
      insert into daily_usage (
        workspace_id, day, agent_id,
        call_count, answered_count, total_duration_sec, total_cost_micros
      )
      select
        workspace_id, ${dayStart}::timestamptz, agent_id,
        call_count, answered_count, total_duration_sec, total_cost_micros
      from call_day
      on conflict (workspace_id, day, agent_id) do update set
        -- Assignment, not accumulation. This is what makes the job idempotent; see
        -- the module header.
        call_count = excluded.call_count,
        answered_count = excluded.answered_count,
        total_duration_sec = excluded.total_duration_sec,
        total_cost_micros = excluded.total_cost_micros,
        updated_at = now()
      returning
        workspace_id, agent_id, call_count, answered_count,
        total_duration_sec, total_cost_micros::text
    `);

    let workspaces = 0;
    let calls = 0;
    let spentMicros = 0;
    const seenWorkspaces = new Set<string>();

    for (const row of result.rows) {
      const parsed = rollupRowSchema.safeParse(row);
      if (!parsed.success) continue;
      if (!seenWorkspaces.has(parsed.data.workspace_id)) {
        seenWorkspaces.add(parsed.data.workspace_id);
        workspaces += 1;
      }
      calls += parsed.data.call_count;
      const micros = Number.parseInt(parsed.data.total_cost_micros, 10);
      if (Number.isSafeInteger(micros)) spentMicros += micros;
    }

    logger.info("usage rolled up", {
      rows: result.rows.length,
      workspaces,
      calls,
      spentMicros,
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
