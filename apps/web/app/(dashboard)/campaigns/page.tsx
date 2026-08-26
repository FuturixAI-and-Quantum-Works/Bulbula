import type { Metadata } from "next";
import Link from "next/link";
import { Megaphone01Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { ButtonLink, Card, EmptyState, Icon, PageBody, PageHeader, Stack } from "@voxai/ui";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Campaigns" };

/**
 * Batch calling.
 *
 * A campaign is one agent, a list of contacts, and a schedule. It is the surface
 * that turns a working agent into volume, which also makes it the one where a
 * mistake is expensive: a wrong list is thousands of real phone calls.
 */
export default async function CampaignsPage() {
  await requireWorkspace("/campaigns");

  return (
    <PageBody>
      <PageHeader
        title="Campaigns"
        description="Give an agent a list of contacts and a window to call in, then watch the batch work through it."
        actions={
          <ButtonLink
            as={Link}
            href="/campaigns"
            variant="primary"
            startIcon={<Icon icon={PlusSignIcon} />}
          >
            New campaign
          </ButtonLink>
        }
      />

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <EmptyState
            icon={<Icon icon={Megaphone01Icon} size="display" />}
            title="No campaigns yet"
            description="A campaign pairs an agent with a contact list and calls through it on a schedule, retrying the numbers that did not answer."
            action={
              <ButtonLink
                as={Link}
                href="/campaigns"
                variant="primary"
                startIcon={<Icon icon={PlusSignIcon} />}
              >
                New campaign
              </ButtonLink>
            }
          />
        </Stack>
      </Card>
    </PageBody>
  );
}
