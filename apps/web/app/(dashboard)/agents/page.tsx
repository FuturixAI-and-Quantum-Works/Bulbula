import type { Metadata } from "next";
import Link from "next/link";
import { PlusSignIcon, Robot01Icon } from "@hugeicons/core-free-icons";
import { ButtonLink, Card, EmptyState, Icon, PageBody, PageHeader, Stack } from "@voxai/ui";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Agents" };

/**
 * The agent list.
 *
 * An agent is the central object in the product: it holds the prompt, the voice,
 * the model, the tools it can call, and the number it answers on. Everything else
 * either configures one or records what one did.
 */
export default async function AgentsPage() {
  await requireWorkspace("/agents");

  return (
    <PageBody>
      <PageHeader
        title="Agents"
        description="Each agent has its own prompt, voice, and phone number, and can be tested before it takes a real call."
        actions={
          <ButtonLink
            as={Link}
            href="/agents"
            variant="primary"
            startIcon={<Icon icon={PlusSignIcon} />}
          >
            New agent
          </ButtonLink>
        }
      />

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <EmptyState
            icon={<Icon icon={Robot01Icon} size="display" />}
            title="No agents yet"
            description="An agent is the thing that answers or places a call. Create one to choose its voice, write what it should say, and give it a number."
            action={
              <ButtonLink
                as={Link}
                href="/agents"
                variant="primary"
                startIcon={<Icon icon={PlusSignIcon} />}
              >
                New agent
              </ButtonLink>
            }
          />
        </Stack>
      </Card>
    </PageBody>
  );
}
