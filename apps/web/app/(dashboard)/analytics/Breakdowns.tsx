import Link from "next/link";
import type { CallDirection } from "@voxai/core";
import { BreakdownList, Text, type BreakdownRow, type ChartTone } from "@voxai/ui";
import { callsHref } from "../../../lib/analytics-links";
import { statusTone } from "../../../lib/analytics-outcomes";
import type { AnalyticsRange } from "../../../lib/analytics-range";
import { callDirectionLabel, callStatusLabel, hangupLabel } from "../../../lib/call-display";
import { formatCount, formatDuration, formatPercent } from "../../../lib/format";
import type { AnalyticsData } from "../../../lib/queries/analytics";
import { ChartPanel } from "./ChartPanel";

/**
 * How the range's calls divide: by outcome, hang-up reason, agent and direction. Every
 * row opens the Calls list filtered to exactly those calls in this range. Each is its
 * own panel so the page can pair them as the design does.
 */

type PanelProps = { data: AnalyticsData; range: AnalyticsRange };

/** A row's fraction of the whole, zero when the whole is empty. */
function share(count: number, total: number): number {
  return total === 0 ? 0 : count / total;
}

/** The three ways a call can run, each in its own colour of the shared palette. */
const DIRECTION_TONE = {
  outbound: "accent",
  inbound: "series2",
  web: "series5",
} as const satisfies Record<CallDirection, ChartTone>;

function Breakdown({
  title,
  description,
  emptyText,
  rows,
}: {
  title: string;
  description: string;
  emptyText: string;
  rows: readonly BreakdownRow[];
}) {
  return (
    <ChartPanel title={title} description={description}>
      {rows.length === 0 ? (
        <Text size="sm" tone="subtle">
          {emptyText}
        </Text>
      ) : (
        <BreakdownList as={Link} rows={rows} label={title} unit="calls" formatValue={formatCount} />
      )}
    </ChartPanel>
  );
}

export function OutcomePanel({ data, range }: PanelProps) {
  const total = data.statuses.reduce((sum, row) => sum + row.count, 0);
  return (
    <Breakdown
      title="By outcome"
      description="How each call ended. Select a row to open those calls."
      emptyText="No calls in this range."
      rows={data.statuses.map((row) => ({
        key: row.status,
        label: callStatusLabel(row.status),
        value: row.count,
        share: share(row.count, total),
        tone: statusTone(row.status),
        href: callsHref({ from: range.fromDay, to: range.toDay, status: row.status }),
      }))}
    />
  );
}

export function HangupPanel({ data, range }: PanelProps) {
  const total = data.hangups.reduce((sum, row) => sum + row.count, 0);
  return (
    <Breakdown
      title="By hang-up reason"
      description="Who or what ended the call, where a reason was recorded."
      emptyText="No hang-up reasons were recorded in this range."
      rows={data.hangups.map((row) => ({
        key: row.reason,
        label: hangupLabel(row.reason),
        value: row.count,
        share: share(row.count, total),
        href: callsHref({ from: range.fromDay, to: range.toDay, hangupReason: row.reason }),
      }))}
    />
  );
}

export function AgentPanel({ data, range }: PanelProps) {
  const total = data.agents.reduce((sum, row) => sum + row.callCount, 0);
  return (
    <Breakdown
      title="By agent"
      description="Which agents took the calls, and how often each one connected."
      emptyText="No agent took a processed call in this range."
      rows={data.agents.map((row) => ({
        key: row.agentId,
        label: row.agentName,
        value: row.callCount,
        share: share(row.callCount, total),
        detail:
          row.answeredCount === 0
            ? "No completed calls"
            : `${formatPercent(row.answeredCount / row.callCount)} completed · ${formatDuration(Math.round(row.totalDurationSec / row.answeredCount))} average`,
        href: callsHref({ from: range.fromDay, to: range.toDay, agentId: row.agentId }),
      }))}
    />
  );
}

export function DirectionPanel({ data, range }: PanelProps) {
  const total = data.directions.reduce((sum, row) => sum + row.count, 0);
  return (
    <Breakdown
      title="By direction"
      description="Calls the agents placed, received, or took in the browser. Select a direction to open those calls."
      emptyText="No calls in this range."
      rows={data.directions.map((row) => ({
        key: row.direction,
        label: callDirectionLabel(row.direction),
        value: row.count,
        share: share(row.count, total),
        tone: DIRECTION_TONE[row.direction],
        href: callsHref({ from: range.fromDay, to: range.toDay, direction: row.direction }),
      }))}
    />
  );
}
