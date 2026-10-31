import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Clock01Icon,
  Download01Icon,
  FilterHorizontalIcon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { and, asc, count, desc, eq, exists, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import {
  briefNeedsAnalysis,
  callGuardrailsSchema,
  campaignBriefSchema,
  emptyCampaignBrief,
  retryConfigSchema,
} from "@voxai/core";
import { getDb, readCampaignProgress, schema } from "@voxai/db";
import {
  BarChart,
  Badge,
  BreakdownList,
  Box,
  Button,
  ButtonLink,
  Callout,
  Card,
  DescriptionList,
  Disclosure,
  EmptyState,
  Heading,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  StatTile,
  Table,
  TableBody,
  TableHead,
  TableHeaderCell,
  TableRow,
  Tag,
  Text,
  TextLink,
  type BarChartDatum,
  type BreakdownRow,
  type DescriptionItem,
} from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../../lib/session";
import { campaignStatusPresentation } from "../../../../lib/campaign-status";
import { tallyOutcomes } from "../../../../lib/campaign-brief";
import { calledCount, withLiveCalls } from "../../../../lib/campaign-progress";
import { formatRetryGap } from "../../../../lib/campaign-plan";
import {
  CONTACT_PAGE_SIZE,
  pageWindow,
  parseContactListQuery,
  type ContactListQuery,
} from "../../../../lib/campaign-query";
import {
  describeContactWait,
  summariseWaits,
  type ContactWait,
} from "../../../../lib/contact-wait";
import {
  formatCount,
  formatDateTime,
  formatPercent,
  formatPhoneNumber,
} from "../../../../lib/format";
import { likePattern } from "../../../../lib/like-pattern";
import {
  ACTIVITY_SPAN,
  chooseActivityUnit,
  fillActivityGaps,
  readCampaignActivity,
} from "../../../../lib/queries/campaign-activity";
import {
  readCampaignCallSeconds,
  readCampaignLiveCalls,
} from "../../../../lib/queries/campaign-live";
import { CallingWindowNotice } from "../../../../components/CallingWindowNotice";
import { CampaignContactFilters } from "../../../../components/CampaignContactFilters";
import { CampaignContactRow } from "../../../../components/CampaignContactRow";
import { CampaignLiveCard } from "../../../../components/CampaignLiveCard";
import { CampaignProgressSummary } from "../../../../components/CampaignProgressSummary";
import { CampaignStatusBadge } from "../../../../components/CampaignStatusBadge";
import { CampaignStatusControls } from "../../../../components/CampaignStatusControls";

export const metadata: Metadata = { title: "Campaign" };

/**
 * One campaign, and how far through its contact list it has got.
 *
 * ## Why the per-contact wait reason is the point of this page
 *
 * A campaign is the one object here that is still moving while you look at it, so the
 * question is never "what are the counts" but "is anything stuck". A contact in
 * `pending` is in one of four different situations (outside its recipient's calling
 * window, serving a retry interval, ready for the next free slot, or unable to be
 * evaluated at all) and only the last is a problem. A table that renders all four as
 * "waiting" hides it. `describeContactWait` turns each row into the sentence that
 * distinguishes them, using the same functions the worker gates the dial on.
 *
 * ## How the contact list is paged
 *
 * Fifty rows a page, filtered and searched in SQL. A campaign may hold 150,000 rows,
 * so the filter, the count and the page all run in the database and only one page of
 * rows ever reaches the server component. The state filter and the page live in the
 * address bar, so a view of "everything not reached" can be linked to.
 *
 * ## Layout
 *
 * Progress and the contacts on the left; what is on the phone, the results, the hourly
 * chart and the settings on the right. Below the large breakpoint the columns dissolve
 * into one stack and each card takes its own place in it, so the calls on the line sit
 * right under the progress rather than below fifty rows of contacts.
 *
 * Nothing here is priced. The product shows no money, so what a campaign has used is
 * given as call minutes.
 */

/** How many waiting contacts are sampled to say what the campaign is waiting on. */
const WAIT_SAMPLE = 500;

/** Collected fields named under a contact's call. More would push the row off the page. */
const ROW_FIELDS = 4;

/** A link back to this page with the contact view changed. */
function contactsHref(campaignId: string, query: ContactListQuery, page: number): string {
  const params = new URLSearchParams();
  if (query.search !== "") params.set("q", query.search);
  if (query.state !== undefined) params.set("state", query.state);
  if (query.outcome !== undefined) params.set("outcome", query.outcome);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search === "" ? `/campaigns/${campaignId}` : `/campaigns/${campaignId}?${search}`;
}

const dayFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "2-digit",
  month: "short",
});

