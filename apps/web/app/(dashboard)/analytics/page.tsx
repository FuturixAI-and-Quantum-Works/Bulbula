import type { Metadata } from "next";
import Link from "next/link";
import { Analytics01Icon } from "@hugeicons/core-free-icons";
import {
  BarChart,
  ButtonLink,
  Card,
  DescriptionList,
  Divider,
  EmptyState,
  Heading,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  StatTile,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
} from "@voxai/ui";
import {
  formatCost,
  formatCount,
  formatDayLabel,
  formatDuration,
  formatPercent,
} from "../../../lib/format";
import { ANALYTICS_DAYS, formatChange, getAnalytics } from "../../../lib/queries/analytics";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Analytics" };

/**
 * Analytics across calls.
 *
 * Distinct from the overview on purpose. The overview answers "what is happening
 * now"; this answers "is it getting better", which needs a date range and a
 * comparison rather than a live count. Two questions, two surfaces — a single page
 * trying to do both ends up refreshing a trend chart every second.
 *
 * ## Read from the rollup, never from `call`
 *
 * Every figure here comes from `daily_usage`. A workspace with a year of history has
 * millions of call rows, and summing them per page view is both slow and wasteful
 * when the answer for any day but today can never change. The cost of that is
 * precision — the rollup holds counts, durations, and money and nothing else — and
 * the honest consequence is that questions it cannot answer are not on this page,
 * rather than being answered by a query that gets slower as a customer succeeds.
 *
 * The workspace total is a `SUM` over per-agent rows rather than a stored
 * null-agent row, which is what `daily_usage`'s own schema comment asks for. See
 * `lib/queries/analytics.ts`.
 *
 * ## The charts are divs
 *
 * No charting library. Every one ships its own colors, fonts, and pixel dimensions,
 * which is exactly the token bypass AGENTS.md §3 forbids, and the ones that accept a
 * theme accept it as hex strings. `BarChart` is a row of boxes whose heights come
 * from the data and whose colors come from the theme, and it renders an accessible
 * table of the same numbers underneath — which a canvas-based library does not.
 */
