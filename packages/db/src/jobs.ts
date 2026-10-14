import { defaultAttempts, type Job, type JsonValue } from "@voxai/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { DatabaseExecutor } from "./client";
import * as schema from "./schema";

export type EnqueueJobOptions = {
  /**
   * Deduplication key. Two enqueues with the same key while one is live produce **one** job.
   *
   * The single most important field in this file. The scheduler fires every five
   * minutes and its ticks overlap under load, so "enqueue the campaign that just
   * became due" runs repeatedly against the same campaign. Without a key that
   * places the call twice, which is the failure this whole service is organised
   * around.
   *
   * Scoped per queue, and derived from the *work* rather than from the moment —
   * `campaign.run:<id>` and not `campaign.run:<id>:<timestamp>` — because a key
   * containing the clock deduplicates nothing across ticks.
   */
  readonly idempotencyKey?: string;
  /** Earliest run time. For a retry backoff or an out-of-hours contact. */
  readonly runAt?: Date;
  /**
   * Attempts before the job dead-letters, including the first. Defaults per kind
   * in `defaultAttempts`.
   */
  readonly maxAttempts?: number;
};

const liveStates = ["pending", "running"] as const;

/**
 * A payload as the JSON object the `payload` column holds.
 *
 * Every payload field is a string, but an optional one (`usage.rollup`'s `workspaceId`)
 * types as possibly `undefined`, which JSON cannot hold. Copying only the present
 * fields gives the column its type without an assertion.
 */
function payloadJson(payload: Job["payload"]): JsonValue {
  const json: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (value !== undefined) json[key] = value;
  }
  return json;
}

/**
 * Inserts a job, or returns the live job that already holds its key.
 *
 * Takes any executor, so a producer can write its own rows and the job in one transaction:
 * a knowledge source then never exists without the job that indexes it. The job becomes
 * visible to workers when that transaction commits, which is also when its rows exist.
 */
export async function enqueueJob(
  db: DatabaseExecutor,
  job: Job,
  options: EnqueueJobOptions = {},
): Promise<{ readonly id: string; readonly deduplicated: boolean }> {
  const key = options.idempotencyKey ?? null;
  const values = {
    kind: job.kind,
    payload: payloadJson(job.payload),
    idempotencyKey: key,
    maxAttempts: options.maxAttempts ?? defaultAttempts[job.kind],
    runAt: options.runAt ?? sql`now()`,
  };

  // Two passes at most. The second covers the narrow race where the live job holding
  // the key finishes between the insert that conflicted with it and the select that
  // looks it up, which frees the key for a fresh job.
  for (let pass = 0; pass < 2; pass += 1) {
    const [inserted] = await db
      .insert(schema.job)
      .values(values)
      .onConflictDoNothing({
        target: [schema.job.kind, schema.job.idempotencyKey],
        where: sql`${schema.job.idempotencyKey} is not null and ${schema.job.state} in ('pending', 'running')`,
      })
      .returning({ id: schema.job.id });
    if (inserted !== undefined) {
      return { id: inserted.id, deduplicated: false };
    }
    if (key === null) {
      // Nothing but the idempotency index can conflict, and it excludes null keys.
      throw new Error("Job insert conflicted without an idempotency key.");
    }

    const [existing] = await db
      .select({ id: schema.job.id })
      .from(schema.job)
      .where(
        and(
          eq(schema.job.kind, job.kind),
          eq(schema.job.idempotencyKey, key),
          inArray(schema.job.state, [...liveStates]),
        ),
      )
      .limit(1);
    if (existing !== undefined) {
      return { id: existing.id, deduplicated: true };
    }
  }

  throw new Error(`Could not enqueue ${job.kind}: its idempotency key kept changing hands.`);
}
