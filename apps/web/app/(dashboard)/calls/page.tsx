import type { Metadata } from "next";
import Link from "next/link";
import {
  Call02Icon,
  CallIncoming01Icon,
  CallOutgoing01Icon,
  GlobeIcon,
  PlayIcon,
} from "@hugeicons/core-free-icons";
import {
  ButtonLink,
  Card,
  EmptyState,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Status,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  TextLink,
  Timestamp,
  VisuallyHidden,
  type IconSvgElement,
} from "@voxai/ui";
import type { CallDirection } from "@voxai/core";
import { AutoRefresh } from "../../../components/AutoRefresh";
import { CallFilterBar } from "../../../components/CallFilterBar";
import { CallQuickViews } from "../../../components/CallQuickViews";
import { PhoneNumber } from "../../../components/PhoneNumber";
import {
  callDirectionLabel,
  callStatusLabel,
  callStatusTone,
  hangupLabel,
  hangupTextTone,
  WEB_CALL_ENDPOINT,
} from "../../../lib/call-display";
import { formatCount, formatDateTime, formatDuration, spokenDuration } from "../../../lib/format";
import { relativeTime } from "../../../lib/format-time";
import {
  applyRange,
  callFiltersSchema,
  countLiveCalls,
  decodeCursor,
  hasActiveFilters,
  listAgentOptions,
  listCalls,
  listUpcomingScheduledCalls,
  normalizeSearchParams,
  type CallListRow,
} from "../../../lib/queries/calls";
import { canAdminister, requireWorkspace } from "../../../lib/session";
import { CancelScheduledCallButton } from "../../../components/CancelScheduledCallButton";

export const metadata: Metadata = { title: "Calls" };

/** How often the list re-queries while any call is live. */
const LIVE_REFRESH_MS = 5000;

/**
 * Call history.
 *
 * The audit surface. Every call the workspace has placed or received, with how it
 * ended, which is what someone reaches for when a customer says the agent got
 * something wrong.
 *
 * ## Density is the design
 *
 * This is built for someone who leaves it open and scans it, so it is a dense table
 * with a pinned header rather than a list of cards: six facts per call, aligned into
 * columns, is what lets the eye run down "outcome" or "duration" and find the outlier.
 * Cards would show three calls per screen and make that comparison impossible.
 *
 * The columns are chosen for what differs between rows. The workspace's own number is
 * the same on most of them, so it is not a column: the *counterparty* is, with an
 * arrow for the direction, and our side is on the detail page.
 *
 * ## Paginated in SQL
 *
 * `listCalls` applies the filters and a `LIMIT` in the query, so this page costs the
 * same at fifty calls and at fifty thousand. Nothing is filtered or sliced in the
 * browser: the filter bar writes to the URL and the server re-queries. See the notes
 * in `lib/queries/calls.ts`.
 *
 * A server component throughout, apart from the filter bar and the refresh timer,
 * which need effects. That keeps the timezone-correct formatting on the server:
 * rendering a timestamp in the browser would render it in the *browser's* zone, and
 * "the agent called at 3am" is only true in one zone.
 */

/** Per-direction glyph. Decorative, since the cell's hidden text says the same thing. */
const directionIcon = {
  inbound: CallIncoming01Icon,
  outbound: CallOutgoing01Icon,
  web: GlobeIcon,
} as const satisfies Record<CallDirection, IconSvgElement>;

/**
 * The number on the far end of the call.
 *
 * Outbound calls dial `to`, inbound calls arrive `from`. A browser call has neither.
 */
function counterparty(row: CallListRow): string | null {
  return row.direction === "inbound" ? row.fromNumber : row.toNumber;
}

