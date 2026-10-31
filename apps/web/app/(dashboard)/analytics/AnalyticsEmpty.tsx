import Link from "next/link";
import { Analytics01Icon, Call02Icon } from "@hugeicons/core-free-icons";
import { ButtonLink, Card, EmptyState, Icon } from "@voxai/ui";
import { formatDateTimeParts } from "../../../lib/format";
import { nextRollupTick, ROLLUP_INTERVAL_MINUTES } from "../../../lib/analytics-format";
import { callsHref } from "../../../lib/analytics-links";
import type { AnalyticsRange } from "../../../lib/analytics-range";

/**
 * The three ways this page can have nothing to chart, kept apart because the fix
 * differs: place a call, widen the range, or wait for the worker.
 */
export function AnalyticsEmpty(
  props:
    | { state: "workspace-empty" }
    | { state: "range-empty"; range: AnalyticsRange }
    | {
        state: "unprocessed";
        range: AnalyticsRange;
        liveCalls: number;
        now: Date;
        timeZone: string;
      },
) {
  if (props.state === "workspace-empty") {
    return (
      <Card padding="none">
        <EmptyState
          compact
          icon={<Icon icon={Analytics01Icon} size="display" />}
          title="No calls to chart yet"
          description="Once an agent takes or places a call, this page shows volume, how calls ended, answer rate, talk time and response time."
          action={
            <ButtonLink as={Link} href="/agents" variant="primary">
              Set up an agent
            </ButtonLink>
          }
        />
      </Card>
    );
  }

  const { range } = props;

  if (props.state === "range-empty") {
    return (
      <Card padding="none">
        <EmptyState
          compact
          icon={<Icon icon={Analytics01Icon} size="display" />}
          title="No calls in this range"
          description={`Nothing was placed or received between ${range.fromDay} and ${range.toDay}. Widen the range to see earlier activity.`}
          action={
            <>
              <ButtonLink as={Link} href="/analytics?range=90d" variant="secondary">
                Show the last 90 days
              </ButtonLink>
              <ButtonLink as={Link} href="/calls" variant="ghost">
                View all calls
              </ButtonLink>
            </>
          }
        />
      </Card>
    );
  }

  const next = formatDateTimeParts(nextRollupTick(props.now), props.timeZone).time;
  const calls = props.liveCalls === 1 ? "1 call" : `${props.liveCalls} calls`;

  return (
    <Card padding="none">
      <EmptyState
        compact
        variant="processing"
        title="Calls are in, but not processed yet"
        description={`This range has ${calls}, and the worker has not rolled them up. It does that every ${ROLLUP_INTERVAL_MINUTES} minutes, so they should appear by about ${next}. If this is still showing in ten minutes, check that the worker service is running.`}
        action={
          <ButtonLink
            as={Link}
            href={callsHref({ from: range.fromDay, to: range.toDay })}
            variant="secondary"
            startIcon={<Icon icon={Call02Icon} />}
          >
            View these calls
          </ButtonLink>
        }
      />
    </Card>
  );
}
