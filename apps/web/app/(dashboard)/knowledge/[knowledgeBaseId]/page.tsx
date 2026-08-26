import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft01Icon, BookOpen01Icon } from "@hugeicons/core-free-icons";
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

export const metadata: Metadata = { title: "Knowledge base" };

/**
 * One knowledge base and the documents in it.
 *
 * The surface that replaces this has to show ingest state per document, not just a
 * file list. A document that uploaded but failed to index is invisible to the agent
 * while looking present to the user, and that gap is where "the agent does not know
 * about our new prices" comes from.
 */
export default async function KnowledgeBaseDetailPage({
  params,
}: PageProps<"/knowledge/[knowledgeBaseId]">) {
  const { knowledgeBaseId } = await params;
  const { workspace } = await requireWorkspace(`/knowledge/${knowledgeBaseId}`);

  const owned = await assertWorkspaceOwns(workspace.id, "knowledgeBase", knowledgeBaseId);
  if (!owned) {
    notFound();
  }

  return (
    <PageBody>
      <Stack gap="lg">
        <Row gap="xs" align="center">
          <ButtonLink
            as={Link}
            href="/knowledge"
            variant="ghost"
            size="sm"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
          >
            All knowledge bases
          </ButtonLink>
        </Row>

        <PageHeader
          eyebrow="Knowledge base"
          title="Knowledge base detail"
          description="The documents in this base, and whether each one is searchable yet."
        />
      </Stack>

      <Card padding="none" elevation="flat">
        <EmptyState
          icon={<Icon icon={BookOpen01Icon} size="display" />}
          title="Documents go here"
          description="Each document with its ingest state, so a file that uploaded but failed to index is visible rather than silently missing from the agent's answers."
        />
      </Card>

      <Text size="xs" tone="subtle" mono>
        {knowledgeBaseId}
      </Text>
    </PageBody>
  );
}
