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
  { label: "Completed", tone: "series4", statuses: ["completed"] },
  { label: "No answer", tone: "series2", statuses: ["no_answer"] },
  { label: "Busy", tone: "accent", statuses: ["busy"] },
  { label: "Failed", tone: "series3", statuses: ["failed"] },
  {
    label: "Other",
    tone: "series5",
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

/** A group's total across a range, for the legend beside the chart. */
export function groupTotals(days: readonly Readonly<Record<CallStatus, number>>[]): number[] {
  return OUTCOME_GROUPS.map((group) =>
    days.reduce(
      (sum, counts) => sum + group.statuses.reduce((inner, status) => inner + counts[status], 0),
      0,
    ),
  );
}

/** The group's total for one day. */
export function groupValues(counts: Readonly<Record<CallStatus, number>>): number[] {
  return OUTCOME_GROUPS.map((group) =>
    group.statuses.reduce((sum, status) => sum + counts[status], 0),
  );
}

/** The colour a status carries in the outcome breakdown: its group's. */
export function statusTone(status: CallStatus): ChartTone {
  const group = OUTCOME_GROUPS.find((candidate) => candidate.statuses.includes(status));
  return group?.tone ?? "series5";
}
