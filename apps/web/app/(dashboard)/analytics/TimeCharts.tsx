import Link from "next/link";
import { LineChart, Stack, StackedBarChart } from "@voxai/ui";
import { formatAxisTime, formatChartDay, formatTotalTime } from "../../../lib/analytics-format";
import { callsHref } from "../../../lib/analytics-links";
import { OUTCOME_GROUPS, groupValues } from "../../../lib/analytics-outcomes";
import type { AnalyticsRange } from "../../../lib/analytics-range";
import { formatCount, formatLatency, formatPercent } from "../../../lib/format";
import type { AnalyticsData, DailyPoint } from "../../../lib/queries/analytics";
import { ChartPanel } from "./ChartPanel";

/** The columns every chart shares, so a given day reads the same in all of them. */
function columnFor(day: DailyPoint) {
  return {
    key: day.day,
    label: formatChartDay(day.date, "long"),
    shortLabel: formatChartDay(day.date, "short"),
  };
}

/**
 * The four charts over time. Stacked full width on purpose: they share one column per
 * day, so a dip in the answer rate can be traced straight up to the calls that caused
 * it, which two charts side by side at different widths cannot offer.
 */
export function TimeCharts({ data, range }: { data: AnalyticsData; range: AnalyticsRange }) {
  return (
    <Stack gap="lg">
      <ChartPanel
        title="Calls over time"
        description="Calls per day, split by how they ended. Select a day to open those calls."
      >
        <StackedBarChart
          as={Link}
          label={`Calls per day by outcome, ${range.fromDay} to ${range.toDay}`}
          series={OUTCOME_GROUPS}
          formatValue={formatCount}
          data={data.days.map((day) => ({
            ...columnFor(day),
            values: groupValues(day.statusCounts),
            href: callsHref({ from: day.day, to: day.day }),
            hrefLabel: "Open these calls",
          }))}
        />
      </ChartPanel>

      <ChartPanel
        title="Answer rate"
        description="The share of each day's calls that were completed. Days with no calls have no rate."
      >
        <LineChart
          label="Answer rate per day"
          series={[{ label: "Answer rate", tone: "success" }]}
          formatValue={formatPercent}
          maxValue={1}
          emptyText="No calls"
          data={data.days.map((day) => ({
            ...columnFor(day),
            values: [day.callCount === 0 ? null : day.answeredCount / day.callCount],
          }))}
        />
      </ChartPanel>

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

      <ChartPanel
        title="Response time"
        description="How long callers wait for the agent to start speaking. Each call has its own median and 95th percentile; the lines show the middle value of those across each day's calls."
      >
        <LineChart
          label="Response time per day"
          series={[
            { label: "Median", tone: "accent" },
            { label: "Slowest (p95)", tone: "warning" },
          ]}
          formatValue={formatLatency}
          emptyText="No calls"
          data={data.days.map((day) => ({
            ...columnFor(day),
            values: [day.medianResponseMs, day.p95ResponseMs],
          }))}
        />
      </ChartPanel>
    </Stack>
  );
}
