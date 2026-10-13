import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft01Icon, Clock01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { callGuardrailsSchema, formatMicroDollars, retryConfigSchema } from "@voxai/core";
import { getDb, readCampaignProgress, schema } from "@voxai/db";
import {
  Badge,
  ButtonLink,
  Callout,
  Card,
  DescriptionList,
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
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  type DescriptionItem,
} from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../../lib/session";
import { campaignStatusPresentation } from "../../../../lib/campaign-status";
import { describeContactWait, summariseWaits, type ContactWait } from "../../../../lib/contact-wait";
import {
  CampaignProgressSummary,
  ContactStatusBadge,
} from "../../../../components/CampaignProgressSummary";
import { CampaignStatusControls } from "../../../../components/CampaignStatusControls";
import { CallingWindowNotice } from "../../../../components/CallingWindowNotice";

export const metadata: Metadata = { title: "Campaign" };

/**
 * One campaign, and how far through its contact list it has got.
 *
 * ## Why the per-contact wait reason is the point of this page
 *
 * A campaign is the one object here that is still moving while you look at it, so the
 * question is never "what are the counts" but "is anything stuck". A contact in
 * `pending` is in one of four different situations — outside its recipient's calling
 * window, serving a retry interval, ready for the next free slot, or unable to be
 * evaluated at all — and only the last is a problem. A table that renders all four as
 * "waiting" hides it. `describeContactWait` turns each row into the sentence that
 * distinguishes them, using the same functions the worker gates the dial on.
 *
 * ## How many contacts are shown
 *
 * The most recently updated 100. A campaign may hold 150,000 rows, and the useful view
 * is the moving edge rather than the whole list — the rows that just changed are the
 * ones that answer "what is happening now". Pagination over a list this size belongs
 * with a filter by status, which is a slice of its own.
 */

/** How many contact rows to render. See the note above. */
const CONTACT_LIMIT = 100;

