import { callStatuses, isTerminalStatus, type CallDirection, type CallStatus } from "@voxai/core";

/**
 * The call status machine: which events move a call from which statuses, and where to.
 *
 * Pure, so the rules are tested without a database. `store/call.ts` applies them as one
 * guarded `UPDATE`, so the status the row has at write time decides, not one read earlier.
 *
 * ## Terminal statuses accept no event
 *
 * A terminal status is never overwritten, which is the load-bearing rule. Carriers send
 * `completed` after `no-answer` on the same call, and letting the later one win would turn
 * every unanswered call into a successful one in the dashboard. So every transition below
 * leaves only from open statuses.
 *
 * ## Carriers move a call between open statuses in any order
 *
 * Carriers do not guarantee webhook order: a `ringing` can arrive after the `in-progress`
 * it preceded. A carrier report is therefore accepted from any open status, as it always has
 * been. Forcing carrier statuses forward-only would be a change to this table plus tests.
 */

/** The statuses a call can still leave. Derived, so a new terminal status is picked up. */
export const openCallStatuses: readonly CallStatus[] = callStatuses.filter(
  (status) => !isTerminalStatus(status),
);

/**
 * Something that happened to a call. The record, not the caller, decides what it means.
 *
 * `session_ended` carries the session's outcome, which in practice is `completed`, `failed`
 * or `disconnected` (every `stop(...)` in session.ts). It is typed `CallStatus` because the
 * session types its outcome that way, and narrowing it there is a change to session.ts.
 */
export type CallEvent =
  | { readonly kind: "media_connected"; readonly direction: CallDirection }
  | { readonly kind: "carrier_accepted" }
  | { readonly kind: "carrier_reported"; readonly status: CallStatus }
  | { readonly kind: "web_abandoned" }
  | { readonly kind: "failed_before_session" }
  | { readonly kind: "session_ended"; readonly status: CallStatus };

export type Transition = { readonly from: readonly CallStatus[]; readonly to: CallStatus };

const queuedOnly: readonly CallStatus[] = ["queued"];

/** The status change an event asks for, or null when it changes no status. */
export function transitionFor(event: CallEvent): Transition | null {
  switch (event.kind) {
    case "media_connected":
      // A browser call has no carrier, so its media connecting is the moment it starts. A
      // carrier call is already `in_progress`, or its status webhook moves it there.
      return event.direction === "web" ? { from: queuedOnly, to: "in_progress" } : null;
    case "carrier_accepted":
      // "Queued means our worker has it, initiated means the carrier accepted it."
      return { from: queuedOnly, to: "initiated" };
    case "carrier_reported":
      return { from: openCallStatuses, to: event.status };
    case "web_abandoned":
      return { from: queuedOnly, to: "canceled" };
    case "failed_before_session":
      return { from: openCallStatuses, to: "failed" };
    case "session_ended":
      return { from: openCallStatuses, to: event.status };
  }
}

/** The status a call in `current` moves to on `event`, or null to leave it as it is. */
export function nextStatus(current: CallStatus, event: CallEvent): CallStatus | null {
  const transition = transitionFor(event);
  return transition !== null && transition.from.includes(current) ? transition.to : null;
}

/** The status a new call row is inserted with. */
export function initialStatus(direction: CallDirection): CallStatus {
  // An inbound call's caller is already connected by the carrier, so there is no ringing
  // state to report. An outbound call waits for the carrier; a browser call for its media.
  return direction === "inbound" ? "in_progress" : "queued";
}
