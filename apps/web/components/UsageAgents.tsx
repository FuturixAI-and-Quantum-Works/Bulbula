import Link from "next/link";
import {
  Card,
  Heading,
  LineChart,
  SeriesSwatch,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  TextLink,
  type ChartTone,
  type LineDatum,
  type LineSeries,
} from "@voxai/ui";
import { formatChartDay } from "../lib/analytics-format";
import { formatCount, formatDuration } from "../lib/format";
import type { AgentUsage, UsageData } from "../lib/queries/usage";
import { wholeMinutes } from "../lib/usage-format";
import { UsageShare } from "./UsageShare";

/**
 * Minutes on the line each day, by agent, and the same agents in a table.
 *
 * The chart draws the four busiest agents and folds the rest into one "Other agents" line,
 * since a line per agent stops being readable past a handful. The table lists every agent,
 * so nothing the chart folded away is hidden. A swatch beside each charted agent matches its
 * row to its line; an agent that is only in "Other agents" gets the neutral swatch.
 */

/** The busiest agents that get a line of their own. */
const CHARTED = 4;

const AGENT_TONES = [
  "accent",
  "series2",
  "series3",
  "series4",
] as const satisfies readonly ChartTone[];

function minutesLabel(minutes: number): string {
  return `${formatCount(Math.round(minutes))} min`;
}

function toMinutes(seconds: number): number {
  return seconds / 60;
}

export type UsageAgentsProps = {
  data: UsageData;
};

export function UsageAgents({ data }: UsageAgentsProps) {
  const { agents, days, summary } = data;
  const charted = agents.slice(0, CHARTED);
  const others = agents.slice(CHARTED);

  const series: LineSeries[] = [
    ...charted.map((agent, index): LineSeries => ({
      label: agent.agentName,
      tone: AGENT_TONES[index] ?? "neutral",
    })),
    ...(others.length === 0 ? [] : [{ label: "Other agents", tone: "neutral" as const }]),
  ];

  const points: LineDatum[] = days.map((day, index) => {
    const date = new Date(`${day}T00:00:00Z`);
    const otherSeconds = others.reduce(
      (sum, agent) => sum + (agent.dailyTalkSeconds[index] ?? 0),
      0,
    );
    return {
      key: day,
      label: formatChartDay(date, "long"),
      shortLabel: formatChartDay(date, "short"),
      values: [
        ...charted.map((agent) => toMinutes(agent.dailyTalkSeconds[index] ?? 0)),
        ...(others.length === 0 ? [] : [toMinutes(otherSeconds)]),
      ],
    };
  });

  const toneFor = (agent: AgentUsage): ChartTone => {
    const position = charted.indexOf(agent);
    return position === -1 ? "neutral" : (AGENT_TONES[position] ?? "neutral");
  };

  return (
    <Card as="section" aria-labelledby="usage-per-day">
      <Stack gap="lg">
        <Stack gap="xs">
          <Heading level={2} size="sm" id="usage-per-day">
            Minutes per day, by agent
          </Heading>
          <Text size="sm" tone="muted">
            Minutes on the line. Each point is one day, read in UTC.
          </Text>
        </Stack>

        <LineChart
          label="Minutes on the line per day, by agent"
          series={series}
          data={points}
          formatValue={minutesLabel}
          formatTick={(value) => formatCount(Math.round(value))}
        />

        <Table caption="Usage by agent">
          <TableHead>
            <TableRow>
              <TableHeaderCell>Agent</TableHeaderCell>
              <TableHeaderCell align="end">Calls</TableHeaderCell>
              <TableHeaderCell align="end">Minutes</TableHeaderCell>
              <TableHeaderCell align="end">Average</TableHeaderCell>
              <TableHeaderCell>Share of minutes</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {agents.map((agent) => (
              <TableRow key={agent.agentId}>
                <TableCell>
                  <Text as="span" size="sm" weight="medium">
                    <SeriesSwatch tone={toneFor(agent)} className="me-2" />
                    <TextLink as={Link} href={`/agents/${agent.agentId}`}>
                      {agent.agentName}
                    </TextLink>
                  </Text>
                </TableCell>
                <TableCell align="end" tabular>
                  {formatCount(agent.calls)}
                </TableCell>
                <TableCell align="end" tabular>
                  {formatCount(wholeMinutes(agent.talkSeconds))}
                </TableCell>
                <TableCell align="end" tabular>
                  {agent.averageSeconds === null ? "—" : formatDuration(agent.averageSeconds)}
                </TableCell>
                <TableCell>
                  <UsageShare
                    part={agent.talkSeconds}
                    total={summary.talkSeconds}
                    label={`${agent.agentName}'s share of minutes`}
                  />
                </TableCell>
              </TableRow>
            ))}
            <TableRow>
              <TableCell>
                <Text as="span" size="sm" weight="semibold">
                  All agents
                </Text>
              </TableCell>
              <TableCell align="end" tabular>
                {formatCount(summary.calls)}
              </TableCell>
              <TableCell align="end" tabular>
                {formatCount(wholeMinutes(summary.talkSeconds))}
              </TableCell>
              <TableCell align="end" tabular>
                {summary.averageSeconds === null ? "—" : formatDuration(summary.averageSeconds)}
              </TableCell>
              <TableCell>
                <Text as="span" size="data" mono>
                  100%
                </Text>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </Stack>
    </Card>
  );
}