export default async function CampaignDetailPage({ params }: PageProps<"/campaigns/[campaignId]">) {
  const { campaignId } = await params;
  const { workspace } = await requireWorkspace(`/campaigns/${campaignId}`);

  const db = getDb();

  /*
    The campaign, its agent, and the agent's pinned config in one query, scoped to the
    workspace. That scope is the ownership check: another tenant's campaign id finds
    nothing and falls through to `notFound`, so there is no separate
    `assertWorkspaceOwns` round trip.

    Left join on the pinned version, like the campaign runner: an agent with no saved
    version cannot place calls, and the campaign must still be readable so the page can
    report that rather than 404ing.
  */
  const rows = await db
    .select({
      id: schema.campaign.id,
      name: schema.campaign.name,
      status: schema.campaign.status,
      concurrency: schema.campaign.concurrency,
      retryConfig: schema.campaign.retryConfig,
      fromNumberIds: schema.campaign.fromNumberIds,
      scheduledAt: schema.campaign.scheduledAt,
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
    .where(
      and(eq(schema.campaign.id, campaignId), eq(schema.campaign.workspaceId, workspace.id)),
    )
    .limit(1);

  const campaign = rows[0];
  if (campaign === undefined) {
    notFound();
  }

  const progress = await readCampaignProgress({ workspaceId: workspace.id, campaignId });

  /*
    The contacts, most recently touched first, with the call each produced.

    Left join on the call: a contact that has not been dialled has no `lastCallId`, and
    an inner join would silently drop every pending row — which is most of a campaign
    that is still running.
  */
  const contacts = await db
    .select({
      id: schema.campaignContact.id,
      toNumber: schema.campaignContact.toNumber,
      variables: schema.campaignContact.variables,
      status: schema.campaignContact.status,
      attempts: schema.campaignContact.attempts,
      nextAttemptAt: schema.campaignContact.nextAttemptAt,
      referenceId: schema.campaignContact.referenceId,
      updatedAt: schema.campaignContact.updatedAt,
      callId: schema.call.id,
      callStatus: schema.call.status,
      callDurationSec: schema.call.durationSec,
    })
    .from(schema.campaignContact)
    .leftJoin(schema.call, eq(schema.call.id, schema.campaignContact.lastCallId))
    .where(eq(schema.campaignContact.campaignId, campaignId))
    .orderBy(desc(schema.campaignContact.updatedAt))
    .limit(CONTACT_LIMIT);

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
  // defensible direction — a missing config must not widen a legal constraint.
  const guardrailsParsed = callGuardrailsSchema.safeParse(campaign.agentConfig?.guardrails ?? {});
  const guardrails = guardrailsParsed.success
    ? guardrailsParsed.data
    : callGuardrailsSchema.parse({});

  const retryParsed = retryConfigSchema.safeParse(campaign.retryConfig ?? {});
  const retryConfig = retryParsed.success ? retryParsed.data : retryConfigSchema.parse({});

  const presentation = campaignStatusPresentation[campaign.status];

  /*
    One instant for the whole page.

    A list where each row asks the clock separately can show two contacts in
    contradictory states when the second crosses an hour boundary mid-render.
  */
  const now = new Date();

  // The wait reason per pending contact, keyed so the table can look one up without
  // recomputing. Only `pending` rows have a wait: a dialling contact is on the phone
  // and a finished one is finished.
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

  const waitSummary = summariseWaits([...waitByContact.values()]);

  const details: readonly DescriptionItem[] = [
    {
      term: "Agent",
      value: (
        <Link href={`/agents/${campaign.agentId}`} className="text-accent-foreground">
          {campaign.agentName}
        </Link>
      ),
    },
    {
      term: "Calls at once",
      value: String(campaign.concurrency),
    },
    {
      term: "Retries",
      value:
        retryConfig.maxRetries === 0
          ? "None — one attempt each"
          : `Up to ${retryConfig.maxRetries}, after ${retryConfig.intervalsMinutes.map((minutes) => (minutes >= 60 ? `${Math.round(minutes / 60)}h` : `${minutes}m`)).join(", then ")}`,
    },
    {
      term: "Dials from",
      value:
        fromNumbers.length === 0
          ? // Not an error: the agent's provider picks a number. Worth stating, because
            // the caller ID people see is then out of the workspace's hands.
            "The provider's default number"
          : fromNumbers.map((number) => number.e164).join(", "),
    },
    {
      term: "Started",
      value:
        campaign.startedAt === null
          ? "Not started"
          : new Intl.DateTimeFormat("en-GB", {
              dateStyle: "medium",
              timeStyle: "short",
              timeZone: workspace.timezone,
            }).format(campaign.startedAt),
    },
  ];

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
              status={campaign.status}
              remainingContacts={progress.pending}
              canAdminister={canAdminister(workspace.role)}
            />
          }
        />
      </Stack>

      {/*
        The agent cannot place calls at all. First, because every other figure on this
        page is a consequence of it.
      */}
      {campaign.agentVersion === null ? (
        <Callout
          tone="danger"
          title="This campaign's agent has no saved version"
          icon={<Icon icon={Clock01Icon} />}
        >
          {campaign.agentName} cannot place calls until it has been saved once, so nothing
          on this campaign will be dialled. Open the agent and save it.
        </Callout>
      ) : (
        <CallingWindowNotice guardrails={guardrails} agentName={campaign.agentName} />
      )}

      <Card elevation="flat">
        <Stack gap="lg">
          <Row gap="sm" align="center" justify="between">
            <Heading level={2} size="sm">
              Progress
            </Heading>
            <Badge tone={presentation.tone} size="sm">
              {presentation.label}
            </Badge>
          </Row>

          {progress.total === 0 ? (
            <Text size="sm" tone="subtle">
              No contacts on this campaign, so there is nothing to dial.
            </Text>
          ) : (
            <>
              <CampaignProgressSummary progress={progress} status={campaign.status} />

              {/*
                The wait summary. This is the sentence that separates a healthy campaign
                whose contacts are all outside their window from one that is stuck.
              */}
              {waitSummary === null ? null : (
                <Text size="sm" tone="muted">
                  {waitSummary}
                </Text>
              )}

              <Row gap="lg" align="stretch" className="grid grid-cols-2 lg:grid-cols-4">
                <StatTile
                  label="Dialled"
                  value={(progress.done + progress.failed).toLocaleString("en-US")}
                  detail="Contacts that reached a final state"
                />
                <StatTile
                  label="Connected"
                  value={`${Math.round(progress.connectRate * 100)}%`}
                  detail="Answered, over every attempt placed"
                />
                <StatTile
                  label="To go"
                  value={progress.pending.toLocaleString("en-US")}
                  detail={
                    campaign.status === "aborted"
                      ? "Will not be called"
                      : "Waiting on a window, a retry, or a slot"
                  }
                />
                <StatTile
                  label="Spent"
                  value={formatMicroDollars(progress.spentMicros)}
                  detail="Telephony and model usage"
                />
              </Row>
            </>
          )}
        </Stack>
      </Card>

      <Card elevation="flat">
        <Stack gap="md">
          <Heading level={2} size="sm">
            Settings
          </Heading>
          <DescriptionList items={details} layout="columns" />
        </Stack>
      </Card>

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <Row gap="sm" align="center" justify="between" className="p-4 pb-2">
            <Heading level={2} size="sm">
              Contacts
            </Heading>
            {progress.total > CONTACT_LIMIT ? (
              <Text size="xs" tone="subtle">
                {/*
                  Says what is shown rather than implying the whole list is here. A user
                  who uploaded 5,000 rows and counts 100 would otherwise assume the rest
                  were lost.
                */}
                Most recently updated {CONTACT_LIMIT} of{" "}
                {progress.total.toLocaleString("en-US")}
              </Text>
            ) : null}
          </Row>

          {contacts.length === 0 ? (
            <EmptyState
              compact
              icon={<Icon icon={UserGroupIcon} size="lg" />}
              title="No contacts yet"
              description="Upload a contact list to give this campaign someone to call."
            />
          ) : (
            <Table caption="Contacts in this campaign, most recently updated first">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Number</TableHeaderCell>
                  <TableHeaderCell>State</TableHeaderCell>
                  <TableHeaderCell align="end">Attempts</TableHeaderCell>
                  <TableHeaderCell>What is happening</TableHeaderCell>
                  <TableHeaderCell>Call</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {contacts.map((contact) => {
                  const wait = waitByContact.get(contact.id);
                  const name = contact.variables.name ?? contact.variables.first_name;

                  return (
                    <TableRow key={contact.id}>
                      <TableCell nowrap>
                        <Stack gap="none">
                          <Text size="sm" mono>
                            {contact.toNumber}
                          </Text>
                          {name === undefined ? null : (
                            <Text size="xs" tone="muted">
                              {name}
                            </Text>
                          )}
                        </Stack>
                      </TableCell>

                      <TableCell nowrap>
                        <ContactStatusBadge status={contact.status} />
                      </TableCell>

                      <TableCell align="end" nowrap tabular>
                        {contact.attempts}
                      </TableCell>

                      <TableCell>
                        {/*
                          The reason, not the state. `wait` is only set for pending
                          contacts; everything else describes itself from its status and
                          its call.
                        */}
                        {wait === undefined ? (
                          <Text
                            size="sm"
                            tone={contact.status === "skipped" ? "warning" : "muted"}
                          >
                            {contact.status === "dialing"
                              ? "On the phone now."
                              : contact.status === "done"
                                ? contact.callDurationSec === null || contact.callDurationSec === 0
                                  ? "Connected."
                                  : `Connected for ${contact.callDurationSec}s.`
                                : contact.status === "failed"
                                  ? "Every attempt used without connecting."
                                  : "Never dialled — an unusable number, or the campaign was stopped."}
                          </Text>
                        ) : (
                          <Text
                            size="sm"
                            // An unresolvable window is the one wait that is a problem
                            // rather than normal operation, so it is the one that is
                            // coloured.
                            tone={wait.kind === "unresolvable" ? "danger" : "muted"}
                          >
                            {wait.detail}
                          </Text>
                        )}
                      </TableCell>

                      <TableCell nowrap>
                        {contact.callId === null ? (
                          <Text size="sm" tone="subtle">
                            —
                          </Text>
                        ) : (
                          <Link
                            href={`/calls/${contact.callId}`}
                            className="text-accent-foreground text-sm"
                          >
                            {contact.callStatus ?? "View"}
                          </Link>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Stack>
      </Card>
    </PageBody>
  );
}
