import { Card, DeltaChip, Row, StatTile, type DeltaSentiment } from "@voxai/ui";
import {
  describeChange,
  describePointChange,
  formatTotalTime,
  type Change,
} from "../../../lib/analytics-format";
import type { AnalyticsRange } from "../../../lib/analytics-range";
import { formatCount, formatLatency, formatPercent } from "../../../lib/format";
import type { AnalyticsData } from "../../../lib/queries/analytics";

/** A chip for a change, or nothing when there is none to report. */
function chip(change: Change | null, goodWhen: "up" | "down" | "neither") {
  if (change === null) return undefined;
  const sentiment: DeltaSentiment =
    change.direction === "flat" || goodWhen === "neither" || change.label === "New"
      ? "neutral"
      : change.direction === goodWhen
        ? "good"
        : "bad";
  return (
    <DeltaChip direction={change.direction} sentiment={sentiment}>
      {change.label}
    </DeltaChip>
  );
}

/**
 * A daily series for a sparkline, with quiet days carrying the last known value.
 *
 * A rate or a latency has no value on a day with no calls. Plotting that as zero would
 * draw a cliff the figure does not have, and dropping the day would squeeze the line.
 * Carrying the previous value forward keeps the shape and the length.
 */
function carryForward(values: readonly (number | null)[]): number[] {
  let last: number | null = null;
  const filled = values.map((value) => {
    if (value !== null) last = value;
    return last;
  });
  const first = filled.find((value) => value !== null) ?? 0;
  return filled.map((value) => value ?? first);
}

/** `formatLatency` gives "780ms" or "1.7s"; the digits and the unit are set apart in the tile. */
function latencyFigure(milliseconds: number) {
  const text = formatLatency(milliseconds);
  const unit = text.endsWith("ms") ? "ms" : "s";
  return { value: text.slice(0, text.length - unit.length), unit };
}

export function KpiRow({ data, range }: { data: AnalyticsData; range: AnalyticsRange }) {
  const { summary, previous, days } = data;
  const window = `previous ${range.days} ${range.days === 1 ? "day" : "days"}`;

  return (
    <Row gap="md" align="stretch" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
      <Card padding="md">
        <StatTile
          label="Calls"
          value={formatCount(summary.callCount)}
          delta={chip(describeChange(summary.callCount, previous.callCount), "up")}
          trend={days.map((day) => day.callCount)}
          detail={`${formatCount(previous.callCount)} in the ${window}`}
        />
      </Card>
      <Card padding="md">
        <StatTile
          label="Answer rate"
          value={summary.answerRate === null ? "—" : formatPercent(summary.answerRate)}
          delta={chip(describePointChange(summary.answerRate, previous.answerRate), "up")}
          trend={carryForward(
            days.map((day) => (day.callCount === 0 ? null : day.answeredCount / day.callCount)),
          )}
          detail={`${formatCount(summary.answeredCount)} of ${formatCount(summary.callCount)} calls completed`}
        />
      </Card>
      <Card padding="md">
        <StatTile
          label="Talk time"
          value={formatTotalTime(summary.totalDurationSec)}
          delta={chip(
            describeChange(summary.totalDurationSec, previous.totalDurationSec),
            "neither",
          )}
          trend={days.map((day) => day.totalDurationSec)}
          detail={
            summary.averageDurationSec === null
              ? "No completed calls"
              : `${formatTotalTime(summary.averageDurationSec)} average per completed call`
          }
        />
      </Card>
      <Card padding="md">
        <StatTile
          label="Median response"
          value={summary.medianResponseMs === null ? "—" : latencyFigure(summary.medianResponseMs).value}
          {...(summary.medianResponseMs === null
            ? {}
            : { unit: latencyFigure(summary.medianResponseMs).unit })}
          delta={
            summary.medianResponseMs === null || previous.medianResponseMs === null
              ? undefined
              : chip(describeChange(summary.medianResponseMs, previous.medianResponseMs), "down")
          }
          trend={carryForward(days.map((day) => day.medianResponseMs))}
          detail={
            summary.p95ResponseMs === null
              ? "No response times recorded"
              : `Slowest responses (p95) ${formatLatency(summary.p95ResponseMs)}`
          }
        />
      </Card>
    </Row>
  );
}
