import type { CallStatus } from "@voxai/core";
import type { ChartTone } from "@voxai/ui";

/**
 * How twelve call statuses fold into the five a chart can tell apart.
 *
 * Past five categories a reader cannot hold the legend in their head, so the chart
 * names the four outcomes that matter on their own and folds the rest into "Other". The
 * outcome breakdown beside it lists every status, each with its own drill-through, so
 * nothing is hidden, only grouped where a bar is too small to show it.
 */

export type OutcomeGroup = {
  readonly label: string;
  readonly tone: ChartTone;
  /** The statuses this group counts. */
  readonly statuses: readonly CallStatus[];
};

export const OUTCOME_GROUPS: readonly OutcomeGroup[] = [
  { label: "Completed", tone: "success", statuses: ["completed"] },
  { label: "No answer", tone: "warning", statuses: ["no_answer"] },
  { label: "Busy", tone: "neutral", statuses: ["busy"] },
  { label: "Failed", tone: "danger", statuses: ["failed"] },
  {
    label: "Other",
    tone: "subtle",
    statuses: [
      "rejected",
      "disconnected",
      "canceled",
      "in_progress",
      "ringing",
      "initiated",
      "queued",
      "scheduled",
    ],
  },
];

/** The group's total for one day. */
export function groupValues(counts: Readonly<Record<CallStatus, number>>): number[] {
  return OUTCOME_GROUPS.map((group) =>
    group.statuses.reduce((sum, status) => sum + counts[status], 0),
  );
}

/** The colour a status carries in the outcome breakdown: its group's. */
export function statusTone(status: CallStatus): ChartTone {
  const group = OUTCOME_GROUPS.find((candidate) => candidate.statuses.includes(status));
  return group?.tone ?? "subtle";
}
