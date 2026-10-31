import type { Metadata } from "next";
import Link from "next/link";
import { FilterHorizontalIcon, Megaphone01Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { and, asc, desc, eq, ilike, type SQL } from "drizzle-orm";
import { callGuardrailsSchema, type CallGuardrails } from "@voxai/core";
import { getDb, readCampaignProgressMany, schema } from "@voxai/db";
import {
  Badge,
  Box,
  ButtonLink,
  Card,
  DeltaChip,
  EmptyState,
  Icon,
  LiveDot,
  NumberedSteps,
  PageBody,
  PageHeader,
  ProgressBar,
  Stack,
  StatTile,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  TextLink,
  type DeltaDirection,
} from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../lib/session";
import {
  isCampaignListFiltered,
  parseCampaignListQuery,
  type CampaignSort,
} from "../../../lib/campaign-query";
import { withLiveCalls } from "../../../lib/campaign-progress";
import { describeCampaignSchedule } from "../../../lib/campaign-schedule";
import { formatCount, formatPercent } from "../../../lib/format";
import { likePattern } from "../../../lib/like-pattern";
import { readCampaignLiveCounts } from "../../../lib/queries/campaign-live";
import {
  readCampaignsToday,
  readCampaignStatusCounts,
} from "../../../lib/queries/campaigns-overview";
import { CampaignListFilters } from "../../../components/CampaignListFilters";
import { CampaignListProgress } from "../../../components/CampaignListProgress";
import { CampaignStatusBadge } from "../../../components/CampaignStatusBadge";
import { CampaignStatusControls } from "../../../components/CampaignStatusControls";

export const metadata: Metadata = { title: "Outbound campaigns" };

/** How many campaigns one page of the list holds. */
const LIST_LIMIT = 50;

const orderBy = {
  newest: desc(schema.campaign.createdAt),
  oldest: asc(schema.campaign.createdAt),
  name: asc(schema.campaign.name),
} as const satisfies Record<CampaignSort, SQL>;

/**
 * The calling window of an agent's pinned version, for the Schedule column.
 *
 * Parsed rather than trusted, and defaulted to enabled: a missing or stale config must
 * not widen a legal constraint to 24 hours. An agent with no saved version has no config
 * at all, which the column says in words instead of inventing hours.
 */
function guardrailsOf(
  config: { readonly guardrails?: unknown } | null,
): CallGuardrails | undefined {
  if (config === null) return undefined;
  const parsed = callGuardrailsSchema.safeParse(config.guardrails ?? {});
  return parsed.success ? parsed.data : callGuardrailsSchema.parse({});
}

type Change = { readonly direction: DeltaDirection; readonly text: string };

/**
 * Today's calls against the same stretch of yesterday.
 *
 * Nothing when yesterday had none: a percentage of zero is not a number, and "new" would
 * claim a launch that may only be a quiet day.
 */
function describeChange(today: number, yesterday: number): Change | null {
  if (yesterday === 0) return null;
  const percent = Math.round(((today - yesterday) / yesterday) * 100);
  if (percent === 0) return { direction: "flat", text: "Same as this time yesterday" };
  return percent > 0
    ? { direction: "up", text: `${percent}% more than this time yesterday` }
    : { direction: "down", text: `${-percent}% fewer than this time yesterday` };
}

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

    The agent's pinned version is joined as well, for the calling window the Schedule
    column quotes. A left join: an agent with no saved version still has campaigns, and
    the column says so rather than dropping the row.

    One row beyond the limit is fetched so the page can say there is more, instead of
    showing fifty and implying that is everything.
  */
  const fetched = await db
    .select({
      id: schema.campaign.id,
      name: schema.campaign.name,
      status: schema.campaign.status,
      createdAt: schema.campaign.createdAt,
      updatedAt: schema.campaign.updatedAt,
      startedAt: schema.campaign.startedAt,
      completedAt: schema.campaign.completedAt,
      scheduledAt: schema.campaign.scheduledAt,
      agentId: schema.agent.id,
      agentName: schema.agent.name,
      agentConfig: schema.agentVersion.config,
    })
    .from(schema.campaign)
    .innerJoin(schema.agent, eq(schema.agent.id, schema.campaign.agentId))
    .leftJoin(
      schema.agentVersion,
      and(
        eq(schema.agentVersion.agentId, schema.agent.id),
        eq(schema.agentVersion.version, schema.agent.currentVersion),
      ),
    )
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
  const now = new Date();
  const campaignIds = campaigns.map((campaign) => campaign.id);
  const [progressByCampaign, liveByCampaign, counts, today] = await Promise.all([
    readCampaignProgressMany({ workspaceId: workspace.id, campaignIds }),
    readCampaignLiveCounts({ workspaceId: workspace.id, campaignIds, now }),
    readCampaignStatusCounts({ workspaceId: workspace.id }),
    readCampaignsToday({ workspaceId: workspace.id, timezone: workspace.timezone, now }),
  ]);

  const mayAdminister = canAdminister(workspace.role);

  const newCampaign = mayAdminister ? (
    <ButtonLink
      as={Link}
      href="/campaigns/new"
      variant="primary"
      size="lg"
      startIcon={<Icon icon={PlusSignIcon} />}
    >
      New campaign
    </ButtonLink>
  ) : undefined;

  const change = describeChange(today.placedToday, today.placedYesterdaySoFar);
  const answeredShare = today.placedToday === 0 ? null : today.answeredToday / today.placedToday;

  return (
    <PageBody>
      <PageHeader
        title="Outbound campaigns"
        description="Give an agent a list of people and the hours to call in, then watch the batch work through it."
        actions={newCampaign}
      />

      {/* A workspace with no campaigns has nothing to total, so the tiles would all read zero. */}
      {counts.all === 0 ? null : (
        <Box
          as="section"
          aria-label="Today across campaigns"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          <Card padding="md">
            <StatTile
              label="Running now"
              value={formatCount(today.runningCampaigns)}
              adornment={
                today.callsOnTheLine === 0 ? undefined : (
                  <Badge tone="live" startIcon={<LiveDot />}>
                    {formatCount(today.callsOnTheLine)}{" "}
                    {today.callsOnTheLine === 1 ? "call" : "calls"} on the line
                  </Badge>
                )
              }
              detail={
                today.callsOnTheLine === 0
                  ? "No calls on the line right now"
                  : "Campaigns dialling at the moment"
              }
            />
          </Card>

          <Card padding="md">
            <StatTile
              label="Calls placed today"
              value={formatCount(today.placedToday)}
              delta={
                change === null ? undefined : (
                  <DeltaChip direction={change.direction}>{change.text}</DeltaChip>
                )
              }
              detail="Campaign calls since midnight"
            />
          </Card>

          <Card padding="md">
            <Stack gap="sm">
              <StatTile
                label="Answered today"
                value={answeredShare === null ? "None yet" : formatPercent(answeredShare)}
                detail={
                  answeredShare === null
                    ? "No campaign calls placed today"
                    : `${formatCount(today.answeredToday)} of ${formatCount(today.placedToday)} calls`
                }
              />
              {answeredShare === null ? null : (
                <ProgressBar
                  segments={[
                    {
                      value: today.answeredToday,
                      label: "answered",
                      tone: "success",
                    },
                  ]}
                  total={today.placedToday}
                  label="Share of today's campaign calls answered"
                  size="sm"
                />
              )}
            </Stack>
          </Card>

          <Card padding="md">
            <StatTile
              label="Waiting their turn"
              value={formatCount(today.waitingContacts)}
              detail="Contacts held for a calling window or a retry"
            />
          </Card>
        </Box>
      )}

      {/* Offered only once there is something to narrow. On an empty workspace it is noise. */}
      {counts.all === 0 ? null : <CampaignListFilters counts={counts} hasFilters={isFiltered} />}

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
          <Table caption="Campaigns" className="min-w-4xl">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Campaign</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell>Calls made, of the list</TableHeaderCell>
                <TableHeaderCell>Schedule</TableHeaderCell>
                <TableHeaderCell labelHidden>Actions</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {campaigns.map((campaign) => {
                const counted = progressByCampaign.get(campaign.id);
                const progress =
                  counted === undefined
                    ? undefined
                    : withLiveCalls(counted, liveByCampaign.get(campaign.id) ?? 0);

                const schedule = describeCampaignSchedule({
                  status: campaign.status,
                  createdAt: campaign.createdAt,
                  updatedAt: campaign.updatedAt,
                  startedAt: campaign.startedAt,
                  completedAt: campaign.completedAt,
                  scheduledAt: campaign.scheduledAt,
                  guardrails: guardrailsOf(campaign.agentConfig),
                  timezone: workspace.timezone,
                });

                return (
                  <TableRow key={campaign.id}>
                    <TableCell className="min-w-48">
                      <Stack gap="xs">
                        {/*
                          The name is the link. A whole-row link would swallow the control
                          buttons inside it, and nesting an interactive element in a link
                          is invalid.
                        */}
                        <TextLink as={Link} href={`/campaigns/${campaign.id}`}>
                          {campaign.name}
                        </TextLink>
                        <Text size="xs" tone="subtle">
                          <TextLink as={Link} href={`/agents/${campaign.agentId}`} tone="muted">
                            {campaign.agentName}
                          </TextLink>
                        </Text>
                      </Stack>
                    </TableCell>
                    <TableCell>
                      <CampaignStatusBadge status={campaign.status} />
                    </TableCell>
                    <TableCell className="min-w-56">
                      {progress === undefined ? (
                        <Text size="sm" tone="subtle">
                          No contacts on this campaign.
                        </Text>
                      ) : (
                        <CampaignListProgress
                          campaignName={campaign.name}
                          progress={progress}
                          status={campaign.status}
                        />
                      )}
                    </TableCell>
                    <TableCell className="min-w-48">
                      <Stack gap="xs">
                        <Text size="sm">{schedule.primary}</Text>
                        <Text size="xs" tone="subtle">
                          {schedule.secondary}
                        </Text>
                      </Stack>
                    </TableCell>
                    <TableCell align="end">
                      <CampaignStatusControls
                        campaignId={campaign.id}
                        campaignName={campaign.name}
                        status={campaign.status}
                        remainingContacts={progress?.pending ?? 0}
                        totalContacts={progress?.total ?? 0}
                        canAdminister={mayAdminister}
                        placement="row"
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          <Text size="xs" tone="subtle">
            {hasMore
              ? `Showing the first ${LIST_LIMIT}. Search or filter by status to find the rest.`
              : isFiltered
                ? `Showing ${campaigns.length} of ${counts.all} campaigns.`
                : `Showing all ${counts.all} campaigns.`}{" "}
            Each bar reads reached, on the line now, not reached, skipped, and never called, in that
            order.
          </Text>
        </Stack>
      )}
    </PageBody>
  );
}
