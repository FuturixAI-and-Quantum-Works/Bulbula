import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft01Icon, Megaphone01Icon } from "@hugeicons/core-free-icons";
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

export const metadata: Metadata = { title: "Campaign" };

/**
 * One campaign, and how far through its contact list it has got.
 *
 * A campaign is the one object here that is still moving while you look at it, so
 * the surface this replaces is a progress view rather than a settings form: how many
 * contacts are left, how many answered, and what the batch has spent so far.
 */
export default async function CampaignDetailPage({ params }: PageProps<"/campaigns/[campaignId]">) {
  const { campaignId } = await params;
  const { workspace } = await requireWorkspace(`/campaigns/${campaignId}`);

  const owned = await assertWorkspaceOwns(workspace.id, "campaign", campaignId);
  if (!owned) {
    notFound();
  }

  return (
    <PageBody>
      <Stack gap="lg">
        <Row gap="xs" align="center">
          <ButtonLink
            as={Link}
            href="/campaigns"
            variant="ghost"
            size="sm"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
          >
            All campaigns
          </ButtonLink>
        </Row>

        <PageHeader
          eyebrow="Campaign"
          title="Campaign detail"
          description="Progress through the contact list, and what each call resulted in."
        />
      </Stack>

      <Card padding="none" elevation="flat">
        <EmptyState
          icon={<Icon icon={Megaphone01Icon} size="display" />}
          title="Campaign progress goes here"
          description="Contacts remaining, how many answered, the calls still retrying, and the spend so far — with controls to pause the batch or stop it."
        />
      </Card>

      <Text size="xs" tone="subtle" mono>
        {campaignId}
      </Text>
    </PageBody>
  );
}
