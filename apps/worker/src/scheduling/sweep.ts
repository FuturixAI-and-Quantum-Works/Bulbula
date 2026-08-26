import { getDb } from "@voxai/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Logger } from "../observability/logger";

/**
 * Deleting expired sessions and verification tokens.
 *
 * Both tables are garbage after their `expiresAt` — `auth.ts` says so of `verification`
 * in as many words — and both grow without bound otherwise. An expired session row is
 * also a small liability: it is a token that has been issued, and the less time it
 * sits in a table the smaller the window in which a database dump contains it.
 *
 * ## Why this is safe to run from a cron that overlaps itself
 *
 * A delete predicated on `expires_at < now()` is idempotent by construction. Two ticks
 * running concurrently delete overlapping sets; the second finds the rows already
 * gone and removes nothing. There is no counter to double, no state to corrupt, and no
 * ordering requirement between the two tables.
 *
 * ## Why the deletes are capped
 *
 * The cron fires every five minutes and `render.yaml` expects it to finish fast. A
 * first run against a table holding a year of accumulated sessions would delete
 * millions of rows in one statement, holding locks and bloating WAL while the rest of
 * the tick waits behind it. Each sweep takes a bounded bite and the next tick
 * continues, so a backlog drains over a few hours instead of stalling one tick for
 * minutes.
 *
 * Postgres has no `DELETE ... LIMIT`, so the bound comes from deleting the rows named
 * by a limited subselect. `ctid` is the cheapest thing to match on — it is the physical
 * row address, so the outer delete needs no index lookup to find what the inner select
 * already located. Both tables have an index on `expires_at`
 * (`session_expires_at_idx`, `verification_expires_at_idx`), which is what keeps the
 * inner select a range scan rather than a sequential one.
 */

/**
 * Rows deleted per table per tick.
 *
 * Sized so a steady-state sweep — a handful of rows expiring between ticks — is
 * milliseconds, while still draining a large backlog within a few hours.
 */
export const SWEEP_LIMIT = 5_000;

export type SweepResult = {
  readonly sessions: number;
  readonly verifications: number;
  /**
   * Whether either table hit the cap, meaning a backlog remains.
   *
   * Reported rather than inferred from the counts by the caller, so a saturated sweep
   * is visible in a log line. A sweep that saturates every tick for a day means the
   * cap is too low for the rate of expiry, which is worth knowing before the table
   * outgrows the sweeper.
   */
  readonly saturated: boolean;
};

/** `count` comes back from `execute` untyped, so it is parsed rather than asserted. */
const countRowSchema = z.object({ deleted: z.number().int().min(0) });

/**
 * Deletes expired auth rows.
 *
 * Not workspace-scoped, and that is correct rather than an oversight: `session` and
 * `verification` are Better Auth's own tables, keyed by user, and a user is not owned
 * by a workspace. Every other query in this service is tenant-scoped because it touches
 * tenant data; these two hold authentication state, which is platform-wide. The
 * predicate is a timestamp, so there is no cross-tenant read to get wrong.
 */
export async function sweepExpired(params: {
  readonly logger: Logger;
  readonly now: Date;
}): Promise<SweepResult> {
  const sessions = await deleteExpired({ table: "session", now: params.now });
  const verifications = await deleteExpired({ table: "verification", now: params.now });

  const saturated = sessions >= SWEEP_LIMIT || verifications >= SWEEP_LIMIT;

  if (sessions > 0 || verifications > 0) {
    params.logger.info("swept expired auth rows", { sessions, verifications, saturated });
  }
  if (saturated) {
    params.logger.warn("sweep hit its per-tick limit; a backlog remains", {
      limit: SWEEP_LIMIT,
      sessions,
      verifications,
    });
  }

  return { sessions, verifications, saturated };
}

/**
 * Deletes up to `SWEEP_LIMIT` expired rows from one table.
 *
 * The table name is interpolated with `sql.raw`, which is only safe because it comes
 * from this module's own closed union and never from a caller — the two literals below
 * are the only values it can ever hold. The timestamp is a bound parameter as normal.
 */
async function deleteExpired(params: {
  readonly table: "session" | "verification";
  readonly now: Date;
}): Promise<number> {
  const db = getDb();
  const table = sql.raw(`"${params.table}"`);

  const result = await db.execute(sql`
    with expired as (
      select ctid from ${table}
      where expires_at < ${params.now}
      limit ${SWEEP_LIMIT}
    )
    delete from ${table}
    where ctid in (select ctid from expired)
    returning 1 as deleted
  `);

  let deleted = 0;
  for (const row of result.rows) {
    // `returning 1` gives one row per deletion; the parse is there so the count comes
    // from validated data rather than from an assumed shape.
    if (countRowSchema.safeParse(row).success) deleted += 1;
  }
  return deleted;
}
