import type { Metadata } from "next";
import Link from "next/link";
import { FilterHorizontalIcon, Megaphone01Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { and, asc, desc, eq, ilike, type SQL } from "drizzle-orm";
import { getDb, readCampaignProgressMany, schema } from "@voxai/db";
import {
  ButtonLink,
  Card,
  EmptyState,
  Heading,
  Icon,
  NumberedSteps,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Status,
  Text,
  TextLink,
} from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../lib/session";
import { campaignStatusPresentation } from "../../../lib/campaign-status";
import {
  isCampaignListFiltered,
  parseCampaignListQuery,
  type CampaignSort,
} from "../../../lib/campaign-query";
import { formatCount, formatDayLabel } from "../../../lib/format";
import { CampaignListFilters } from "../../../components/CampaignListFilters";
import { CampaignProgressSummary } from "../../../components/CampaignProgressSummary";
import { CampaignStatusControls } from "../../../components/CampaignStatusControls";

export const metadata: Metadata = { title: "Campaigns" };

/** How many campaigns one page of the list holds. */
const LIST_LIMIT = 50;

/** `LIKE` treats these as wildcards, so a search for "50%" must escape them. */
function likePattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

const orderBy = {
  newest: desc(schema.campaign.createdAt),
  oldest: asc(schema.campaign.createdAt),
  name: asc(schema.campaign.name),
} as const satisfies Record<CampaignSort, SQL>;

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
 * not answerable from a status mark. A campaign can sit in `running` for hours with
 * every contact deferred to a calling window, which is healthy, or with every contact
 * failing, which is not, and both read as "Running". The bar plus the counts is what
 * separates them at a glance.
 *
 * ## Why the controls are split
 *
 * Start, Pause and Resume are on the row. Stop and Delete are irreversible and sit in
 * the row's overflow menu behind a confirmation. See `CampaignStatusControls`.
 */
export default async function CampaignsPage({ searchParams }: PageProps<"/campaigns">) {
  const { workspace } = await requireWorkspace("/campaigns");
  const query = parseCampaignListQuery(await searchParams);
  const isFiltered = isCampaignListFiltered(query);

  const db = getDb();

  /*
    Workspace-scoped in the query, per the architecture rule. The agent name is joined
    rather than fetched per row: a campaign without its agent's name is a row the user
    cannot identify, and N+1 lookups for a page of ten is ten round trips.

    One row beyond the limit is fetched so the page can say there is more, instead of
    showing fifty and implying that is everything.
  */
  const fetched = await db
    .select({
      id: schema.campaign.id,
      name: schema.campaign.name,
      status: schema.campaign.status,
      createdAt: schema.campaign.createdAt,
      agentId: schema.agent.id,
      agentName: schema.agent.name,
    })
    .from(schema.campaign)
    .innerJoin(schema.agent, eq(schema.agent.id, schema.campaign.agentId))
    .where(
      and(
        eq(schema.campaign.workspaceId, workspace.id),
        query.status === undefined ? undefined : eq(schema.campaign.status, query.status),
        query.search === "" ? undefined : ilike(schema.campaign.name, likePattern(query.search)),
      ),
    )
    .orderBy(orderBy[query.sort])
    .limit(LIST_LIMIT + 1);

  const hasMore = fetched.length > LIST_LIMIT;
  const campaigns = fetched.slice(0, LIST_LIMIT);

  // One batched query for every row's progress rather than two per row. See
  // `readCampaignProgressMany`.
  const progressByCampaign = await readCampaignProgressMany({
    workspaceId: workspace.id,
    campaignIds: campaigns.map((campaign) => campaign.id),
  });

  const mayAdminister = canAdminister(workspace.role);

  const newCampaign = mayAdminister ? (
    <ButtonLink
      as={Link}
      href="/campaigns/new"
      variant="primary"
      startIcon={<Icon icon={PlusSignIcon} />}
    >
      New campaign
    </ButtonLink>
  ) : undefined;

  return (
    <PageBody>
      <PageHeader
        title="Campaigns"
        description="Give an agent a list of contacts and a window to call in, then watch the batch work through it."
        actions={newCampaign}
      />

      {/* Offered only once there is something to narrow. On an empty workspace it is noise. */}
      {campaigns.length === 0 && !isFiltered ? null : (
        <CampaignListFilters hasFilters={isFiltered} />
      )}

      {campaigns.length === 0 ? (
        <Card padding="none">
          {isFiltered ? (
            <EmptyState
              icon={<Icon icon={FilterHorizontalIcon} size="display" />}
              title="No campaigns match"
              description="Nothing in this workspace fits that search and status. Try a shorter name or any status."
              action={
                <ButtonLink as={Link} href="/campaigns" variant="secondary">
                  Clear filters
                </ButtonLink>
              }
            />
          ) : (
            <Stack gap="lg" className="p-8">
              <EmptyState
                compact
                icon={<Icon icon={Megaphone01Icon} size="display" />}
                title="Call a list of people with an agent"
                description="A campaign works through your contacts on a schedule, and tries again later for anyone who did not pick up."
                action={newCampaign}
              />
              <NumberedSteps
                steps={[
                  {
                    title: "Pick an agent",
                    description: "The one that should make the calls, such as a reminder agent.",
                  },
                  {
                    title: "Add your contacts",
                    description: "Upload a spreadsheet of names and numbers.",
                  },
                  {
                    title: "Choose when to call",
                    description: "Set the days and hours, and how often to retry.",
                  },
                ]}
              />
            </Stack>
          )}
        </Card>
      ) : (
        <Stack gap="sm">
          <Card padding="none" as="section" aria-label="Campaigns">
            <Stack gap="none" as="ul" className="list-none m-0 p-0">
              {campaigns.map((campaign) => {
                const presentation = campaignStatusPresentation[campaign.status];
                const progress = progressByCampaign.get(campaign.id);
                const total = progress?.total ?? 0;

                return (
                  <Stack
                    as="li"
                    key={campaign.id}
                    gap="md"
                    className="p-5 border-b border-b-border-subtle last:border-b-0"
                  >
                    <Stack gap="md">
                      <Row gap="md" align="start" justify="between">
                        <Stack gap="xs" className="min-w-0">
                          <Row gap="md" align="center">
                            {/*
                              The name is the link. A whole-row link would swallow the
                              control buttons inside it, and nesting an interactive
                              element in a link is invalid.
                            */}
                            <Heading level={2} size="sm">
                              <TextLink as={Link} href={`/campaigns/${campaign.id}`}>
                                {campaign.name}
                              </TextLink>
                            </Heading>
                            <Status tone={presentation.tone} size="sm">
                              {presentation.label}
                            </Status>
                          </Row>
                          <Text size="sm" tone="muted">
                            <TextLink as={Link} href={`/agents/${campaign.agentId}`} tone="muted">
                              {campaign.agentName}
                            </TextLink>
                            {" · "}
                            {total === 0 ? "no contacts" : `${formatCount(total)} contacts`}
                            {" · created "}
                            {formatDayLabel(campaign.createdAt, workspace.timezone)}
                          </Text>
                        </Stack>

                        <CampaignStatusControls
                          campaignId={campaign.id}
                          campaignName={campaign.name}
                          status={campaign.status}
                          remainingContacts={progress?.pending ?? 0}
                          totalContacts={total}
                          canAdminister={mayAdminister}
                          placement="row"
                        />
                      </Row>

                      {/*
                        A campaign with no contacts gets the reason rather than an empty
                        bar. A zero-width progress bar is indistinguishable from a
                        campaign that has not started, and only one of those needs an
                        upload.
                      */}
                      {progress === undefined || total === 0 ? (
                        <Text size="sm" tone="subtle">
                          {campaign.status === "draft"
                            ? "No contacts uploaded yet, so there is nothing to dial."
                            : "No contacts on this campaign."}
                        </Text>
                      ) : (
                        <CampaignProgressSummary
                          progress={progress}
                          status={campaign.status}
                          compact
                        />
                      )}
                    </Stack>
                  </Stack>
                );
              })}
            </Stack>
          </Card>

          {hasMore ? (
            <Text size="xs" tone="muted">
              Showing the first {LIST_LIMIT}. Search or filter by status to find the rest.
            </Text>
          ) : null}
        </Stack>
      )}
    </PageBody>
  );
}
