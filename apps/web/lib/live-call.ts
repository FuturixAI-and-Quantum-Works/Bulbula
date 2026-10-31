import type { CallStatus } from "@voxai/core";

/**
 * The live-call rule: which calls are happening right now.
 *
 * Every screen that shows a call as live, counts calls on the line or labels a stranded
 * row reads this module, so the sidebar's count, the Overview panel, the call log, the
 * agent list and the campaign pages cannot disagree about whether a call is happening.
 * The SQL form of the same rule is `liveCallCondition` in `queries/overview.ts`, built
 * from the statuses and the cutoff here.
 *
 * Pure, with no database import, so a client component can read it too.
 */

/** The statuses of a call that has started and not ended: ringing, or connected. */
export const LIVE_CALL_STATUSES = [
  "ringing",
  "in_progress",
] as const satisfies readonly CallStatus[];

/**
 * How old an unfinished call may be and still count as live.
 *
 * A call row can be stranded in `ringing` or `in_progress` if the engine dies mid-call.
 * Without a ceiling it would sit on the Overview as a live call for ever, with a timer
 * counting up past a day. Six hours is far beyond any call the engine allows.
 */
export const LIVE_CALL_MAX_AGE_HOURS = 6;

/** The oldest `created_at` a call can have and still be live at `now`. */
export function liveCallCutoff(now: Date): Date {
  return new Date(now.getTime() - LIVE_CALL_MAX_AGE_HOURS * 60 * 60 * 1000);
}

type CallState = { readonly status: CallStatus; readonly createdAt: Date };

function hasLiveStatus(status: CallStatus): boolean {
  return status === "ringing" || status === "in_progress";
}

/**
 * The rule for a call already in hand, such as the page of one call choosing between the
 * live screen and the finished one. It agrees with `liveCallCondition`, or a row the log
 * files under History would open as a live call.
 */
export function isLiveCall(call: CallState, now: Date): boolean {
  return hasLiveStatus(call.status) && call.createdAt.getTime() >= liveCallCutoff(now).getTime();
}

/**
 * A call whose row still says ringing or in progress but is past the live ceiling: the
 * engine never recorded its end. It is shown as "Unfinished" rather than as Live, which
 * would put a running clock on a call from months ago, or as any finished status, none
 * of which is known.
 */
export function isUnfinishedCall(call: CallState, now: Date): boolean {
  return hasLiveStatus(call.status) && !isLiveCall(call, now);
}