export default async function AnalyticsPage() {
  const { workspace } = await requireWorkspace("/analytics");
  const analytics = await getAnalytics(workspace.id);

  const { summary, previous, days, agents } = analytics;

  // Nothing has ever been rolled up. Distinct from a quiet month, which still has
  // rows and should render a chart of zeros rather than an empty state.
  if (summary.callCount === 0 && previous.callCount === 0) {
    return (
      <PageBody>
        <PageHeader
          title="Analytics"
          description="How calls are going over time: answer rates, duration, cost, and how each agent compares."
        />
        <Card padding="none" elevation="flat">
          <EmptyState
            icon={<Icon icon={Analytics01Icon} size="display" />}
            title="Nothing to chart yet"
            description="Once calls have run, this shows call volume and answer rate over the last 30 days, average duration, what it all cost, and how each agent compares."
            action={
              <ButtonLink as={Link} href="/calls" variant="secondary">
                View call history
              </ButtonLink>
            }
          />
        </Card>
      </PageBody>
    );
  }

  /**
   * The volume chart's data.
   *
   * `answeredCount` rides along as the stacked sub-value, so one chart shows both
   * how many calls there were and how many were answered. Two charts side by side
   * would make the reader compare bar heights across a gap, which is the comparison
   * a stack removes.
   */
  const volumeData = days.map((point) => ({
    // The full date is the accessible table's row header, so it has to be
    // unambiguous rather than the axis's short form.
    label: formatDayLabel(point.date, workspace.timezone),
    value: point.callCount,
    subValue: point.answeredCount,
  }));

  const costData = days.map((point) => ({
    label: formatDayLabel(point.date, workspace.timezone),
    value: point.totalCostMicros,
  }));

  const callChange = formatChange(summary.callCount, previous.callCount);
  const costChange = formatChange(summary.totalCostMicros, previous.totalCostMicros);

  return (
    <PageBody wide>
      <PageHeader
        title="Analytics"
        description={`Call activity across ${workspace.name} over the last ${ANALYTICS_DAYS} days, against the ${ANALYTICS_DAYS} before it.`}
      />

      <Row gap="md" align="stretch" className="grid grid-cols-2 lg:grid-cols-4">
        <Card elevation="flat">
          <StatTile
            label="Calls"
            value={formatCount(summary.callCount)}
            detail={
              callChange === null
                ? "Placed and received"
                : `${callChange} against the previous ${ANALYTICS_DAYS} days`
            }
          />
        </Card>
        <Card elevation="flat">
          <StatTile
            label="Answer rate"
            value={summary.answerRate === null ? "—" : formatPercent(summary.answerRate)}
            // Says what the denominator is, because an answer rate is meaningless
            // without knowing what counted as answered.
            detail={`${formatCount(summary.answeredCount)} of ${formatCount(summary.callCount)} connected`}
          />
        </Card>
        <Card elevation="flat">
          <StatTile
            label="Average duration"
            value={
              summary.averageDurationSec === null
                ? "—"
                : formatDuration(summary.averageDurationSec)
            }
            detail="Across answered calls only"
          />
        </Card>
        <Card elevation="flat">
          <StatTile
            label="Spend"
            value={formatCost(summary.totalCostMicros)}
            detail={
              summary.averageCostMicros === null
                ? "Transcription, model, speech, and carrier"
                : `${formatCost(summary.averageCostMicros)} per call on average`
            }
          />
        </Card>
      </Row>

      <Card elevation="flat">
        <Stack gap="lg">
          <Stack gap="xs">
            <Heading level={2} size="sm">
              Call volume
            </Heading>
            <Text size="sm" tone="muted">
              Total calls per day, with the answered portion shown darker inside each bar.
            </Text>
          </Stack>
          <BarChart
            data={volumeData}
            label={`Calls per day over the last ${ANALYTICS_DAYS} days`}
            valueLabel="Calls"
            subValueLabel="Answered"
            formatValue={(value) => formatCount(value)}
            // Thirty labels do not fit on a phone and barely fit on a laptop, so
            // every fifth is drawn. The accessible table still names every day.
            labelEvery={5}
          />
        </Stack>
      </Card>

      <Row gap="lg" align="stretch" className="grid grid-cols-1 lg:grid-cols-2">
        <Card elevation="flat">
          <Stack gap="lg">
            <Stack gap="xs">
              <Heading level={2} size="sm">
                Spend
              </Heading>
              <Text size="sm" tone="muted">
                {costChange === null
                  ? "What calls cost each day."
                  : `What calls cost each day. ${costChange} against the previous ${ANALYTICS_DAYS} days.`}
              </Text>
            </Stack>
            <BarChart
              data={costData}
              label={`Spend per day over the last ${ANALYTICS_DAYS} days`}
              valueLabel="Cost"
              // Money through `formatCost`, which goes through `formatMicroDollars`.
              // The values here are integer micro-dollars and are never divided.
              formatValue={(value) => formatCost(value)}
              labelEvery={5}
            />
          </Stack>
        </Card>

        <Card elevation="flat">
          <Stack gap="lg">
            <Stack gap="xs">
              <Heading level={2} size="sm">
                This period against the last
              </Heading>
              <Text size="sm" tone="muted">
                {`The ${ANALYTICS_DAYS} days before this one, for comparison.`}
              </Text>
            </Stack>
            <DescriptionList
              layout="stacked"
              items={[
                {
                  term: "Calls",
                  value: `${formatCount(previous.callCount)} → ${formatCount(summary.callCount)}`,
                },
                {
                  term: "Answer rate",
                  value: `${previous.answerRate === null ? "—" : formatPercent(previous.answerRate)} → ${
                    summary.answerRate === null ? "—" : formatPercent(summary.answerRate)
                  }`,
                },
                {
                  term: "Average duration",
                  value: `${
                    previous.averageDurationSec === null
                      ? "—"
                      : formatDuration(previous.averageDurationSec)
                  } → ${
                    summary.averageDurationSec === null
                      ? "—"
                      : formatDuration(summary.averageDurationSec)
                  }`,
                },
                {
                  term: "Spend",
                  value: `${formatCost(previous.totalCostMicros)} → ${formatCost(summary.totalCostMicros)}`,
                },
              ]}
            />
            <Divider subtle />
            <Text size="xs" tone="subtle">
              A change is only shown when the previous period had activity to compare against.
            </Text>
          </Stack>
        </Card>
      </Row>

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <Stack gap="xs" className="px-4 pt-4">
            <Heading level={2} size="sm">
              By agent
            </Heading>
            <Text size="sm" tone="muted">
              Which agents are busiest, which connect most often, and what each costs.
            </Text>
          </Stack>

          {agents.length === 0 ? (
            <EmptyState
              compact
              title="No per-agent activity"
              description="No calls were rolled up against an agent in this period."
            />
          ) : (
            <Table caption="Call activity per agent">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Agent</TableHeaderCell>
                  <TableHeaderCell align="end">Calls</TableHeaderCell>
                  <TableHeaderCell align="end">Answered</TableHeaderCell>
                  <TableHeaderCell align="end">Answer rate</TableHeaderCell>
                  <TableHeaderCell align="end">Avg duration</TableHeaderCell>
                  <TableHeaderCell align="end">Spend</TableHeaderCell>
                  <TableHeaderCell align="end">Cost per call</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {agents.map((agent) => (
                  <TableRow key={agent.agentId} interactive>
                    <TableCell>
                      <Text
                        as="span"
                        size="sm"
                        weight="medium"
                        className="[&>a]:no-underline [&>a:hover]:underline"
                      >
                        {/*
                          Links to the agent rather than to a filtered call list,
                          because the next question after "this agent is expensive" is
                          "what is it configured to do".
                        */}
                        <Link href={`/agents/${agent.agentId}`}>{agent.agentName}</Link>
                      </Text>
                    </TableCell>
                    <TableCell align="end" tabular nowrap>
                      {formatCount(agent.callCount)}
                    </TableCell>
                    <TableCell align="end" tabular nowrap>
                      {formatCount(agent.answeredCount)}
                    </TableCell>
                    <TableCell align="end" tabular nowrap>
                      {agent.callCount === 0
                        ? "—"
                        : formatPercent(agent.answeredCount / agent.callCount)}
                    </TableCell>
                    <TableCell align="end" tabular nowrap>
                      {agent.answeredCount === 0
                        ? "—"
                        : formatDuration(Math.round(agent.totalDurationSec / agent.answeredCount))}
                    </TableCell>
                    <TableCell align="end" tabular nowrap>
                      {formatCost(agent.totalCostMicros)}
                    </TableCell>
                    <TableCell align="end" tabular nowrap>
                      {agent.callCount === 0
                        ? "—"
                        : formatCost(Math.round(agent.totalCostMicros / agent.callCount))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Stack>
      </Card>

      <Text size="xs" tone="subtle">
        {/*
          Where the numbers come from, said plainly. Someone comparing this page
          against the call list needs to know the rollup runs on a UTC day boundary
          and that today's row is rewritten as calls land, or a small discrepancy at
          the edges looks like a bug.
        */}
        Figures come from the daily usage rollup, which buckets calls by UTC day. Today&rsquo;s
        figures are updated as calls finish.
      </Text>
    </PageBody>
  );
}
