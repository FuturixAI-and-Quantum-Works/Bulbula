import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { Callout, Icon, Row, Text } from "@voxai/ui";
import { nextRollupTick, ROLLUP_INTERVAL_MINUTES } from "../../../lib/analytics-format";
import type { AnalyticsRange } from "../../../lib/analytics-range";
import { formatCount, formatDateTimeParts } from "../../../lib/format";
import { getAnalytics } from "../../../lib/queries/analytics";
import { AnalyticsEmpty } from "./AnalyticsEmpty";
import { AgentPanel, DirectionPanel, HangupPanel, OutcomePanel } from "./Breakdowns";
import { KpiRow } from "./KpiRow";
import {
  AnswerRatePanel,
  CallsOverTimePanel,
  ResponseTimePanel,
  TalkTimePanel,
} from "./TimeCharts";

/**
 * Everything under the page title, for one workspace and range.
 *
 * Its own async component so the page can suspend on it, keyed by the range: changing
 * the range then shows the skeleton instead of leaving the old figures on screen while
 * the new ones load, which reads as the click having done nothing.
 *
 * The panels are laid out in pairs, the time charts first and the breakdowns
 * interleaved where the design puts them, so a chart and the breakdown that explains
 * it sit side by side.
 */
export async function AnalyticsBody({
  workspaceId,
  timeZone,
  range,
  now,
}: {
  workspaceId: string;
  timeZone: string;
  range: AnalyticsRange;
  now: Date;
}) {
  const view = await getAnalytics(workspaceId, range);

  if (view.state === "workspace-empty") return <AnalyticsEmpty state="workspace-empty" />;

  const rejected = range.rejectedCustom ? (
    <Callout title="That date range could not be used">
      Showing the last 30 days instead. A range needs a start on or before its end, real dates, and
      no more than a year.
    </Callout>
  ) : null;

  if (view.state === "range-empty" || view.state === "unprocessed") {
    return (
      <>
        {rejected}
        {view.state === "range-empty" ? (
          <AnalyticsEmpty state="range-empty" range={range} />
        ) : (
          <AnalyticsEmpty
            state="unprocessed"
            range={range}
            liveCalls={view.liveCalls}
            now={now}
            timeZone={timeZone}
          />
        )}
      </>
    );
  }

  const { data, pendingCalls, lastRollupAt } = view;
  const nextTime = formatDateTimeParts(nextRollupTick(now), timeZone).time;
  const panel = { data, range };

  return (
    <>
      {rejected}

      {pendingCalls > 0 ? (
        <Callout
          icon={<Icon icon={InformationCircleIcon} />}
          title={`${formatCount(pendingCalls)} ${pendingCalls === 1 ? "call is" : "calls are"} not in the totals yet`}
        >
          The worker rolls calls up every {ROLLUP_INTERVAL_MINUTES} minutes, so the totals, answer
          rate and talk time should catch up by about {nextTime}. The outcome, hang-up, direction
          and response panels already include them.
        </Callout>
      ) : null}

      <KpiRow data={data} range={range} />

      <CallsOverTimePanel {...panel} />

      <Row gap="xl" align="stretch" className="grid grid-cols-1 lg:grid-cols-2">
        <AnswerRatePanel {...panel} />
        <TalkTimePanel {...panel} />
      </Row>

      <Row gap="xl" align="stretch" className="grid grid-cols-1 lg:grid-cols-2">
        <ResponseTimePanel {...panel} />
        <OutcomePanel {...panel} />
      </Row>

      <Row gap="xl" align="stretch" className="grid grid-cols-1 lg:grid-cols-2">
        <AgentPanel {...panel} />
        <HangupPanel {...panel} />
      </Row>

      <DirectionPanel {...panel} />

      <Text size="xs" tone="subtle" prose>
        Days are UTC days, the boundary the rollup counts on. Totals, answer rate, talk time and
        the agent breakdown come from the worker&rsquo;s daily rollup
        {lastRollupAt === null
          ? "."
          : `, last written at ${formatDateTimeParts(lastRollupAt, timeZone).time}.`}{" "}
        A call counts as answered when it completed.
      </Text>
    </>
  );
}
