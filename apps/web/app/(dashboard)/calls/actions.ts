"use server";

import { runAction } from "../../../lib/action";
import type { ActionResult } from "../../../lib/action-result";
import { cancelScheduledCall, scheduleWorkspaceCall } from "../../../lib/scheduled-calls";
import { zonedLocalToUtc } from "../../../lib/zoned-time";

/**
 * Placing and cancelling single calls from the dashboard. Thin adapters over
 * `lib/scheduled-calls`, which explains the rules.
 *
 * Admin-only, as a campaign is: a call dials a real person on the workspace's carrier
 * account, and that is not something every member may do.
 */

export type ScheduleCallResult = ActionResult<{
  readonly status: "scheduled";
  readonly scheduledCallId: string;
}>;

const adminOnly = {
  role: "admin",
  denied: { status: "error", message: "Only an owner or admin can place calls." },
} as const;

export async function scheduleCall(input: {
  agentId: string;
  toNumber: string;
  fromNumberId: string | null;
  variables: Record<string, string>;
  /** `now`, or a `YYYY-MM-DDTHH:MM` wall-clock time in the workspace's timezone. */
  when: "now" | { local: string };
}): Promise<ScheduleCallResult> {
  return runAction(adminOnly, async (context): Promise<ScheduleCallResult> => {
    const now = new Date();
    const scheduledAt =
      input.when === "now" ? now : zonedLocalToUtc(input.when.local, context.workspace.timezone);
    if (scheduledAt === null) {
      return { status: "error", message: "Choose a date and time.", field: "scheduledAt" };
    }

    // Only the names and values a person typed; blank rows from the form are dropped.
    const variables = Object.fromEntries(
      Object.entries(input.variables)
        .map(([name, value]) => [name.trim(), value.trim()] as const)
        .filter(([name]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)),
    );

    const result = await scheduleWorkspaceCall(context.db, {
      workspaceId: context.workspace.id,
      userId: context.user.id,
      agentId: input.agentId,
      toNumber: input.toNumber,
      fromNumberId: input.fromNumberId,
      variables,
      scheduledAt,
      now,
    });
    if (result.status === "scheduled") context.revalidate("/calls");
    return result;
  });
}

export async function cancelCall(
  scheduledCallId: string,
): Promise<ActionResult<{ readonly status: "ok" }>> {
  return runAction(adminOnly, async (context) => {
    const result = await cancelScheduledCall(context.db, {
      workspaceId: context.workspace.id,
      scheduledCallId,
    });
    if (result.status === "ok") context.revalidate("/calls");
    return result;
  });
}
