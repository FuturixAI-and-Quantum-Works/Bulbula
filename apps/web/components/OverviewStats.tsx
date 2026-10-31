import { Card, DeltaChip, Row, StatTile } from "@voxai/ui";
import { formatCount, formatDuration, formatLatency } from "../lib/format";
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

/** A figure split into its digits and its unit, so the unit can be set small beside it. */
type Figure = { readonly value: string; readonly unit?: string };

type Tile = {
  readonly key: keyof OverviewStatsData;
  readonly label: string;
  readonly kind: DeltaKind;
  readonly format: (value: number) => Figure;
  /** What the figure counts, shown when there is one. */
  readonly detail: (stats: OverviewStatsData) => string;
  /** Shown in place of `detail` when there is no figure. */
  readonly emptyDetail: string;
  /** Draws the figure as a share of a whole, under the number, in place of a trend. */
  readonly isShare?: true;
};

/** Talk time in minutes, or in hours once the minutes stop being a figure anyone reads. */
function talkTime(seconds: number): Figure {
  const minutes = Math.round(seconds / 60);
  if (minutes < 6000) return { value: formatCount(minutes), unit: "min" };
  return { value: formatCount(Math.round(minutes / 60)), unit: "hr" };
}

/** `formatLatency` gives "820ms" or "1.9s"; the digits and the unit are set apart here. */
function latency(milliseconds: number): Figure {
  const text = formatLatency(milliseconds);
  const unit = text.endsWith("ms") ? "ms" : "s";
  return { value: text.slice(0, text.length - unit.length), unit };
}

const TILES = [
  {
    key: "calls",
    label: "Calls, 24 hours",
    kind: "volume",
    format: (value): Figure => ({ value: formatCount(value) }),
    detail: () => "Placed and received",
    emptyDetail: "No calls in the last 24 hours",
  },
  {
    key: "talkTimeSec",
    label: "Talk time",
    kind: "duration",
    format: talkTime,
    detail: (stats) =>
      stats.averageDurationSec.value === null
        ? "Answered calls only"
        : `${formatDuration(stats.averageDurationSec.value)} average per answered call`,
    emptyDetail: "No answered calls yet",
  },
  {
    key: "answerRate",
    label: "Answer rate",
    kind: "rate",
    // One decimal, because a rate that moves a tenth of a point between looks is what
    // the delta chip beside it is measuring.
    format: (value): Figure => ({ value: `${Math.round(value * 1000) / 10}%` }),
    detail: () => "Answered over finished calls",
    emptyDetail: "No finished calls yet",
    isShare: true,
  },
  {
    key: "p50LatencyMs",
    label: "Median response",
    kind: "latency",
    format: latency,
    detail: () => "Caller stops to agent speaks",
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
        const chip = deltaChip(tile.kind, metric);
        const figure = metric.value === null ? null : tile.format(metric.value);
        const isShare = "isShare" in tile;
        return (
          <Card key={tile.key} padding="md" className="min-w-0">
            <StatTile
              label={tile.label}
              value={figure === null ? "—" : figure.value}
              detail={figure === null ? tile.emptyDetail : tile.detail(stats)}
              {...(figure?.unit === undefined ? {} : { unit: figure.unit })}
              {...(chip === undefined ? {} : { delta: chip })}
              {...(isShare && metric.value !== null
                ? { meter: { fraction: metric.value, label: tile.label } }
                : {})}
              {...(!isShare && hasTrend(metric) ? { trend: metric.series } : {})}
            />
          </Card>
        );
      })}
    </Row>
  );
}
