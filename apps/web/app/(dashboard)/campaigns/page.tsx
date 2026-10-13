import type { Metadata } from "next";
import Link from "next/link";
import { Megaphone01Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { desc, eq } from "drizzle-orm";
import { formatMicroDollars } from "@voxai/core";
import { getDb, readCampaignProgressMany, schema } from "@voxai/db";
import {
  Badge,
  ButtonLink,
  Card,
  EmptyState,
  Heading,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Text,
} from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../lib/session";
import { campaignStatusPresentation } from "../../../lib/campaign-status";
import { CampaignProgressSummary } from "../../../components/CampaignProgressSummary";
import { CampaignStatusControls } from "../../../components/CampaignStatusControls";

export const metadata: Metadata = { title: "Campaigns" };

/**
 * Batch calling.
 *
 * A campaign is one agent, a list of contacts, and a schedule. It is the surface that
 * turns a working agent into volume, which also makes it the one where a mistake is
 * expensive: a wrong list is thousands of real phone calls.
 *
 * ## Why each row carries its own progress bar
 *
 * The question someone opens this page to answer is "is anything stuck", and that is
 * not answerable from a status badge. A campaign can sit in `running` for hours with
 * every contact deferred to a calling window, which is healthy, or with every contact
 * failing, which is not — and both read as "Running". The bar plus the counts is what
 * separates them at a glance.
 */
export default async function CampaignsPage() {
  const { workspace } = await requireWorkspace("/campaigns");

  const db = getDb();

  /*
    Workspace-scoped in the query, per the architecture rule. The agent name is joined
    rather than fetched per row: a campaign without its agent's name is a row the user
    cannot identify, and N+1 lookups for a page of ten is ten round trips.

    Ordered newest first, which the `campaign_workspace_created_idx` serves directly so
    the page needs no sort.
  */
  const campaigns = await db
    .select({
      id: schema.campaign.id,
      name: schema.campaign.name,
      status: schema.campaign.status,
      concurrency: schema.campaign.concurrency,
      scheduledAt: schema.campaign.scheduledAt,
      startedAt: schema.campaign.startedAt,
      createdAt: schema.campaign.createdAt,
      agentId: schema.agent.id,
      agentName: schema.agent.name,
    })
    .from(schema.campaign)
    .innerJoin(schema.agent, eq(schema.agent.id, schema.campaign.agentId))
    .where(eq(schema.campaign.workspaceId, workspace.id))
    .orderBy(desc(schema.campaign.createdAt))
    .limit(50);

  // One batched query for every row's progress rather than two per row. See
  // `readCampaignProgressMany`.
  const progressByCampaign = await readCampaignProgressMany({
    workspaceId: workspace.id,
    campaignIds: campaigns.map((campaign) => campaign.id),
  });

  const mayAdminister = canAdminister(workspace.role);

  return (
    <PageBody>
      <PageHeader
        title="Campaigns"
        description="Give an agent a list of contacts and a window to call in, then watch the batch work through it."
        actions={
          mayAdminister ? (
            <ButtonLink
              as={Link}
              href="/campaigns/new"
              variant="primary"
              startIcon={<Icon icon={PlusSignIcon} />}
            >
              New campaign
            </ButtonLink>
          ) : undefined
        }
      />

      {campaigns.length === 0 ? (
        <Card padding="none" elevation="flat">
          <EmptyState
            icon={<Icon icon={Megaphone01Icon} size="display" />}
            title="No campaigns yet"
            description="A campaign pairs an agent with a contact list and calls through it on a schedule, retrying the numbers that did not answer."
            action={
              mayAdminister ? (
                <ButtonLink
                  as={Link}
                  href="/campaigns/new"
                  variant="primary"
                  startIcon={<Icon icon={PlusSignIcon} />}
                >
                  New campaign
                </ButtonLink>
              ) : undefined
            }
          />
        </Card>
      ) : (
        /*
          A stack of cards rather than a table. A campaign row carries a progress bar,
          a legend, and a cluster of controls, none of which fits a table cell — and
          the bar is the widest thing on the row, so a table would either squeeze it
          or scroll horizontally on every screen.
        */
        <Stack gap="md">
          {campaigns.map((campaign) => {
            const presentation = campaignStatusPresentation[campaign.status];
            const progress = progressByCampaign.get(campaign.id);

            return (
              <Card key={campaign.id} elevation="flat">
                <Stack gap="lg">
                  <Row gap="md" align="start" justify="between">
                    <Stack gap="xs" className="min-w-0">
                      <Row gap="sm" align="center">
                        {/*
                          The name is the link. A whole-card link would swallow the
                          control buttons inside it, and nesting an interactive element
                          in a link is invalid.
                        */}
                        <Heading level={2} size="sm">
                          <Link
                            href={`/campaigns/${campaign.id}`}
                            className="no-underline text-inherit hover:underline"
                          >
                            {campaign.name}
                          </Link>
                        </Heading>
                        <Badge tone={presentation.tone} size="sm">
                          {presentation.label}
                        </Badge>
                      </Row>
                      <Text size="sm" tone="muted">
                        {campaign.agentName}
                        {" · "}
                        {progress === undefined || progress.total === 0
                          ? "no contacts"
                          : `${progress.total.toLocaleString("en-US")} contacts`}
                        {progress !== undefined && progress.spentMicros > 0
                          ? ` · ${formatMicroDollars(progress.spentMicros)} spent`
                          : ""}
                      </Text>
                    </Stack>

                    <CampaignStatusControls
                      campaignId={campaign.id}
                      status={campaign.status}
                      remainingContacts={progress?.pending ?? 0}
                      canAdminister={mayAdminister}
                    />
                  </Row>

                  {/*
                    A campaign with no contacts gets the reason rather than an empty
                    bar. A zero-width progress bar is indistinguishable from a campaign
                    that has not started, and only one of those needs an upload.
                  */}
                  {progress === undefined || progress.total === 0 ? (
                    <Text size="sm" tone="subtle">
                      {campaign.status === "draft"
                        ? "No contacts uploaded yet, so there is nothing to dial."
                        : "No contacts on this campaign."}
                    </Text>
                  ) : (
                    <CampaignProgressSummary progress={progress} status={campaign.status} />
                  )}
                </Stack>
              </Card>
            );
          })}
        </Stack>
      )}
    </PageBody>
  );
}
