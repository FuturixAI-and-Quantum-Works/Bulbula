import type { StatusTone } from "@voxai/ui";
import type { CampaignStatus, ContactStatus } from "@voxai/core";

/**
 * How a campaign's states are named and coloured in the dashboard.
 *
 * One module rather than a `switch` in each page, because the campaigns list and the
 * campaign detail page must agree: the same campaign reading "Running" in a list and
 * "In progress" on its own page looks like two different things.
 *
 * Every entry pairs a tone with a distinct word. The tone is never the only channel —
 * `AGENTS.md` §8 — so the label has to be legible on its own, which rules out reusing
 * "Stopped" for both `paused` and `aborted`.
 */

export type StatusPresentation = {
  readonly label: string;
  readonly tone: StatusTone;
  /**
   * What the state means for the phones, in a clause. Shown beside the badge on the
   * detail page, because "aborted" tells an operator the campaign stopped but not
   * whether the remaining contacts will ever be called.
   */
  readonly meaning: string;
};

/**
 * Campaign states.
 *
 * The distinction the labels have to carry is `paused` versus `aborted`: both are
 * stopped, and only one is resumable. Getting that wrong means someone abandons a
 * campaign they could have resumed, or waits for one that will never continue.
 */
export const campaignStatusPresentation = {
  draft: {
    label: "Draft",
    tone: "neutral",
    meaning: "Not dialling. Add contacts and start it when you are ready.",
  },
  scheduled: {
    label: "Scheduled",
    tone: "info",
    meaning: "Waiting for its start time. Nothing has been dialled yet.",
  },
  running: {
    label: "Running",
    // Blue and pulsing: a running campaign is a live thing, the same as a live call.
    tone: "live",
    meaning: "Dialling now, within each contact's calling window.",
  },
  paused: {
    label: "Paused",
    tone: "warning",
    meaning: "Stopped by hand, and resumable. Progress is kept.",
  },
  completed: {
    label: "Completed",
    tone: "success",
    meaning: "Every contact reached a final state.",
  },
  aborted: {
    label: "Stopped",
    tone: "danger",
    meaning: "Cancelled. The remaining contacts will not be called.",
  },
} as const satisfies Record<CampaignStatus, StatusPresentation>;

/**
 * Contact states.
 *
 * `skipped` is the one worth labelling carefully: it means the campaign decided not
 * to call this person at all — an unusable number, or a calling window that could not
 * be evaluated — which is different from having tried and failed. An operator reading
 * "failed" for both would go looking for a carrier problem that is not there.
 */
export const contactStatusPresentation = {
  pending: {
    label: "Waiting",
    tone: "neutral",
    meaning: "Not yet dialled, or waiting out a retry interval.",
  },
  dialing: {
    label: "Calling now",
    tone: "live",
    meaning: "A call is in flight right now.",
  },
  done: {
    label: "Reached",
    tone: "success",
    meaning: "The call connected and ran to the end.",
  },
  failed: {
    label: "Not reached",
    tone: "danger",
    meaning: "Every attempt was used without connecting.",
  },
  skipped: {
    label: "Skipped",
    tone: "warning",
    meaning: "Never dialled — an unusable number, or a window that could not be applied.",
  },
} as const satisfies Record<ContactStatus, StatusPresentation>;

/**
 * Which campaign states a control may move a campaign to.
 *
 * Declared as data rather than as conditions inside the page, so the buttons a user
 * sees and the transitions the server action permits are derived from one table. The
 * alternative is a UI offering "Resume" on a completed campaign and a server action
 * that rejects it, which reads as a broken button.
 *
 * `completed` has no entry: a campaign whose every contact is finished has nothing to
 * resume, and re-running it is a new campaign rather than a state change on this one.
 *
 * A draft cannot be stopped. Nothing has been dialled, so there is nothing to stop; a
 * draft nobody wants is deleted, which `deletableCampaignStatuses` allows.
 */
export const allowedCampaignTransitions = {
  draft: ["running"],
  scheduled: ["running", "paused", "aborted"],
  running: ["paused", "aborted"],
  paused: ["running", "aborted"],
  completed: [],
  aborted: [],
} as const satisfies Record<CampaignStatus, readonly CampaignStatus[]>;

/**
 * The states a campaign may be deleted from.
 *
 * Never one that is dialling or could dial again: a running, scheduled or paused
 * campaign has to be stopped first, so deleting is never the way a campaign with
 * calls in flight disappears from under the worker.
 */
export const deletableCampaignStatuses = [
  "draft",
  "completed",
  "aborted",
] as const satisfies readonly CampaignStatus[];

/** Whether a campaign may be deleted in its current state. */
export function canDeleteCampaign(status: CampaignStatus): boolean {
  const deletable: readonly CampaignStatus[] = deletableCampaignStatuses;
  return deletable.includes(status);
}

/** Whether a campaign may move to `next`. */
export function canTransition(from: CampaignStatus, next: CampaignStatus): boolean {
  // A `readonly CampaignStatus[]` accepts any member as an argument, where the
  // literal tuple would only accept its own — which is why the table is typed with
  // `satisfies` rather than annotated.
  const allowed: readonly CampaignStatus[] = allowedCampaignTransitions[from];
  return allowed.includes(next);
}

/**
 * The columns one status transition writes.
 *
 * A named contract rather than conditional spreads inside `.set()`, because which
 * timestamps a transition touches is the substance of the transition and a spread hides
 * it. The two rules it encodes:
 *
 * - `startedAt` is written only on a *first* start. Resuming a paused campaign must not
 *   overwrite when it actually began, or the campaign's own duration becomes a lie.
 * - `completedAt` is written when a campaign is stopped for good, since that is when it
 *   stopped — the worker writes it on natural completion by its own path.
 *
 * A key that is absent is left alone by Drizzle, which is what makes this safe; an
 * explicit `null` would erase a real value.
 */
export type CampaignStatusUpdate = {
  status: CampaignStatus;
  startedAt?: Date;
  completedAt?: Date;
};

export function statusUpdate(params: {
  readonly next: CampaignStatus;
  readonly from: CampaignStatus;
  readonly now: Date;
}): CampaignStatusUpdate {
  const update: CampaignStatusUpdate = { status: params.next };

  if (params.next === "running" && params.from !== "paused") {
    update.startedAt = params.now;
  }
  if (params.next === "aborted") {
    update.completedAt = params.now;
  }

  return update;
}
