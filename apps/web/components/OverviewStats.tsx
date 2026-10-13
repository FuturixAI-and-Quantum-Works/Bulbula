import { Card, DeltaChip, Row, StatTile } from "@voxai/ui";
import { formatCount, formatDuration, formatLatency, formatPercent } from "../lib/format";
import {
  computeDelta,
  type DeltaKind,
  type OverviewStats as OverviewStatsData,
  type StatMetric,
} from "../lib/overview-metrics";

/**
 * The four headline figures for the last 24 hours.
 *
 * Each says what it measures in its own caption, because a bare "62%" invites the
 * question of 62% of what. None of them is money: this product has no billing.
 *
 * A figure with nothing behind it shows a dash and says why, rather than a zero. An
 * answer rate of 0% claims every call went unanswered; no calls claims nothing.
 */

export type OverviewStatsProps = {
  stats: OverviewStatsData;
};

type Tile = {
  readonly key: keyof OverviewStatsData;
  readonly label: string;
  readonly kind: DeltaKind;
  readonly format: (value: number) => string;
  /** What the figure counts, shown when there is one. */
  readonly detail: string;
  /** Shown in place of `detail` when there is no figure. */
  readonly emptyDetail: string;
};

const TILES = [
  {
    key: "calls",
    label: "Calls",
    kind: "volume",
    format: formatCount,
    detail: "Placed and received, last 24 hours",
    emptyDetail: "No calls in the last 24 hours",
  },
  {
    key: "answerRate",
    label: "Answer rate",
    kind: "rate",
    format: formatPercent,
    detail: "Answered over finished calls",
    emptyDetail: "No finished calls yet",
  },
  {
    key: "averageDurationSec",
    label: "Average duration",
    kind: "duration",
    format: formatDuration,
    detail: "Answered calls only",
    emptyDetail: "No answered calls yet",
  },
  {
    key: "p50LatencyMs",
    label: "Response time, p50",
    kind: "latency",
    format: formatLatency,
    detail: "Caller stops to agent speaks",
    emptyDetail: "No measured turns yet",
  },
] as const satisfies readonly Tile[];

function deltaChip(kind: DeltaKind, metric: StatMetric) {
  const delta = computeDelta(kind, metric.value, metric.previous);
  if (delta === null) return undefined;
  return (
    <DeltaChip direction={delta.direction} sentiment={delta.sentiment}>
      {delta.label}
    </DeltaChip>
  );
}

/**
 * Whether the trend has a shape worth drawing. A day of zeros is a flat rule that
 * looks like a chart with nothing in it, and the figure beside it already says zero.
 */
function hasTrend(metric: StatMetric): boolean {
  return metric.value !== null && metric.series.length >= 2 && metric.series.some((p) => p !== 0);
}

export function OverviewStats({ stats }: OverviewStatsProps) {
  return (
    <Row gap="md" align="stretch" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
      {TILES.map((tile) => {
        const metric = stats[tile.key];
        const hasValue = metric.value !== null;
        const chip = deltaChip(tile.kind, metric);
        return (
          <Card key={tile.key} className="min-w-0">
            <StatTile
              label={tile.label}
              value={metric.value === null ? "—" : tile.format(metric.value)}
              detail={hasValue ? tile.detail : tile.emptyDetail}
              {...(chip === undefined ? {} : { delta: chip })}
              {...(hasTrend(metric) ? { trend: metric.series } : {})}
            />
          </Card>
        );
      })}
    </Row>
  );
}