export default async function CampaignDetailPage({
  params,
  searchParams,
}: PageProps<"/campaigns/[campaignId]">) {
  const { campaignId } = await params;
  const { workspace } = await requireWorkspace(`/campaigns/${campaignId}`);
  const contactQuery = parseContactListQuery(await searchParams);

  const db = getDb();

  /*
    The campaign, its agent, and the agent's pinned config in one query, scoped to the
    workspace. That scope is the ownership check: another tenant's campaign id finds
    nothing and falls through to `notFound`, so there is no separate ownership
    round trip: every query scopes by the workspace in its own `where`.

    Left join on the pinned version, like the campaign runner: an agent with no saved
    version cannot place calls, and the campaign must still be readable so the page can
    report that rather than 404ing.
  */
  const rows = await db
    .select({
      id: schema.campaign.id,
      name: schema.campaign.name,
      status: schema.campaign.status,
      goal: schema.campaign.goal,
      collectFields: schema.campaign.collectFields,
      outcomes: schema.campaign.outcomes,
      concurrency: schema.campaign.concurrency,
      retryConfig: schema.campaign.retryConfig,
      fromNumberIds: schema.campaign.fromNumberIds,
      startedAt: schema.campaign.startedAt,
      completedAt: schema.campaign.completedAt,
      createdAt: schema.campaign.createdAt,
      agentId: schema.agent.id,
      agentName: schema.agent.name,
      agentVersion: schema.agent.currentVersion,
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
    .where(and(eq(schema.campaign.id, campaignId), eq(schema.campaign.workspaceId, workspace.id)))
    .limit(1);

  const campaign = rows[0];
  if (campaign === undefined) {
    notFound();
  }

  const now = new Date();

  // Parsed like every other `jsonb` read here; a brief that does not parse is shown as no
  // brief rather than breaking the page.
  const briefParsed = campaignBriefSchema.safeParse({
    goal: campaign.goal,
    fields: campaign.collectFields,
    outcomes: campaign.outcomes,
  });
  const brief = briefParsed.success ? briefParsed.data : emptyCampaignBrief;
  const hasBrief = briefNeedsAnalysis(brief);

  const [counted, live, callSeconds] = await Promise.all([
    readCampaignProgress({ workspaceId: workspace.id, campaignId }),
    readCampaignLiveCalls({ workspaceId: workspace.id, campaignId, now }),
    readCampaignCallSeconds({ workspaceId: workspace.id, campaignId }),
  ]);
  // The bar and the legend say "calling now" only for calls the live rule counts, the
  // same ones the card lists, so the two cannot disagree.
  const progress = withLiveCalls(counted, live.total);

  /*
    How each contact's latest call ended, counted by outcome. Grouped by whether the
    analysis has run as well, so calls still being read are counted apart rather than as
    calls with no outcome.
  */
  const analyzedExpression = sql<boolean>`${schema.call.analyzedAt} is not null`;
  const outcomeCounts = !hasBrief
    ? []
    : await db
        .select({ outcome: schema.call.outcome, analyzed: analyzedExpression, total: count() })
        .from(schema.campaignContact)
        .innerJoin(schema.call, eq(schema.call.id, schema.campaignContact.lastCallId))
        .where(
          and(
            eq(schema.campaignContact.campaignId, campaignId),
            eq(schema.call.workspaceId, workspace.id),
          ),
        )
        .groupBy(schema.call.outcome, analyzedExpression);
  const tally = tallyOutcomes(brief.outcomes, outcomeCounts);

  const unit = chooseActivityUnit({ startedAt: campaign.startedAt, now });
  const activity = fillActivityGaps(
    await readCampaignActivity({
      workspaceId: workspace.id,
      campaignId,
      timezone: workspace.timezone,
      unit,
      now,
    }),
    unit,
  );

  /*
    The contacts that match the filter, one page of them, and how many match in total.

    Left join on the call: a contact that has not been dialled has no `lastCallId`, and
    an inner join would silently drop every pending row, which is most of a campaign
    that is still running.
  */
  const contactFilter = and(
    eq(schema.campaignContact.campaignId, campaignId),
    contactQuery.state === undefined
      ? undefined
      : eq(schema.campaignContact.status, contactQuery.state),
    contactQuery.search === ""
      ? undefined
      : or(
          ilike(schema.campaignContact.toNumber, likePattern(contactQuery.search)),
          // The values of the contact's columns, so a search for "Priya" finds her by name.
          // Values only: the object as text would match its keys, and "name" would then
          // match every row.
          sql`exists (select 1 from jsonb_each_text(${schema.campaignContact.variables}) as cell where cell.value ilike ${likePattern(contactQuery.search)})`,
        ),
    contactQuery.outcome === undefined
      ? undefined
      : exists(
          db
            .select({ id: schema.call.id })
            .from(schema.call)
            .where(
              and(
                eq(schema.call.id, schema.campaignContact.lastCallId),
                eq(schema.call.outcome, contactQuery.outcome),
              ),
            ),
        ),
  );

  const matched = await db
    .select({ total: count() })
    .from(schema.campaignContact)
    .where(contactFilter);
  const matchedTotal = matched[0]?.total ?? 0;
  const window = pageWindow({ page: contactQuery.page, total: matchedTotal });

  const contacts = await db
    .select({
      id: schema.campaignContact.id,
      toNumber: schema.campaignContact.toNumber,
      variables: schema.campaignContact.variables,
      status: schema.campaignContact.status,
      attempts: schema.campaignContact.attempts,
      nextAttemptAt: schema.campaignContact.nextAttemptAt,
      callId: schema.call.id,
      callStatus: schema.call.status,
      callDurationSec: schema.call.durationSec,
      callOutcome: schema.call.outcome,
      callData: schema.call.extractedData,
      callSummary: schema.call.summary,
      callAnalyzedAt: schema.call.analyzedAt,
    })
    .from(schema.campaignContact)
    .leftJoin(schema.call, eq(schema.call.id, schema.campaignContact.lastCallId))
    .where(contactFilter)
    .orderBy(desc(schema.campaignContact.updatedAt), asc(schema.campaignContact.id))
    .limit(CONTACT_PAGE_SIZE)
    .offset(window.offset);

  // A bounded sample of the waiting contacts, for the sentence that says what the
  // campaign as a whole is waiting on. The table's own rows cannot answer that: they
  // are one page, possibly of a filter.
  const waitSample =
    progress.pending === 0
      ? []
      : await db
          .select({
            variables: schema.campaignContact.variables,
            nextAttemptAt: schema.campaignContact.nextAttemptAt,
            attempts: schema.campaignContact.attempts,
          })
          .from(schema.campaignContact)
          .where(
            and(
              eq(schema.campaignContact.campaignId, campaignId),
              eq(schema.campaignContact.status, "pending"),
            ),
          )
          .orderBy(asc(schema.campaignContact.nextAttemptAt))
          .limit(WAIT_SAMPLE);

  // The numbers this campaign dials from. `fromNumberIds` is a `jsonb` array with no
  // foreign key, so this is scoped to the workspace for the same reason the runner
  // scopes it: nothing in the database stops a campaign listing another tenant's number.
  const fromNumbers =
    campaign.fromNumberIds.length === 0
      ? []
      : await db
          .select({ e164: schema.phoneNumber.e164, label: schema.phoneNumber.label })
          .from(schema.phoneNumber)
          .where(
            and(
              eq(schema.phoneNumber.workspaceId, workspace.id),
              inArray(schema.phoneNumber.id, [...campaign.fromNumberIds]),
              isNull(schema.phoneNumber.releasedAt),
            ),
          )
          .orderBy(asc(schema.phoneNumber.e164));

  // Parsed rather than trusted: both are `jsonb` columns whose `$type<>()` annotations
  // are compile-time claims the database does not enforce, and these rows can predate
  // the current shape of either schema. Defaulting to enabled guardrails is the only
  // defensible direction: a missing config must not widen a legal constraint.
  const guardrailsParsed = callGuardrailsSchema.safeParse(campaign.agentConfig?.guardrails ?? {});
  const guardrails = guardrailsParsed.success
    ? guardrailsParsed.data
    : callGuardrailsSchema.parse({});

  const retryParsed = retryConfigSchema.safeParse(campaign.retryConfig ?? {});
  const retryConfig = retryParsed.success ? retryParsed.data : retryConfigSchema.parse({});

  const presentation = campaignStatusPresentation[campaign.status];
  const mayAdminister = canAdminister(workspace.role);

  // The wait reason per pending contact, keyed so the table can look one up without
  // recomputing. Only `pending` rows have a wait: a dialling contact is on the phone
  // and a finished one is finished. One instant for the whole page, so two rows cannot
  // disagree about whether a window has opened.
  const waitByContact = new Map<string, ContactWait>();
  for (const contact of contacts) {
    if (contact.status !== "pending") continue;
    waitByContact.set(
      contact.id,
      describeContactWait({
        guardrails,
        variables: contact.variables,
        nextAttemptAt: contact.nextAttemptAt,
        attempts: contact.attempts,
        now,
      }),
    );
  }

  const waitSummary = summariseWaits(
    waitSample.map((contact) =>
      describeContactWait({
        guardrails,
        variables: contact.variables,
        nextAttemptAt: contact.nextAttemptAt,
        attempts: contact.attempts,
        now,
      }),
    ),
  );

  const chartData: readonly BarChartDatum[] = activity.map((bucket) => {
    const date = bucket.start.slice(0, 10);
    const time = bucket.start.slice(11);
    const day = dayFormat.format(new Date(`${date}T00:00:00Z`));
    return unit === "hour"
      ? {
          label: `${day} ${time}`,
          shortLabel: time,
          value: bucket.attempted,
          subValue: bucket.answered,
        }
      : { label: day, value: bucket.attempted, subValue: bucket.answered };
  });

  const retryText =
    retryConfig.maxRetries === 0
      ? "None, one attempt each"
      : `Up to ${retryConfig.maxRetries}, at ${retryConfig.intervalsMinutes
          .slice(0, retryConfig.maxRetries)
          .map(formatRetryGap)
          .join(", ")}`;

  const details: readonly DescriptionItem[] = [
    {
      term: "Agent",
      value: (
        <TextLink as={Link} href={`/agents/${campaign.agentId}`} tone="accent">
          {campaign.agentName}
        </TextLink>
      ),
    },
    { term: "Calls at once", value: String(campaign.concurrency) },
    { term: "Retries", value: retryText },
    {
      term: "Dials from",
      value:
        fromNumbers.length === 0 ? (
          // Not an error: the agent's provider picks a number. Worth stating, because
          // the caller ID people see is then out of the workspace's hands.
          "The provider's default number"
        ) : (
          <Text as="span" size="sm" mono>
            {fromNumbers.map((number) => formatPhoneNumber(number.e164) ?? number.e164).join(", ")}
          </Text>
        ),
    },
    ...(brief.goal === "" ? [] : [{ term: "Goal", value: brief.goal }]),
    ...(brief.fields.length === 0
      ? []
      : [{ term: "Collecting", value: brief.fields.map((field) => field.label).join(", ") }]),
    { term: "Created", value: formatDateTime(campaign.createdAt, workspace.timezone) },
    {
      term: campaign.completedAt === null ? "Started" : "Ended",
      value:
        campaign.completedAt !== null
          ? formatDateTime(campaign.completedAt, workspace.timezone)
          : campaign.startedAt === null
            ? "Not started"
            : formatDateTime(campaign.startedAt, workspace.timezone),
    },
  ];

  const isFiltered =
    contactQuery.state !== undefined ||
    contactQuery.search !== "" ||
    contactQuery.outcome !== undefined;
  const rowFields = brief.fields.slice(0, ROW_FIELDS);
  const outcomeLabels = new Map(brief.outcomes.map((outcome) => [outcome.key, outcome.label]));
  const filteredOutcome =
    contactQuery.outcome === undefined ? undefined : outcomeLabels.get(contactQuery.outcome);

  const outcomeRows: readonly BreakdownRow[] = tally.rows.map((row) => ({
    key: row.key,
    label: row.label,
    value: row.total,
    share: tally.analyzed === 0 ? 0 : row.total / tally.analyzed,
    tone: row.isSuccess ? "success" : "neutral",
    href: contactsHref(campaignId, { search: "", state: undefined, outcome: row.key, page: 1 }, 1),
    hrefLabel: `Show contacts whose call ended: ${row.label}`,
  }));
  const isFinished = campaign.status === "completed" || campaign.status === "aborted";
  const called = calledCount(progress);
  const retryTag =
    retryConfig.maxRetries === 0
      ? "No retries"
      : `${retryConfig.maxRetries} ${retryConfig.maxRetries === 1 ? "retry" : "retries"}`;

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
          title={campaign.name}
          description={presentation.meaning}
          actions={
            <CampaignStatusControls
              campaignId={campaign.id}
              campaignName={campaign.name}
              status={campaign.status}
              remainingContacts={progress.pending}
              totalContacts={progress.total}
              canAdminister={mayAdminister}
              placement="header"
            />
          }
        />

        <Row gap="md" align="center">
          <CampaignStatusBadge status={campaign.status} />
          <Text size="sm" tone="muted">
            {formatCount(progress.total)} {progress.total === 1 ? "contact" : "contacts"}
            {" · "}
            <TextLink as={Link} href={`/agents/${campaign.agentId}`} tone="muted">
              {campaign.agentName}
            </TextLink>
            {campaign.startedAt === null
              ? ""
              : ` · started ${formatDateTime(campaign.startedAt, workspace.timezone)}`}
          </Text>
        </Row>
      </Stack>

      {/*
        The agent cannot place calls at all. First, because every other figure on this
        page is a consequence of it.
      */}
      {campaign.agentVersion === null ? (
        <Callout
          tone="danger"
          title="This campaign's agent has not been saved yet"
          icon={<Icon icon={Clock01Icon} />}
        >
          {campaign.agentName} cannot place calls until it has been saved once, so nothing on this
          campaign will be dialled. Open the agent and save it.
        </Callout>
      ) : isFinished ? null : (
        <CallingWindowNotice guardrails={guardrails} agentName={campaign.agentName} />
      )}

      <Box className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:items-start">
        {/*
          The columns are `contents` below the large breakpoint, so each card is a child of
          the grid and takes its own `order`. From `lg` up they are two flex columns and
          the order classes are cleared.
        */}
        <Box className="contents lg:col-span-2 lg:flex lg:min-w-0 lg:flex-col lg:gap-6">
          <Box className="order-1 min-w-0 lg:order-none">
            <Card padding="lg" as="section" aria-labelledby="campaign-progress">
              <Stack gap="lg">
                <Heading level={2} size="sm" id="campaign-progress">
                  Progress
                </Heading>

                {progress.total === 0 ? (
                  <Text size="sm" tone="subtle">
                    No contacts on this campaign, so there is nothing to dial.
                  </Text>
                ) : (
                  <>
                    <Row gap="md" align="end" justify="between">
                      <StatTile
                        label="Contacts called"
                        value={formatCount(called)}
                        detail={`of ${formatCount(progress.total)} contacts`}
                      />
                      {called === 0 ? null : (
                        <Badge tone="success">{`${formatPercent(progress.connectRate)} answered`}</Badge>
                      )}
                    </Row>

                    <CampaignProgressSummary progress={progress} status={campaign.status} />

                    {/*
                      The wait summary. This is the sentence that separates a healthy
                      campaign whose contacts are all outside their window from one that is
                      stuck.
                    */}
                    {waitSummary === null ? null : (
                      <Text size="sm" tone="muted">
                        {progress.pending > WAIT_SAMPLE
                          ? `Of the next ${WAIT_SAMPLE} in line: ${waitSummary}`
                          : waitSummary}
                      </Text>
                    )}

                    <Box className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                      <Card variant="sunken" padding="md">
                        <StatTile
                          label="Finished"
                          value={formatCount(progress.done + progress.failed)}
                          detail="Reached a final state"
                        />
                      </Card>
                      <Card variant="sunken" padding="md">
                        <StatTile
                          label="Answered"
                          value={formatPercent(progress.connectRate)}
                          detail="Of every call placed, retries included"
                        />
                      </Card>
                      <Card variant="sunken" padding="md">
                        <StatTile
                          label="Call minutes"
                          value={`${formatCount(Math.round(callSeconds / 60))} min`}
                          detail="Talk time so far, retries included"
                        />
                      </Card>
                      <Card variant="sunken" padding="md">
                        <StatTile
                          label={campaign.status === "aborted" ? "Never called" : "Still to call"}
                          value={formatCount(progress.pending)}
                          detail={
                            campaign.status === "aborted"
                              ? "Will not be called"
                              : "Waiting on a window, a retry or a slot"
                          }
                        />
                      </Card>
                    </Box>
                  </>
                )}
              </Stack>
            </Card>
          </Box>

          <Box className="order-3 min-w-0 lg:order-none">
            <Card padding="none" as="section" aria-labelledby="campaign-contacts">
              <Stack gap="md">
                <Stack gap="md" className="p-6 pb-0">
                  <Row gap="sm" align="baseline" justify="between">
                    <Heading level={2} size="sm" id="campaign-contacts">
                      Contacts
                    </Heading>
                    <Text size="xs" tone="subtle">
                      {matchedTotal === 0
                        ? "0 contacts"
                        : `${formatCount(window.from)}–${formatCount(window.to)} of ${formatCount(matchedTotal)}${isFiltered ? " matching" : ", most recently updated first"}`}
                    </Text>
                  </Row>
                  {filteredOutcome === undefined ? null : (
                    <Row gap="sm" align="center">
                      <Text size="sm">Showing contacts whose call ended: {filteredOutcome}.</Text>
                      <TextLink
                        as={Link}
                        href={`/campaigns/${campaignId}`}
                        tone="accent"
                        variant="inline"
                      >
                        Show all
                      </TextLink>
                    </Row>
                  )}
                  {progress.total === 0 ? null : (
                    // The contact states as stored: each count here is what its filter lists.
                    <CampaignContactFilters progress={counted} hasFilters={isFiltered} />
                  )}
                </Stack>

                {contacts.length === 0 ? (
                  isFiltered ? (
                    <EmptyState
                      compact
                      icon={<Icon icon={FilterHorizontalIcon} size="lg" />}
                      title="No contacts match"
                      description="Nothing in this campaign fits that search and state."
                      action={
                        <ButtonLink
                          as={Link}
                          href={`/campaigns/${campaignId}`}
                          variant="secondary"
                        >
                          Clear filters
                        </ButtonLink>
                      }
                    />
                  ) : (
                    <EmptyState
                      compact
                      icon={<Icon icon={UserGroupIcon} size="lg" />}
                      title="No contacts"
                      description="This campaign has no one to call. Contacts are added when a campaign is created, so create a new campaign with a list."
                    />
                  )
                ) : (
                  <Table
                    caption="Contacts in this campaign, most recently updated first"
                    className="min-w-2xl"
                  >
                    <TableHead>
                      <TableRow>
                        <TableHeaderCell>Contact</TableHeaderCell>
                        <TableHeaderCell>State</TableHeaderCell>
                        <TableHeaderCell>What is happening</TableHeaderCell>
                        <TableHeaderCell>Last call and outcome</TableHeaderCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {contacts.map((contact) => (
                        <CampaignContactRow
                          key={contact.id}
                          contact={contact}
                          wait={waitByContact.get(contact.id)}
                          outcomeLabels={outcomeLabels}
                          fields={rowFields}
                        />
                      ))}
                    </TableBody>
                  </Table>
                )}

                {window.pageCount > 1 ? (
                  <Row gap="sm" align="center" justify="between" className="px-6 pb-4">
                    <Text size="xs" tone="subtle">
                      Page {window.page} of {formatCount(window.pageCount)}
                    </Text>
                    <Row gap="sm" align="center">
                      {window.page > 1 ? (
                        <ButtonLink
                          as={Link}
                          href={contactsHref(campaignId, contactQuery, window.page - 1)}
                          variant="secondary"
                          size="sm"
                          startIcon={<Icon icon={ArrowLeft01Icon} />}
                        >
                          Previous
                        </ButtonLink>
                      ) : (
                        <Button variant="secondary" size="sm" disabled>
                          Previous
                        </Button>
                      )}
                      {window.page < window.pageCount ? (
                        <ButtonLink
                          as={Link}
                          href={contactsHref(campaignId, contactQuery, window.page + 1)}
                          variant="secondary"
                          size="sm"
                          endIcon={<Icon icon={ArrowRight01Icon} />}
                        >
                          Next
                        </ButtonLink>
                      ) : (
                        <Button variant="secondary" size="sm" disabled>
                          Next
                        </Button>
                      )}
                    </Row>
                  </Row>
                ) : null}
              </Stack>
            </Card>
          </Box>
        </Box>

        <Box className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-6">
          {live.total === 0 ? null : (
            <Box className="order-2 min-w-0 lg:order-none">
              <CampaignLiveCard live={live} asOf={now.toISOString()} />
            </Box>
          )}

          {hasBrief ? (
            <Box className="order-4 min-w-0 lg:order-none">
              <Card padding="lg" as="section" aria-labelledby="campaign-results">
                <Stack gap="lg">
                  <Row gap="sm" align="center" justify="between">
                    <Heading level={2} size="sm" id="campaign-results">
                      Results
                    </Heading>
                    <ButtonLink
                      href={`/campaigns/${campaignId}/results.csv`}
                      variant="secondary"
                      size="sm"
                      startIcon={<Icon icon={Download01Icon} />}
                      download
                    >
                      Download CSV
                    </ButtonLink>
                  </Row>

                  {brief.outcomes.length === 0 ? null : (
                    <Box className="grid grid-cols-3 gap-3">
                      <StatTile
                        label="Success rate"
                        value={tally.successRate === null ? "–" : formatPercent(tally.successRate)}
                        detail="Ended in a success"
                      />
                      <StatTile
                        label="Calls read"
                        value={formatCount(tally.analyzed)}
                        detail="Latest call per contact"
                      />
                      <StatTile
                        label="Being read"
                        value={formatCount(tally.pending)}
                        detail="Results in a minute or so"
                      />
                    </Box>
                  )}

                  {brief.outcomes.length === 0 ? (
                    <Text size="sm" tone="muted">
                      {tally.analyzed === 0
                        ? "Each call's answers appear in the table a minute or so after it ends."
                        : `${formatCount(tally.analyzed)} ${tally.analyzed === 1 ? "call has" : "calls have"} been read so far. Their answers are in the table and in the CSV.`}
                    </Text>
                  ) : (
                    <BreakdownList
                      as={Link}
                      rows={outcomeRows}
                      label="How the calls ended"
                      unit="contacts"
                      formatValue={formatCount}
                    />
                  )}
                  {tally.unsorted === 0 ? null : (
                    <Text size="xs" tone="muted">
                      {formatCount(tally.unsorted)} {tally.unsorted === 1 ? "call" : "calls"} fitted
                      no outcome, usually because the conversation ended before it got anywhere.
                    </Text>
                  )}
                </Stack>
              </Card>
            </Box>
          ) : null}

          {chartData.length === 0 ? null : (
            <Box className="order-5 min-w-0 lg:order-none">
              <Card padding="lg" as="section" aria-labelledby="campaign-activity">
                <Stack gap="md">
                  <Row gap="sm" align="baseline" justify="between">
                    <Heading level={2} size="sm" id="campaign-activity">
                      {unit === "hour" ? "Calls per hour" : "Calls per day"}
                    </Heading>
                    <Text size="xs" tone="subtle">
                      {unit === "hour"
                        ? `Last ${ACTIVITY_SPAN.hour} hours`
                        : `Last ${ACTIVITY_SPAN.day} days`}
                      {` · ${workspace.timezone}`}
                    </Text>
                  </Row>
                  <BarChart
                    data={chartData}
                    label="Calls placed by this campaign over time"
                    valueLabel="Calls placed"
                    subValueLabel="Answered"
                  />
                </Stack>
              </Card>
            </Box>
          )}

          <Box className="order-6 min-w-0 lg:order-none">
            <Disclosure
              variant="panel"
              label="Settings"
              adornment={
                <>
                  <Tag>{`${campaign.concurrency} at once`}</Tag>
                  <Tag>{retryTag}</Tag>
                </>
              }
            >
              <DescriptionList items={details} layout="stacked" />
            </Disclosure>
          </Box>
        </Box>
      </Box>
    </PageBody>
  );
}
