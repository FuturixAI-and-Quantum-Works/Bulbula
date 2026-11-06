import Link from "next/link";
import { LineChart, StackedBarChart } from "@voxai/ui";
import { formatAxisTime, formatChartDay, formatTotalTime } from "../../../lib/analytics-format";
import { callsHref } from "../../../lib/analytics-links";
import { OUTCOME_GROUPS, groupTotals, groupValues } from "../../../lib/analytics-outcomes";
import type { AnalyticsRange } from "../../../lib/analytics-range";
import { formatCount, formatLatency, formatPercent } from "../../../lib/format";
import type { AnalyticsData, DailyPoint } from "../../../lib/queries/analytics";
import { ChartPanel } from "./ChartPanel";

/**
 * The four charts over time, each its own panel so the page can pair them as the design
 * does. They share one column per day whatever their width, so a given day sits at the
 * same fraction of every chart and a dip in the answer rate can still be traced to the
 * calls that caused it.
 */

type PanelProps = { data: AnalyticsData; range: AnalyticsRange };

/** The columns every chart shares, so a given day reads the same in all of them. */
function columnFor(day: DailyPoint) {
  return {
    key: day.day,
    label: formatChartDay(day.date, "long"),
    shortLabel: formatChartDay(day.date, "short"),
  };
}

export function CallsOverTimePanel({ data, range }: PanelProps) {
  const totals = groupTotals(data.days.map((day) => day.statusCounts));
  return (
    <ChartPanel
      title="Calls over time"
      description="Calls per day, split by how they ended. Select a day to open those calls."
    >
      <StackedBarChart
        as={Link}
        label={`Calls per day by outcome, ${range.fromDay} to ${range.toDay}`}
        series={OUTCOME_GROUPS.map((group, index) => ({
          label: group.label,
          tone: group.tone,
          summary: formatCount(totals[index] ?? 0),
        }))}
        formatValue={formatCount}
        data={data.days.map((day) => ({
          ...columnFor(day),
          values: groupValues(day.statusCounts),
          href: callsHref({ from: day.day, to: day.day }),
          hrefLabel: "Open these calls",
        }))}
      />
    </ChartPanel>
  );
}

export function AnswerRatePanel({ data }: PanelProps) {
  return (
    <ChartPanel
      title="Answer rate"
      description="The share of each day's calls that were completed. Days with no calls have no rate."
    >
      <LineChart
        label="Answer rate per day"
        series={[{ label: "Answer rate", tone: "series4" }]}
        formatValue={formatPercent}
        maxValue={1}
        emptyText="No calls"
        data={data.days.map((day) => ({
          ...columnFor(day),
          values: [day.callCount === 0 ? null : day.answeredCount / day.callCount],
        }))}
      />
    </ChartPanel>
  );
}

export function TalkTimePanel({ data }: PanelProps) {
  return (
    <ChartPanel
      title="Talk time"
      description="Connected time per day, across every agent. Select a day to open those calls."
    >
      <StackedBarChart
        as={Link}
        label="Talk time per day"
        series={[{ label: "Talk time", tone: "accent" }]}
        formatValue={formatTotalTime}
        formatTick={formatAxisTime}
        data={data.days.map((day) => ({
          ...columnFor(day),
          values: [day.totalDurationSec],
          href: callsHref({ from: day.day, to: day.day }),
          hrefLabel: "Open these calls",
        }))}
      />
    </ChartPanel>
  );
}

export function ResponseTimePanel({ data }: PanelProps) {
  const { summary } = data;
  return (
    <ChartPanel
      title="Response time"
      description="How long callers wait for the agent to start speaking. The lines show the middle value of each call's median and 95th percentile across each day."
    >
      <LineChart
        label="Response time per day"
        series={[
          {
            label: "Median",
            tone: "accent",
            summary:
              summary.medianResponseMs === null
                ? undefined
                : formatLatency(summary.medianResponseMs),
          },
          {
            label: "Slowest (p95)",
            tone: "series2",
            dashed: true,
            summary:
              summary.p95ResponseMs === null ? undefined : formatLatency(summary.p95ResponseMs),
          },
        ]}
        formatValue={formatLatency}
        emptyText="No calls"
        data={data.days.map((day) => ({
          ...columnFor(day),
          values: [day.medianResponseMs, day.p95ResponseMs],
        }))}
      />
    </ChartPanel>
  );
}
