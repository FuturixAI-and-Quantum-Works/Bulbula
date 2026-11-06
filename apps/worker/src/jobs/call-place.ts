import { scheduledCallIdempotencyKey, type JobPayload } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { and, eq, isNull } from "drizzle-orm";
import type { EngineClient } from "../clients/engine-client";
import { errorFields, type Logger } from "../observability/logger";
import type { DeliveredJob, JobOutcome } from "../queue/types";

/**
 * Dialling one call someone scheduled from the dashboard ("call this person at 5pm").
 *
 * The dashboard enqueues this to run at the chosen time, and the scheduler re-enqueues any
 * pending call that is due, both under `callPlaceKey`. A job that runs early (a clock
 * skew, a manual re-run) retries rather than dialling ahead of time.
 *
 * ## Dialling once
 *
 * The row is claimed with a conditional update from `pending` to `placing` before the engine
 * is asked, so of two deliveries only one dials. The engine is also given the scheduled
 * call's own idempotency key, so a job that claimed, dialled and then crashed before writing
 * `placed` gets the same call back on its next attempt rather than a second one.
 */

export type CallPlaceDependencies = {
  readonly engine: EngineClient;
  readonly logger: Logger;
  readonly now: () => Date;
};

export function createCallPlaceHandler(
  dependencies: CallPlaceDependencies,
): (delivered: DeliveredJob) => Promise<JobOutcome> {
  return async function placeScheduledCall(delivered: DeliveredJob): Promise<JobOutcome> {
    if (delivered.job.kind !== "call.place") {
      return { status: "dead_letter", reason: "wrong job kind routed to call placing" };
    }
    const payload: JobPayload<"call.place"> = delivered.job.payload;
    const { workspaceId, scheduledCallId } = payload;
    const logger = dependencies.logger.child({
      job: "call.place",
      workspaceId,
      scheduledCallId,
      attempt: delivered.attempt,
    });
    const db = getDb();
    const scope = and(
      eq(schema.scheduledCall.id, scheduledCallId),
      eq(schema.scheduledCall.workspaceId, workspaceId),
    );

    const rows = await db
      .select({
        agentId: schema.scheduledCall.agentId,
        toNumber: schema.scheduledCall.toNumber,
        fromNumberId: schema.scheduledCall.fromNumberId,
        variables: schema.scheduledCall.variables,
        scheduledAt: schema.scheduledCall.scheduledAt,
        status: schema.scheduledCall.status,
      })
      .from(schema.scheduledCall)
      .where(scope)
      .limit(1);
    const scheduled = rows[0];
    if (scheduled === undefined)
      return { status: "dead_letter", reason: "scheduled call not found" };
    // A crashed earlier attempt left its claim; it carries on from there, and the engine's
    // idempotency key makes that safe.
    if (scheduled.status !== "pending" && scheduled.status !== "placing") {
      return { status: "skipped", reason: `scheduled call is ${scheduled.status}` };
    }
    if (scheduled.scheduledAt.getTime() > dependencies.now().getTime() + 30_000) {
      return { status: "retry", reason: "not due yet" };
    }

    if (scheduled.status === "pending") {
      const claimed = await db
        .update(schema.scheduledCall)
        .set({ status: "placing" })
        .where(and(scope, eq(schema.scheduledCall.status, "pending")))
        .returning({ id: schema.scheduledCall.id });
      // Cancelled, or claimed by another delivery, between the read and now.
      if (claimed.length === 0) return { status: "skipped", reason: "claimed or cancelled" };
    }

    // The chosen number, if it is still this workspace's. A number removed since the call was
    // scheduled falls back to the agent's own, which the engine picks.
    let fromNumber: string | undefined;
    if (scheduled.fromNumberId !== null) {
      const numbers = await db
        .select({ e164: schema.phoneNumber.e164 })
        .from(schema.phoneNumber)
        .where(
          and(
            eq(schema.phoneNumber.id, scheduled.fromNumberId),
            eq(schema.phoneNumber.workspaceId, workspaceId),
            isNull(schema.phoneNumber.releasedAt),
          ),
        )
        .limit(1);
      fromNumber = numbers[0]?.e164;
    }

    const request = {
      workspaceId,
      agentId: scheduled.agentId,
      toNumber: scheduled.toNumber,
      variables: scheduled.variables,
      idempotencyKey: scheduledCallIdempotencyKey(scheduledCallId),
    };
    const result = await dependencies.engine.placeCall(
      fromNumber === undefined ? request : { ...request, fromNumber },
    );

    if (!result.ok) {
      const isLastAttempt = delivered.attempt >= delivered.maxAttempts;
      logger.warn("a scheduled call could not be placed", {
        ...errorFields(result.error),
        lastAttempt: isLastAttempt,
      });
      if (result.error.retryable && !isLastAttempt) {
        return { status: "retry", reason: result.error.message };
      }
      await db
        .update(schema.scheduledCall)
        .set({ status: "failed", errorMessage: result.error.message })
        .where(scope);
      return { status: "dead_letter", reason: result.error.message };
    }

    await db
      .update(schema.scheduledCall)
      .set({ status: "placed", callId: result.value.callId, errorMessage: null })
      .where(scope);
    logger.info("scheduled call placed", { callId: result.value.callId });
    return { status: "completed" };
  };
}
