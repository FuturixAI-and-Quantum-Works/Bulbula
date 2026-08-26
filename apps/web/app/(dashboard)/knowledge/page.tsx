import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen01Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { ButtonLink, Card, EmptyState, Icon, PageBody, PageHeader, Stack } from "@voxai/ui";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Knowledge" };

/**
 * Knowledge bases.
 *
 * What an agent can look things up in mid-call: a price list, an opening-hours page,
 * a returns policy. The distinction from the prompt is worth keeping clear — the
 * prompt is who the agent is, a knowledge base is what it can consult, and things
 * that change often belong in the second so the prompt does not have to be rewritten
 * every time they do.
 */
export default async function KnowledgePage() {
  await requireWorkspace("/knowledge");

  return (
    <PageBody>
      <PageHeader
        title="Knowledge"
        description="Documents an agent can search mid-conversation, so answers come from your material rather than the model's guess."
        actions={
          <ButtonLink
            as={Link}
            href="/knowledge"
            variant="primary"
            startIcon={<Icon icon={PlusSignIcon} />}
          >
            New knowledge base
          </ButtonLink>
        }
      />

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <EmptyState
            icon={<Icon icon={BookOpen01Icon} size="display" />}
            title="No knowledge bases yet"
            description="Upload documents or point at a URL, and an agent can search them while a call is happening instead of relying on what is in its prompt."
            action={
              <ButtonLink
                as={Link}
                href="/knowledge"
                variant="primary"
                startIcon={<Icon icon={PlusSignIcon} />}
              >
                New knowledge base
              </ButtonLink>
            }
          />
        </Stack>
      </Card>
    </PageBody>
  );
}
