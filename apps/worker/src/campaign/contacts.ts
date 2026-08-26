import { getDb, schema } from "@voxai/db";
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { campaignCallKey } from "../idempotency";

/**
 * Claiming, releasing, and recovering campaign contacts.
 *
 * This module is where the campaign runner's resumability actually lives, so the
 * reasoning is here rather than in the handler.
 *
 * ## The claim
 *
 * A contact moves `pending -> dialing` in a single conditional `UPDATE` that also
 * increments `attempts`. Both halves matter:
 *
 * - The `WHERE status = 'pending'` makes the transition the arbiter of the race. Two
 *   workers running the same campaign both issue the update; Postgres applies one,
 *   and the other's `RETURNING` comes back empty. Nobody has to hold a lock across
 *   the dialling call, and nobody consults a counter that could be stale.
 * - Incrementing `attempts` in the same statement is what makes the idempotency key
 *   unique per claim. The key is
 *   `campaign-call:<campaign>:<contact>:<attempt>`, so if the attempt number came
 *   from a separate read the two workers could compute the same key for what they
 *   each believe is a fresh attempt — or, worse, different keys for the same one.
 *
 * `FOR UPDATE SKIP LOCKED` on the inner select is what lets several workers claim
 * *different* contacts concurrently instead of queueing behind one row lock.
 *
 * ## The recovery, which is the part that is easy to get catastrophically wrong
 *
 * A worker killed between claiming a contact and placing its call leaves the row in
 * `dialing` forever. The obvious fix — sweep stale `dialing` rows back to `pending` —
 * **double-calls people**, and it is worth being explicit about why, because the bug
 * is invisible in testing:
 *
 * A contact claimed as attempt 3 whose call *was* placed, but whose worker died
 * before writing `lastCallId`, looks exactly like one whose call was never placed.
 * Reverting it to `pending` lets the next claim take it as attempt 4, which computes
 * a *different* idempotency key, which the engine happily accepts as a new call. The
 * key protects against a retried request, not against a re-derived attempt number.
 *
 * So recovery reconciles against the `call` table instead of guessing:
 * `reconcileStalledContacts` looks up the call whose idempotency key matches the
 * attempt the contact is stuck on. If it exists, the call was placed and the contact
 * is advanced from the call's own status. If it does not, the call was never placed,
 * and only then is the attempt refunded and the contact returned to `pending`.
 */

/**
 * How long a contact may sit in `dialing` before it is considered stranded.
 *
 * Generous on purpose. It has to exceed the longest a legitimately in-flight call can
 * hold the row — a call that rings, connects, and runs to `maxDurationSec` — plus the
 * lag before the engine writes its terminal status. Too short and reconciliation
 * fights live calls; too long only delays recovery, so the asymmetry favours long.
 */
export const STALLED_DIALING_MINUTES = 30;

/** A contact the worker has claimed and is responsible for dialling. */
export type ClaimedContact = {
  readonly id: string;
  readonly toNumber: string;
  readonly variables: Readonly<Record<string, string>>;
  /** After the increment, so 1 on the first attempt. */
  readonly attempts: number;
};

/**
 * The claim query's returned rows.
 *
 * Parsed rather than trusted, because `db.execute` on a raw statement hands back
 * driver rows with no compile-time shape — the alternative is an `as` cast over
 * whatever Postgres sent, which is exactly the assertion `AGENTS.md` §4 forbids.
 */
const claimedRowSchema = z.object({
  id: z.string().uuid(),
  to_number: z.string(),
  // `jsonb` arrives already parsed from `pg`. Defaulted because the column is
  // `notNull` with a `{}` default, so an empty object is the expected shape rather
  // than an anomaly.
  variables: z.record(z.string(), z.string()).default({}),
  attempts: z.number().int(),
});

/**
 * Claims up to `limit` contacts that are due.
 *
 * Workspace-scoped through the join on `campaign`: the campaign id alone would be
 * enough to find the rows, but scoping to the workspace as well means a mistaken or
 * malicious campaign id from another tenant returns nothing rather than dialling that
 * tenant's list.
 */
export async function claimContacts(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
  readonly limit: number;
  readonly now: Date;
}): Promise<readonly ClaimedContact[]> {
  if (params.limit <= 0) return [];

  const db = getDb();

  const result = await db.execute(sql`
    update campaign_contact as target
    set status = 'dialing',
        attempts = target.attempts + 1,
        updated_at = now()
    where target.id in (
      select candidate.id
      from campaign_contact as candidate
      join campaign on campaign.id = candidate.campaign_id
      where candidate.campaign_id = ${params.campaignId}
        and campaign.workspace_id = ${params.workspaceId}
        and candidate.status = 'pending'
        and (candidate.next_attempt_at is null or candidate.next_attempt_at <= ${params.now})
      -- Oldest first, so a contact whose retry came due is not starved by the tail
      -- of a large pending list.
      order by candidate.next_attempt_at asc nulls first, candidate.created_at asc
      limit ${params.limit}
      for update of candidate skip locked
    )
    returning target.id, target.to_number, target.variables, target.attempts
  `);

  const claimed: ClaimedContact[] = [];
  for (const row of result.rows) {
    const parsed = claimedRowSchema.safeParse(row);
    if (!parsed.success) continue;
    claimed.push({
      id: parsed.data.id,
      toNumber: parsed.data.to_number,
      variables: parsed.data.variables,
      attempts: parsed.data.attempts,
    });
  }
  return claimed;
}

