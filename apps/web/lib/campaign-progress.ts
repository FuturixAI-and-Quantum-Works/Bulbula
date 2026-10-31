import type { CampaignProgress, CampaignStatus } from "@voxai/core";

/**
 * How a campaign's contacts are drawn in a progress bar, and how many count as "called".
 *
 * One place, because the list row and the detail page draw the same bar and a contact
 * that sits in a different segment on each is a number nobody can reconcile.
 */

export type ProgressPart = {
  readonly key: "reached" | "calling" | "not-reached" | "skipped" | "never-called";
  readonly value: number;
  readonly label: string;
  readonly tone: "success" | "live" | "danger" | "warning";
  /** True for the calls in flight, which the bar draws moving. */
  readonly active: boolean;
};

/**
 * The coloured parts of the bar, in the order a contact moves through them.
 *
 * What is left over, the contacts still waiting, is not a part: it stays as empty track,
 * which is what makes "428 still to call" readable as space. The exception is a stopped
 * campaign, where nothing is waiting any more. Its unfinished contacts will never be
 * called, and drawing them as empty track would read as a campaign that is merely slow,
 * so they become an amber part of their own.
 *
 * Order follows the contact lifecycle rather than size. A bar whose segments reorder as
 * the numbers change is one the eye cannot track between refreshes.
 */
export function progressParts(
  progress: CampaignProgress,
  status: CampaignStatus,
): readonly ProgressPart[] {
  return [
    { key: "reached", value: progress.done, label: "reached", tone: "success", active: false },
    {
      key: "calling",
      value: progress.dialing,
      label: "calling now",
      tone: "live",
      // Only animate when calls are genuinely in flight. A pulsing segment on a paused
      // campaign claims activity that has stopped.
      active: status === "running",
    },
    {
      key: "not-reached",
      value: progress.failed,
      label: "not reached",
      tone: "danger",
      active: false,
    },
    { key: "skipped", value: progress.skipped, label: "skipped", tone: "warning", active: false },
    ...(status === "aborted"
      ? [
          {
            key: "never-called",
            value: progress.pending,
            label: "never called",
            tone: "warning",
            active: false,
          } as const,
        ]
      : []),
  ];
}

/**
 * Progress with `dialing` held to the calls that are really on the line.
 *
 * A contact stays `dialing` until its call reaches a terminal status, so a call stranded
 * in `in_progress` keeps its contact there for good. `liveCalls` is counted by the shared
 * live rule (ringing or connected, under six hours old); contacts beyond it are not on
 * the phone, and they go back to `pending`, where the reconciler will pick them up.
 */
export function withLiveCalls(progress: CampaignProgress, liveCalls: number): CampaignProgress {
  const dialing = Math.min(progress.dialing, liveCalls);
  return {
    ...progress,
    dialing,
    pending: progress.pending + (progress.dialing - dialing),
  };
}

/** Contacts a dial has been attempted for: finished either way, or on the line now. */
export function calledCount(progress: CampaignProgress): number {
  return progress.done + progress.failed + progress.dialing;
}
