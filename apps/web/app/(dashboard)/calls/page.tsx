import type { Metadata } from "next";
import { Call02Icon } from "@hugeicons/core-free-icons";
import { Card, EmptyState, Icon, PageBody, PageHeader, Stack } from "@voxai/ui";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Calls" };

/**
 * Call history.
 *
 * The audit surface. Every call the workspace has placed or received, with what it
 * cost and how it ended, which is what someone reaches for when a customer says
 * the agent got something wrong.
 */
export default async function CallsPage() {
  await requireWorkspace("/calls");

  return (
    <PageBody>
      <PageHeader
        title="Calls"
        description="Every call this workspace has placed or received, with its transcript, recording, and cost."
      />

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <EmptyState
            icon={<Icon icon={Call02Icon} size="display" />}
            title="No calls yet"
            description="Once an agent takes or places a call it is listed here. Each row opens the transcript, the recording, and a breakdown of what the call cost."
          />
        </Stack>
      </Card>
    </PageBody>
  );
}