export default async function CallsPage({ searchParams }: PageProps<"/calls">) {
  const { workspace } = await requireWorkspace("/calls");

  /*
    The query string is user input, so it is normalised and then parsed rather than
    trusted. `normalizeSearchParams` collapses the `string | string[]` a repeated key
    produces into one value per key, so everything below works with a plain
    dictionary of strings; `callFiltersSchema` then `catch`es each field to undefined,
    so a hand-edited or stale URL loses the bad filter instead of failing the page.
  */
  const params = normalizeSearchParams(await searchParams);
  const filters = callFiltersSchema.parse(params);
  const cursor = decodeCursor(params["cursor"]);
  const now = new Date();

  const [page, agents, liveCount, scheduled] = await Promise.all([
    // The preset becomes a concrete start instant here, in the workspace's zone.
    listCalls(workspace.id, applyRange(filters, now, workspace.timezone), cursor),
    listAgentOptions(workspace.id),
    countLiveCalls(workspace.id),
    listUpcomingScheduledCalls(workspace.id),
  ]);

  const filtered = hasActiveFilters(filters);
  const mayPlaceCalls = canAdminister(workspace.role);

  return (
    // `wide` because this is a dense table. Capping it at the reading measure would
    // waste a screen that has room to spare.
    <PageBody wide>
      <PageHeader
        title="Calls"
        description="Every call this workspace has placed or received, with its transcript and recording."
        actions={
          <Row gap="md" align="center">
            {liveCount === 0 ? null : (
              <TextLink as={Link} href="/calls?status=in_progress">
                <Status tone="live">{`${formatCount(liveCount)} live now`}</Status>
              </TextLink>
            )}
            {mayPlaceCalls ? (
              <ButtonLink
                as={Link}
                href="/calls/new"
                variant="primary"
                startIcon={<Icon icon={CallOutgoing01Icon} />}
              >
                Place a call
              </ButtonLink>
            ) : null}
          </Row>
        }
      />

      {/* Quietly re-queries while something is happening, and not otherwise. */}
      {liveCount > 0 ? <AutoRefresh intervalMs={LIVE_REFRESH_MS} /> : null}

      {/*
        Calls placed from the dashboard that have not happened yet, or could not be placed.
        Above the history, since these are the ones that still need attention.
      */}
      {scheduled.length === 0 ? null : (
        <Card padding="none">
          <Stack gap="none">
            <Text size="sm" weight="medium" className="p-4 pb-2">
              Scheduled
            </Text>
            <Table caption="Calls scheduled from the dashboard, soonest first">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>When</TableHeaderCell>
                  <TableHeaderCell>Calling</TableHeaderCell>
                  <TableHeaderCell>Agent</TableHeaderCell>
                  <TableHeaderCell>State</TableHeaderCell>
                  <TableHeaderCell align="end">
                    <VisuallyHidden>Actions</VisuallyHidden>
                  </TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {scheduled.map((call) => (
                  <TableRow key={call.id}>
                    <TableCell nowrap>
                      <Text size="sm">{formatDateTime(call.scheduledAt, workspace.timezone)}</Text>
                    </TableCell>
                    <TableCell nowrap>
                      <PhoneNumber value={call.toNumber} fallback={call.toNumber} />
                    </TableCell>
                    <TableCell>
                      <Text size="sm">{call.agentName}</Text>
                    </TableCell>
                    <TableCell>
                      {call.status === "failed" ? (
                        <Stack gap="none">
                          <Status tone="danger">Not placed</Status>
                          {call.errorMessage === null ? null : (
                            <Text size="xs" tone="muted" clamp={2}>
                              {call.errorMessage}
                            </Text>
                          )}
                        </Stack>
                      ) : call.status === "placing" ? (
                        <Status tone="live">Dialling</Status>
                      ) : (
                        <Status tone="neutral">Waiting</Status>
                      )}
                    </TableCell>
                    <TableCell align="end" nowrap>
                      {mayPlaceCalls && call.status === "pending" ? (
                        <CancelScheduledCallButton scheduledCallId={call.id} />
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Stack>
        </Card>
      )}

      <CallQuickViews params={params} />

      <CallFilterBar agents={agents} hasFilters={filtered} />

      <Card padding="none">
        {page.rows.length === 0 ? (
          <EmptyState
            icon={<Icon icon={Call02Icon} size="display" />}
            title={filtered ? "No calls match these filters" : "No calls yet"}
            description={
              filtered
                ? "Nothing in this workspace's history matches what you have selected. Widening the date range is usually the fix."
                : "Once an agent takes or places a call it is listed here. Each row opens the transcript, the recording, and how the conversation went."
            }
            action={
              filtered ? (
                <ButtonLink as={Link} href="/calls" variant="secondary">
                  Clear filters
                </ButtonLink>
              ) : (
                <ButtonLink as={Link} href="/agents/new" variant="primary">
                  Set up an agent
                </ButtonLink>
              )
            }
          />
        ) : (
          <Stack gap="none">
            <Table caption="Call history" density="compact" stickyHeader stickyHeight="viewport">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell>Caller or callee</TableHeaderCell>
                  <TableHeaderCell>Agent</TableHeaderCell>
                  <TableHeaderCell>Outcome</TableHeaderCell>
                  <TableHeaderCell align="end">Duration</TableHeaderCell>
                  <TableHeaderCell align="end">When</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {page.rows.map((row) => {
                  const other = counterparty(row);
                  const exactTime = formatDateTime(row.createdAt, workspace.timezone);

                  return (
                    <TableRow key={row.id} interactive>
                      <TableCell nowrap>
                        {/*
                          Dot and word, from the one `Status` primitive. A live call is
                          blue and pulses, so a screen with three of them reads as
                          activity rather than as an incident.
                        */}
                        <Status tone={callStatusTone(row.status)}>
                          {callStatusLabel(row.status)}
                        </Status>
                      </TableCell>

                      <TableCell nowrap>
                        {/*
                          The link is on the number rather than the whole row: a
                          row-wide anchor cannot hold the agent link without nesting
                          interactive elements, and a real anchor is middle-clickable
                          and copyable where an `onClick` row is not.
                        */}
                        <Row gap="sm" align="center" wrap={false}>
                          <Text as="span" tone="subtle">
                            <Icon icon={directionIcon[row.direction]} size="sm" />
                            <VisuallyHidden>
                              {callDirectionLabel(row.direction)} call
                            </VisuallyHidden>
                          </Text>
                          <TextLink as={Link} href={`/calls/${row.id}`}>
                            <PhoneNumber
                              value={other}
                              fallback={row.direction === "web" ? WEB_CALL_ENDPOINT : "—"}
                            />
                          </TextLink>
                        </Row>
                      </TableCell>

                      <TableCell>
                        <Text as="span" size="sm">
                          <TextLink as={Link} href={`/agents/${row.agentId}`}>
                            {row.agentName}
                          </TextLink>
                        </Text>
                      </TableCell>

                      <TableCell nowrap>
                        {row.hangupReason === null ? (
                          <Text as="span" size="sm" tone="subtle">
                            {row.status === "in_progress" ? "In progress" : "—"}
                          </Text>
                        ) : (
                          <Text as="span" size="sm" tone={hangupTextTone(row.hangupReason)}>
                            {hangupLabel(row.hangupReason)}
                          </Text>
                        )}
                      </TableCell>

                      <TableCell align="end" tabular nowrap>
                        {row.durationSec === 0 ? (
                          <Text as="span" size="sm" tone="subtle">
                            —
                          </Text>
                        ) : (
                          <Text as="span" size="sm" mono>
                            {/*
                              "3:42" is read as a number or a time of day by most
                              screen readers, so the spoken form rides alongside it.
                            */}
                            <VisuallyHidden>{spokenDuration(row.durationSec)}</VisuallyHidden>
                            <span aria-hidden="true">{formatDuration(row.durationSec)}</span>
                          </Text>
                        )}
                      </TableCell>

                      <TableCell align="end" nowrap>
                        <Row gap="sm" align="center" justify="end" wrap={false}>
                          {row.hasRecording ? (
                            <Text as="span" tone="subtle">
                              <Icon icon={PlayIcon} size="xs" label="Has a recording" />
                            </Text>
                          ) : null}
                          {/*
                            Relative, because "3 hours ago" scans faster than a clock
                            time and a date. The exact moment, in the workspace's own
                            zone, is in the title and in the text a screen reader gets.
                          */}
                          <Text as="span" size="sm" tone="muted">
                            <Timestamp
                              dateTime={row.createdAt.toISOString()}
                              relative={relativeTime(row.createdAt)}
                              absolute={exactTime}
                            />
                          </Text>
                        </Row>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            {/*
              The row count and the way to the next page. Inside the card and below
              the table, so it reads as part of the table rather than as a separate
              control strip.
            */}
            <Row
              gap="md"
              justify="between"
              align="center"
              wrap
              className="border-t border-t-border-subtle px-4 py-3"
            >
              <Text size="xs" tone="muted" tabular>
                {page.rows.length === page.total
                  ? `${formatCount(page.total)} ${page.total === 1 ? "call" : "calls"}`
                  : `${formatCount(page.rows.length)} of ${formatCount(page.total)} calls`}
              </Text>

              {page.nextCursor === null ? null : (
                <ButtonLink
                  as={Link}
                  // Keyset pagination, so "next" carries a cursor rather than a page
                  // number. The existing filters travel with it: dropping them here
                  // would silently widen the result set on page two.
                  href={buildNextHref(params, page.nextCursor)}
                  variant="secondary"
                  size="sm"
                >
                  Older calls
                </ButtonLink>
              )}
            </Row>
          </Stack>
        )}
      </Card>
    </PageBody>
  );
}

/**
 * The next page's URL: the current filters plus a new cursor.
 *
 * Built from the incoming parameters rather than from the parsed filters, so a
 * parameter this page does not model is carried through rather than silently
 * dropped. The old cursor is replaced rather than kept — two cursors in one URL is a
 * position in two different result sets.
 */
function buildNextHref(params: Readonly<Record<string, string>>, cursor: string): string {
  const next = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === "cursor") continue;
    next.set(key, value);
  }
  next.set("cursor", cursor);
  return `/calls?${next.toString()}`;
}