/**
 * Returns a claimed contact to `pending` without spending its attempt.
 *
 * For a contact that turned out not to be callable — out of hours, or a call we
 * failed to place at all. The attempt is refunded because it was never used, and
 * failing to refund it would let a campaign burn through `maxRetries` on contacts it
 * never actually dialled.
 *
 * Guarded on `status = 'dialing'` so this cannot resurrect a contact that has since
 * reached a terminal state by another path.
 */
export async function releaseContact(params: {
  readonly contactId: string;
  readonly campaignId: string;
  readonly nextAttemptAt: Date | null;
  /** False when no call was placed, so the attempt is given back. */
  readonly attemptSpent: boolean;
}): Promise<void> {
  const db = getDb();
  await db
    .update(schema.campaignContact)
    .set({
      status: "pending",
      attempts: params.attemptSpent
        ? sql`${schema.campaignContact.attempts}`
        : // `greatest` guards against dropping below zero if this ever ran twice.
          sql`greatest(${schema.campaignContact.attempts} - 1, 0)`,
      nextAttemptAt: params.nextAttemptAt,
    })
    .where(
      and(
        eq(schema.campaignContact.id, params.contactId),
        eq(schema.campaignContact.campaignId, params.campaignId),
        eq(schema.campaignContact.status, "dialing"),
      ),
    );
}

/**
 * Records that a call was placed for a claimed contact.
 *
 * The contact stays `dialing` until the call reaches a terminal status — the engine
 * owns that transition, since it is the service that learns the outcome. This only
 * attaches `lastCallId`, which is what makes the contact reconcilable if this worker
 * dies before the call ends.
 */
export async function attachCall(params: {
  readonly contactId: string;
  readonly campaignId: string;
  readonly callId: string;
}): Promise<void> {
  const db = getDb();
  await db
    .update(schema.campaignContact)
    .set({ lastCallId: params.callId })
    .where(
      and(
        eq(schema.campaignContact.id, params.contactId),
        eq(schema.campaignContact.campaignId, params.campaignId),
      ),
    );
}

/**
 * Moves a contact to a terminal state.
 *
 * `skipped` is for a contact we decided not to call at all — an invalid number, or a
 * campaign aborted around it. `failed` means we tried and could not reach them;
 * `done` means we did.
 */
export async function finishContact(params: {
  readonly contactId: string;
  readonly campaignId: string;
  readonly status: "done" | "failed" | "skipped";
}): Promise<void> {
  const db = getDb();
  await db
    .update(schema.campaignContact)
    .set({ status: params.status, nextAttemptAt: null })
    .where(
      and(
        eq(schema.campaignContact.id, params.contactId),
        eq(schema.campaignContact.campaignId, params.campaignId),
      ),
    );
}

/**
 * Recovers contacts stranded in `dialing`.
 *
 * The reconciliation described in this module's header. Returns how many were
 * advanced and how many were returned to the queue, so the runner can log a recovery
 * that would otherwise be silent.
 *
 * The join is on the *idempotency key*, not on `lastCallId`. That is the whole trick:
 * `lastCallId` is written after the call is placed, so it is precisely the field a
 * crash can lose, and reconciling on it would report "no call placed" for a call that
 * was. The key is computed from data that was already durable before the request went
 * out — campaign, contact, and the attempt number the claim committed.
 */
