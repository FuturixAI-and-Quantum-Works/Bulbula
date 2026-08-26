import type { Metadata } from "next";
import { Analytics01Icon } from "@hugeicons/core-free-icons";
import { Card, EmptyState, Icon, PageBody, PageHeader, Stack } from "@voxai/ui";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Analytics" };

/**
 * Analytics across calls.
 *
 * Distinct from the overview on purpose. The overview answers "what is happening
 * now"; this answers "is it getting better", which needs a date range and a
 * comparison rather than a live count. Two questions, two surfaces — a single page
 * trying to do both ends up refreshing a trend chart every second.
 */
export default async function AnalyticsPage() {
  await requireWorkspace("/analytics");

  return (
    <PageBody>
      <PageHeader
        title="Analytics"
        description="How calls are going over time: answer rates, where conversations end, response latency, and what it all costs."
      />

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <EmptyState
            icon={<Icon icon={Analytics01Icon} size="display" />}
            title="Nothing to chart yet"
            description="Once calls have run, this shows answer rate and duration over a date range, the points where conversations tend to end, response latency per turn, and cost split by transcription, model, speech, and carrier."
          />
        </Stack>
      </Card>
    </PageBody>
  );
}
