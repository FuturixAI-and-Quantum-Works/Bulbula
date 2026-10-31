import type { Metadata } from "next";
import { Suspense } from "react";
import { PageBody, PageHeader } from "@voxai/ui";
import { rangeQuery, resolveRange } from "../../../lib/analytics-range";
import { normalizeSearchParams } from "../../../lib/queries/calls";
import { requireWorkspace } from "../../../lib/session";
import { AnalyticsBody } from "./AnalyticsBody";
import { AnalyticsSkeleton } from "./AnalyticsSkeleton";
import { RangePicker } from "./RangePicker";

export const metadata: Metadata = { title: "Analytics" };

/**
 * Analytics across calls.
 *
 * Distinct from the overview on purpose. The overview answers "what is happening
 * now"; this answers "is it getting better", which needs a date range and a
 * comparison rather than a live count.
 *
 * The range is in the address (`?range=30d`, or `?from=` and `?to=`), so one resolved
 * range drives every panel and a view can be shared. Totals come from the worker's
 * `daily_usage` rollup and the breakdowns from the call table; see
 * `lib/queries/analytics.ts` for why, and for how the page tells "no calls" from "calls
 * the rollup has not processed yet".
 *
 * The charts are divs, not a charting library: every library ships its own colours and
 * pixel sizes, which is the token bypass AGENTS.md section 3 forbids. Each renders its
 * figures as a table for assistive technology.
 */
export default async function AnalyticsPage({ searchParams }: PageProps<"/analytics">) {
  const { workspace } = await requireWorkspace("/analytics");
  const now = new Date();
  const range = resolveRange(normalizeSearchParams(await searchParams), now);

  return (
    <PageBody>
      <PageHeader
        title="Analytics"
        description={`How calls are going in ${workspace.name}, compared with the ${range.days} ${range.days === 1 ? "day" : "days"} before.`}
        actions={
          <RangePicker preset={range.preset} fromDay={range.fromDay} toDay={range.toDay} />
        }
      />
      {/* Keyed by the range, so a new range shows the skeleton instead of stale figures. */}
      <Suspense key={rangeQuery(range)} fallback={<AnalyticsSkeleton />}>
        <AnalyticsBody
          workspaceId={workspace.id}
          timeZone={workspace.timezone}
          range={range}
          now={now}
        />
      </Suspense>
    </PageBody>
  );
}
