import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft01Icon, Robot01Icon } from "@hugeicons/core-free-icons";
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

export const metadata: Metadata = { title: "Agent" };

/**
 * The agent builder.
 *
 * Only the frame so far: the panes that will hold the prompt, the voice pipeline,
 * the tools, and the test call belong to whoever builds them, and the placeholder
 * says so rather than pretending to be one of them.
 *
 * The ownership check is the load-bearing part of this file. `agentId` arrives from
 * the URL, which is user input, and a query that fetches by id alone happily
 * returns another workspace's agent — including its prompt and its phone number.
 * `assertWorkspaceOwns` is the check that stops that, and `notFound()` rather than a
 * "forbidden" page is the right response: telling someone the id exists but is not
 * theirs confirms another workspace has it.
 */
export default async function AgentBuilderPage({ params }: PageProps<"/agents/[agentId]">) {
  const { agentId } = await params;
  const { workspace } = await requireWorkspace(`/agents/${agentId}`);

  const owned = await assertWorkspaceOwns(workspace.id, "agent", agentId);
  if (!owned) {
    notFound();
  }

  return (
    <PageBody>
      <Stack gap="lg">
        {/*
          A way back to the list, above the title rather than beside it. A detail
          page reached from a list needs one, and the browser's back button is not a
          substitute when the page was opened from a link elsewhere.
        */}
        <Row gap="xs" align="center">
          <ButtonLink
            as={Link}
            href="/agents"
            variant="ghost"
            size="sm"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
          >
            All agents
          </ButtonLink>
        </Row>

        <PageHeader
          eyebrow="Agent"
          title="Agent builder"
          description="The prompt, the voice, the model, and the tools this agent can call."
        />
      </Stack>

      <Card padding="none" elevation="flat">
        <EmptyState
          icon={<Icon icon={Robot01Icon} size="display" />}
          title="The builder goes here"
          description="Prompt and greeting, transcriber, model and voice, the tools the agent can call mid-conversation, and a test call to hear it before it takes a real one."
        />
      </Card>

      {/*
        The id, shown rather than hidden. It is what an API call and a support
        conversation both need, and a builder that keeps it secret makes the user
        dig it out of the URL bar.
      */}
      <Text size="xs" tone="subtle" mono>
        {agentId}
      </Text>
    </PageBody>
  );
}
