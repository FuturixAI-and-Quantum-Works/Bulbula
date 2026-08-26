import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft01Icon, Call02Icon } from "@hugeicons/core-free-icons";
import {
  ButtonLink,
  Card,
  EmptyState,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Text,
} from "@voxai/ui";
import { assertWorkspaceOwns, requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "Call" };

/**
 * One call, with its transcript.
 *
 * The ownership check matters more here than anywhere else in the product. A call
 * record holds a recording and a transcript of a real conversation with a real
 * person, so an id from the URL reaching a query unscoped by workspace is not a
 * missing filter — it is one customer listening to another's phone calls.
 * `notFound()` rather than a forbidden page, so the response does not confirm that
 * the id belongs to someone.
 */
export default async function CallDetailPage({ params }: PageProps<"/calls/[callId]">) {
  const { callId } = await params;
  const { workspace } = await requireWorkspace(`/calls/${callId}`);

  const owned = await assertWorkspaceOwns(workspace.id, "call", callId);
  if (!owned) {
    notFound();
  }

  return (
    <PageBody>
      <Stack gap="lg">
        <Row gap="xs" align="center">
          <ButtonLink
            as={Link}
            href="/calls"
            variant="ghost"
            size="sm"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
          >
            All calls
          </ButtonLink>
        </Row>

        <PageHeader
          eyebrow="Call"
          title="Call detail"
          description="How the conversation went, what it cost, and how it ended."
        />
      </Stack>

      <Card padding="none" elevation="flat">
        <EmptyState
          icon={<Icon icon={Call02Icon} size="display" />}
          title="The transcript goes here"
          description="Turn by turn with the recording scrubbed alongside it, the latency of each response, any tools the agent called, and the cost split by what incurred it."
        />
      </Card>

      <Text size="xs" tone="subtle" mono>
        {callId}
      </Text>
    </PageBody>
  );
}
