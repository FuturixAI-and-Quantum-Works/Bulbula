import { Card, DeltaChip, Row, StatTile } from "@voxai/ui";
import { describeChange, type Change } from "../lib/analytics-format";
import { formatCount, formatDuration } from "../lib/format";
import type { UsageSummary } from "../lib/queries/usage";
import { wholeMinutes } from "../lib/usage-format";

/**
 * The four figures at the top of Usage: minutes on the line, calls, the average call, and
 * the caller audio that was heard.
 *
 * Every change is neutral. Whether more minutes is good news depends on what the workspace
 * wanted from its agents, so the chip reports the movement and leaves the judgement to the
 * reader, as the Talk time tile on Analytics does.
 */

function chip(change: Change | null) {
  if (change === null) return undefined;
  return (
    <DeltaChip direction={change.direction} sentiment="neutral">
      {change.label}
    </DeltaChip>
  );
}

function minutes(seconds: number): string {
  return `${formatCount(wholeMinutes(seconds))} min`;
}

export type UsageStatsProps = {
  summary: UsageSummary;
  previous: UsageSummary;
  /** How many days each window covers, for "the previous 30 days". */
  days: number;
};

export function UsageStats({ summary, previous, days }: UsageStatsProps) {
  const window = `previous ${days} ${days === 1 ? "day" : "days"}`;
  return (
    <Row gap="md" align="stretch" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
      <Card padding="md">
        <StatTile
          label="Minutes on the line"
          value={minutes(summary.talkSeconds)}
          delta={chip(describeChange(summary.talkSeconds, previous.talkSeconds))}
          detail={`${minutes(previous.talkSeconds)} in the ${window}`}
        />
      </Card>
      <Card padding="md">
        <StatTile
          label="Calls"
          value={formatCount(summary.calls)}
          delta={chip(describeChange(summary.calls, previous.calls))}
          detail={`${formatCount(previous.calls)} in the ${window}`}
        />
      </Card>
      <Card padding="md">
        <StatTile
          label="Average call"
          value={summary.averageSeconds === null ? "—" : formatDuration(summary.averageSeconds)}
          delta={
            summary.averageSeconds === null || previous.averageSeconds === null
              ? undefined
              : chip(describeChange(summary.averageSeconds, previous.averageSeconds))
          }
          detail={
            previous.averageSeconds === null
              ? "Over completed calls"
              : `${formatDuration(previous.averageSeconds)} in the ${window}`
          }
        />
      </Card>
      <Card padding="md">
        <StatTile
          label="Caller audio heard"
          value={minutes(summary.audioSeconds)}
          delta={chip(describeChange(summary.audioSeconds, previous.audioSeconds))}
          detail={`${minutes(previous.audioSeconds)} in the ${window}`}
        />
      </Card>
    </Row>
  );
}
