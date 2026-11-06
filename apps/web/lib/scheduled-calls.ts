import { and, eq, isNull } from "drizzle-orm";
import { agentCallability, callPlaceKey, e164Schema } from "@voxai/core";
import { enqueueJob, schema, type DatabaseExecutor } from "@voxai/db";
import type { ActionResult } from "./action-result";
import { loadAgentLifecycleState } from "./agent-lifecycle";

/**
 * Placing one call from the dashboard, now or at a time someone chose.
 *
 * The call is written as a `scheduled_call` and its dial is queued in the same transaction
 * to run at the chosen time, so a call is never scheduled without the job that places it;
 * the scheduler re-creates any job the queue loses. "Now" is the same path with the time
 * set to now, so a call placed at once and one placed tomorrow go through one tested route.
 *
 * Like every mutation in `lib`, this trusts the workspace id it is given and scopes every
 * query by it. The server action that calls it resolves that id from the session.
 */

/** How far ahead a call may be scheduled. Past this it is a campaign, or a mistake. */
export const MAX_SCHEDULE_AHEAD_DAYS = 90;

/** A typed phone number, without the spaces and dashes people write it with. */
export function normalisePhoneInput(raw: string): string {
  return raw.replace(/[\s\-().]/g, "");
}

export async function scheduleWorkspaceCall(
  db: DatabaseExecutor,
  params: {
    readonly workspaceId: string;
    readonly userId: string;
    readonly agentId: string;
    readonly toNumber: string;
    readonly fromNumberId: string | null;
    readonly variables: Readonly<Record<string, string>>;
    readonly scheduledAt: Date;
    readonly now: Date;
  },
): Promise<ActionResult<{ readonly status: "scheduled"; readonly scheduledCallId: string }>> {
  const { workspaceId, now } = params;

  const toNumber = e164Schema.safeParse(normalisePhoneInput(params.toNumber));
  if (!toNumber.success) {
    return {
      status: "error",
      message: "Enter the number with its country code, for example +91 87663 15644.",
      field: "toNumber",
    };
  }

  // A minute's grace, so "now" sent a moment ago is not refused as the past.
  if (params.scheduledAt.getTime() < now.getTime() - 60_000) {
    return { status: "error", message: "That time has already passed.", field: "scheduledAt" };
  }
  if (params.scheduledAt.getTime() > now.getTime() + MAX_SCHEDULE_AHEAD_DAYS * 86_400_000) {
    return {
      status: "error",
      message: `A call can be scheduled up to ${MAX_SCHEDULE_AHEAD_DAYS} days ahead.`,
      field: "scheduledAt",
    };
  }

  // The agent must be this workspace's and able to take a call now, not when the call is
  // due: an agent with no saved version would fail at 5pm with nobody watching.
  const callability = agentCallability(
    await loadAgentLifecycleState(db, { workspaceId, agentId: params.agentId }),
  );
  if (callability.status === "missing" || callability.status === "archived") {
    return {
      status: "error",
      message: "That agent does not exist in this workspace.",
      field: "agentId",
    };
  }
  if (callability.status === "draft") {
    return {
      status: "error",
      message: "That agent has not been saved yet, so it cannot place calls.",
      field: "agentId",
    };
  }

  if (params.fromNumberId !== null) {
    const numbers = await db
      .select({ id: schema.phoneNumber.id })
      .from(schema.phoneNumber)
      .where(
        and(
          eq(schema.phoneNumber.id, params.fromNumberId),
          eq(schema.phoneNumber.workspaceId, workspaceId),
          isNull(schema.phoneNumber.releasedAt),
        ),
      )
      .limit(1);
    if (numbers.length === 0) {
      return {
        status: "error",
        message: "That number is not available in this workspace.",
        field: "fromNumberId",
      };
    }
  }

  const scheduledCallId = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.scheduledCall)
      .values({
        workspaceId,
        agentId: params.agentId,
        toNumber: toNumber.data,
        fromNumberId: params.fromNumberId,
        variables: { ...params.variables },
        scheduledAt: params.scheduledAt,
        createdBy: params.userId,
      })
      .returning({ id: schema.scheduledCall.id });
    if (row === undefined) throw new Error("The scheduled call was not written.");

    await enqueueJob(
      tx,
      { kind: "call.place", payload: { workspaceId, scheduledCallId: row.id } },
      { idempotencyKey: callPlaceKey(row.id), runAt: params.scheduledAt },
    );
    return row.id;
  });

  return { status: "scheduled", scheduledCallId };
}

/**
 * Cancels a scheduled call that has not been dialled yet.
 *
 * Conditional on `pending`, so a call the worker has already claimed is not reported as
 * cancelled when it is in fact ringing.
 */
export async function cancelScheduledCall(
  db: DatabaseExecutor,
  params: { readonly workspaceId: string; readonly scheduledCallId: string },
): Promise<ActionResult<{ readonly status: "ok" }>> {
  const cancelled = await db
    .update(schema.scheduledCall)
    .set({ status: "canceled" })
    .where(
      and(
        eq(schema.scheduledCall.id, params.scheduledCallId),
        eq(schema.scheduledCall.workspaceId, params.workspaceId),
        eq(schema.scheduledCall.status, "pending"),
      ),
    )
    .returning({ id: schema.scheduledCall.id });
  return cancelled.length === 0
    ? { status: "error", message: "That call is already being placed, or no longer scheduled." }
    : { status: "ok" };
}
