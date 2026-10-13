import Link from "next/link";
import { BreakdownList, Row, Text, type BreakdownRow } from "@voxai/ui";
import { callsHref } from "../../../lib/analytics-links";
import { statusTone } from "../../../lib/analytics-outcomes";
import type { AnalyticsRange } from "../../../lib/analytics-range";
import { callDirectionLabel, callStatusLabel, hangupLabel } from "../../../lib/call-display";
import { formatCount, formatDuration, formatPercent } from "../../../lib/format";
import type { AnalyticsData } from "../../../lib/queries/analytics";
import { ChartPanel } from "./ChartPanel";

/** A row's fraction of the whole, zero when the whole is empty. */
function share(count: number, total: number): number {
  return total === 0 ? 0 : count / total;
}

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

/**
 * How the range's calls divide: by outcome, hang-up reason, agent and direction. Every
 * row opens the Calls list filtered to exactly those calls in this range.
 */
export function Breakdowns({ data, range }: { data: AnalyticsData; range: AnalyticsRange }) {
  const window = { from: range.fromDay, to: range.toDay };
  const statusTotal = data.statuses.reduce((sum, row) => sum + row.count, 0);
  const hangupTotal = data.hangups.reduce((sum, row) => sum + row.count, 0);
  const directionTotal = data.directions.reduce((sum, row) => sum + row.count, 0);
  const agentTotal = data.agents.reduce((sum, row) => sum + row.callCount, 0);

  return (
    <Row gap="lg" align="stretch" className="grid grid-cols-1 lg:grid-cols-2">
      <Breakdown
        title="By outcome"
        description="How each call ended."
        emptyText="No calls in this range."
        rows={data.statuses.map((row) => ({
          key: row.status,
          label: callStatusLabel(row.status),
          value: row.count,
          share: share(row.count, statusTotal),
          tone: statusTone(row.status),
          href: callsHref({ ...window, status: row.status }),
        }))}
      />
      <Breakdown
        title="By hang-up reason"
        description="Who or what ended the call, where a reason was recorded."
        emptyText="No hang-up reasons were recorded in this range."
        rows={data.hangups.map((row) => ({
          key: row.reason,
          label: hangupLabel(row.reason),
          value: row.count,
          share: share(row.count, hangupTotal),
          href: callsHref({ ...window, hangupReason: row.reason }),
        }))}
      />
      <Breakdown
        title="By agent"
        description="Which agents took the calls, and how often each one connected."
        emptyText="No agent took a processed call in this range."
        rows={data.agents.map((row) => ({
          key: row.agentId,
          label: row.agentName,
          value: row.callCount,
          share: share(row.callCount, agentTotal),
          detail:
            row.answeredCount === 0
              ? "No completed calls"
              : `${formatPercent(row.answeredCount / row.callCount)} completed · ${formatDuration(Math.round(row.totalDurationSec / row.answeredCount))} average`,
          href: callsHref({ ...window, agentId: row.agentId }),
        }))}
      />
      <Breakdown
        title="By direction"
        description="Calls the agents placed, received, or took in the browser."
        emptyText="No calls in this range."
        rows={data.directions.map((row) => ({
          key: row.direction,
          label: callDirectionLabel(row.direction),
          value: row.count,
          share: share(row.count, directionTotal),
          href: callsHref({ ...window, direction: row.direction }),
        }))}
      />
    </Row>
  );
}