export async function reconcileStalledContacts(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
  readonly now: Date;
}): Promise<{ readonly advanced: number; readonly requeued: number }> {
  const db = getDb();

  const cutoff = new Date(params.now.getTime() - STALLED_DIALING_MINUTES * 60_000);

  const stalled = await db
    .select({
      id: schema.campaignContact.id,
      attempts: schema.campaignContact.attempts,
    })
    .from(schema.campaignContact)
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignContact.campaignId))
    .where(
      and(
        eq(schema.campaignContact.campaignId, params.campaignId),
        eq(schema.campaign.workspaceId, params.workspaceId),
        eq(schema.campaignContact.status, "dialing"),
        lt(schema.campaignContact.updatedAt, cutoff),
      ),
    )
    .limit(500);

  if (stalled.length === 0) return { advanced: 0, requeued: 0 };

  // One query for every stalled contact's call, keyed the way the claim keyed it.
  const keys = stalled.map((contact) =>
    campaignCallKey({
      campaignId: params.campaignId,
      contactId: contact.id,
      attemptNumber: contact.attempts,
    }),
  );

  const placed = await db
    .select({
      idempotencyKey: schema.call.idempotencyKey,
      status: schema.call.status,
    })
    .from(schema.call)
    .where(
      and(
        eq(schema.call.workspaceId, params.workspaceId),
        inArray(schema.call.idempotencyKey, keys),
      ),
    );

  const statusByKey = new Map(placed.map((row) => [row.idempotencyKey, row.status]));

  let advanced = 0;
  let requeued = 0;

  for (const contact of stalled) {
    const key = campaignCallKey({
      campaignId: params.campaignId,
      contactId: contact.id,
      attemptNumber: contact.attempts,
    });
    const callStatus = statusByKey.get(key);

    if (callStatus === undefined) {
      // No call exists for this attempt, so the recipient was never dialled. Safe to
      // refund the attempt and requeue — this is the only branch where that is true.
      await releaseContact({
        contactId: contact.id,
        campaignId: params.campaignId,
        nextAttemptAt: null,
        attemptSpent: false,
      });
      requeued += 1;
      continue;
    }

    // A call exists. The contact must not be redialled on this attempt, whatever the
    // call's state. If the call is still live, leaving the contact in `dialing` is
    // correct and the next sweep will look again; only a finished call advances it.
    if (callStatus === "completed") {
      await finishContact({ contactId: contact.id, campaignId: params.campaignId, status: "done" });
      advanced += 1;
    } else if (isFinishedCallStatus(callStatus)) {
      // Returned to `pending` with the attempt *kept*, so the retry policy can decide
      // whether another attempt is due. This is a real attempt that reached the
      // carrier and did not connect.
      await releaseContact({
        contactId: contact.id,
        campaignId: params.campaignId,
        nextAttemptAt: null,
        attemptSpent: true,
      });
      advanced += 1;
    }
  }

  return { advanced, requeued };
}

/**
 * Whether a status string from the database is a finished call.
 *
 * Takes a `string` rather than a `CallStatus` because that is what a raw column read
 * gives, and narrowing through `isTerminalStatus` would need an assertion. Comparing
 * against the literal set avoids one.
 */
function isFinishedCallStatus(status: string): boolean {
  return (
    status === "completed" ||
    status === "no_answer" ||
    status === "busy" ||
    status === "rejected" ||
    status === "disconnected" ||
    status === "failed" ||
    status === "canceled"
  );
}

/** How many of a campaign's contacts are currently being dialled. */
export async function countDialing(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
}): Promise<number> {
  const db = getDb();
  const rows = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(schema.campaignContact)
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignContact.campaignId))
    .where(
      and(
        eq(schema.campaignContact.campaignId, params.campaignId),
        eq(schema.campaign.workspaceId, params.workspaceId),
        eq(schema.campaignContact.status, "dialing"),
      ),
    );
  return rows[0]?.total ?? 0;
}

/** Whether any contact is still pending or in flight. */
export async function hasUnfinishedContacts(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
}): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .select({ id: schema.campaignContact.id })
    .from(schema.campaignContact)
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignContact.campaignId))
    .where(
      and(
        eq(schema.campaignContact.campaignId, params.campaignId),
        eq(schema.campaign.workspaceId, params.workspaceId),
        inArray(schema.campaignContact.status, ["pending", "dialing"]),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * Whether a campaign has contacts due to dial right now.
 *
 * Used by the scheduler to decide whether enqueueing a runner is worth it, so a
 * campaign whose every remaining contact is waiting out a retry interval does not get
 * a job every five minutes.
 */
export async function hasDueContacts(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
  readonly now: Date;
}): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .select({ id: schema.campaignContact.id })
    .from(schema.campaignContact)
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignContact.campaignId))
    .where(
      and(
        eq(schema.campaignContact.campaignId, params.campaignId),
        eq(schema.campaign.workspaceId, params.workspaceId),
        eq(schema.campaignContact.status, "pending"),
        or(
          isNull(schema.campaignContact.nextAttemptAt),
          lt(schema.campaignContact.nextAttemptAt, params.now),
        ),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * The recipient's timezone for a contact, read from its uploaded columns.
 *
 * `campaignContact` has **no timezone column**, which is a real gap given that the
 * calling window is defined in the recipient's local time and is a legal constraint.
 * So the zone has to come from `variables`, which is where the CSV's other columns
 * land, and a customer who does not include one gets the agent's `fallbackTimezone`.
 *
 * Several spellings are accepted because this is a header a customer typed. Returning
 * `null` rather than a default keeps the fallback decision in
 * `resolveCallingWindow`, which is the module that knows what a missing zone means.
 */
export function contactTimezone(variables: Readonly<Record<string, string>>): string | null {
  for (const key of ["timezone", "timeZone", "tz", "time_zone"]) {
    const value = variables[key];
    if (value !== undefined && value.trim() !== "") return value.trim();
  }
  return null;
}
