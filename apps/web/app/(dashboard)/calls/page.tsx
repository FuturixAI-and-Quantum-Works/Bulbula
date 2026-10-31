import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight01Icon,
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
  Heading,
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
  TableSectionRow,
  Text,
  TextLink,
  Timestamp,
  VisuallyHidden,
  type IconSvgElement,
} from "@voxai/ui";
import type { CallDirection } from "@voxai/core";
import { AutoRefresh } from "../../../components/AutoRefresh";
import { CallDateRange } from "../../../components/CallDateRange";
import { CallFilterBar } from "../../../components/CallFilterBar";
import { CallQuickViews } from "../../../components/CallQuickViews";
import { CancelScheduledCallButton } from "../../../components/CancelScheduledCallButton";
import { ElapsedTime } from "../../../components/ElapsedTime";
import { PhoneNumber } from "../../../components/PhoneNumber";
import {
  hangupLabel,
  hangupTextTone,
  shownCallStatus,
  WEB_CALL_ENDPOINT,
} from "../../../lib/call-display";
import {
  formatCount,
  formatDateTime,
  formatDuration,
  formatShortDateTime,
  spokenDuration,
} from "../../../lib/format";
import {
  applyRange,
  callFiltersSchema,
  decodeCursor,
  hasActiveFilters,
  listAgentOptions,
  listCalls,
  listUpcomingScheduledCalls,
  normalizeSearchParams,
  type CallListPage,
  type CallListRow,
} from "../../../lib/queries/calls";
import { isUnfinishedCall } from "../../../lib/live-call";
import { countLiveCallsNow } from "../../../lib/queries/overview";
import { canAdminister, requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Calls" };

/** How often the list re-queries while any call is live. */
const LIVE_REFRESH_MS = 5000;

/** The log's columns: status, caller, agent, ended, length, when, and the open chevron. */
const LOG_COLUMNS = 7;

/** The history under the "Live now" view, which shows none. */
const NO_HISTORY: CallListPage = { rows: [], nextCursor: null, total: 0 };

/**
 * The call log.
 *
 * The audit surface. Every call the workspace has placed or received, with how it
 * ended, which is what someone reaches for when a customer says the agent got
 * something wrong.
 *
 * ## Live calls are pinned, then history
 *
 * Calls in progress sit on top as teal rows with a running clock, above a "History"
 * label and then the finished calls, newest first. They come from their own query
 * (`listCalls` with the `live` scope) by the same rule the sidebar's count uses, so
 * the number beside Calls and the rows pinned here cannot disagree. A call is in one
 * list or the other, never both, which is why a page boundary or a filter cannot show
 * it twice.
 *
 * ## Density is the design
 *
 * This is built for someone who leaves it open and scans it, so it is a dense table
 * with a pinned header rather than a list of cards: seven facts per call, aligned into
 * columns, is what lets the eye run down "ended" or "length" and find the outlier.
 *
 * The columns are chosen for what differs between rows. The workspace's own number is
 * the same on most of them, so it is not a column: the *counterparty* is, with an
 * arrow for the direction, and our side is the small line under the agent.
 *
 * ## Paginated in SQL
 *
 * `listCalls` applies the filters and a `LIMIT` in the query, so this page costs the
 * same at fifty calls and at fifty thousand. Nothing is filtered or sliced in the
 * browser: the filter controls write to the URL and the server re-queries. See the
 * notes in `lib/queries/calls.ts`.
 *
 * A server component throughout, apart from the filter controls, the live clock and
 * the refresh timer, which need effects. That keeps the timezone-correct formatting on
 * the server: rendering a timestamp in the browser would render it in the *browser's*
 * zone, and "the agent called at 3am" is only true in one zone.
 */

/** Per-direction glyph. Decorative, since the cell's hidden text says the same thing. */
const directionIcon = {
  inbound: CallIncoming01Icon,
  outbound: CallOutgoing01Icon,
  web: GlobeIcon,
} as const satisfies Record<CallDirection, IconSvgElement>;

/** What a screen reader hears before the number, in place of the arrow. */
const directionPhrase = {
  inbound: "Inbound call from",
  outbound: "Outbound call to",
  web: "Test call from",
} as const satisfies Record<CallDirection, string>;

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
  // The preset becomes a concrete start instant here, in the workspace's zone.
  const ranged = applyRange(filters, now, workspace.timezone);

  const [live, history, agents, liveCount, scheduled] = await Promise.all([
    // Live calls are the first page only. A later page is older history, and the live
    // rows are already on the page the user came from.
    cursor === null ? listCalls(workspace.id, ranged, null, "live", now) : null,
    // "Live now" is the live rows alone, so it lists exactly the calls its count includes.
    filters.live === undefined
      ? listCalls(workspace.id, ranged, cursor, "history", now)
      : NO_HISTORY,
    listAgentOptions(workspace.id),
    countLiveCallsNow(workspace.id, now),
    listUpcomingScheduledCalls(workspace.id),
  ]);

  const liveRows = live?.rows ?? [];
  const filtered = hasActiveFilters(filters);
  const mayPlaceCalls = canAdminister(workspace.role);
  const nothingToShow = liveRows.length === 0 && history.rows.length === 0;

  return (
    // `wide` because this is a dense table. Capping it at the reading measure would
    // waste a screen that has room to spare.
    <PageBody wide>
      <PageHeader
        title="Calls"
        description="Every call this workspace has placed or received, with its transcript and recording."
        actions={
          mayPlaceCalls ? (
            <ButtonLink
              as={Link}
              href="/calls/new"
              variant="primary"
              size="lg"
              startIcon={<Icon icon={CallOutgoing01Icon} />}
            >
              New call
            </ButtonLink>
          ) : null
        }
      />

      {/* Quietly re-queries while something is happening, and not otherwise. */}
      {liveCount > 0 ? <AutoRefresh intervalMs={LIVE_REFRESH_MS} /> : null}

      {/*
        Calls placed from the dashboard that have not happened yet, or could not be placed.
        Above the log, since these are the ones that still need attention.
      */}
      {scheduled.length === 0 ? null : (
        <Stack as="section" gap="sm" aria-labelledby="scheduled-heading">
          <Row gap="md" align="baseline">
            <Heading level={2} size="sm" id="scheduled-heading">
              Scheduled
            </Heading>
            <Text size="xs" tone="subtle">
              Calls set up from the dashboard, soonest first.
            </Text>
          </Row>
          <Table caption="Calls scheduled from the dashboard, soonest first">
            <TableHead>
              <TableRow>
                <TableHeaderCell>When</TableHeaderCell>
                <TableHeaderCell>Calling</TableHeaderCell>
                <TableHeaderCell>Agent</TableHeaderCell>
                <TableHeaderCell>State</TableHeaderCell>
                <TableHeaderCell align="end" labelHidden>
                  Actions
                </TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {scheduled.map((call) => (
                <TableRow key={call.id}>
                  <TableCell nowrap>
                    <Text as="span" size="sm">
                      {formatShortDateTime(call.scheduledAt, workspace.timezone)}
                    </Text>
                  </TableCell>
                  <TableCell nowrap>
                    <PhoneNumber value={call.toNumber} fallback={call.toNumber} />
                  </TableCell>
                  <TableCell>
                    <Text as="span" size="sm">
                      {call.agentName}
                    </Text>
                  </TableCell>
                  <TableCell>
                    {call.status === "failed" ? (
                      <Stack gap="xs" align="start">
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
      )}

      {/*
        Quick views and the date range, then search and selects. Every control writes the
        address. A plain stack: the search and selects are the "Filter calls" region, and a
        second landmark of the same name around them would be announced twice.
      */}
      <Stack gap="md">
        <Row gap="md" align="center" justify="between">
          <CallQuickViews params={params} liveCount={liveCount} />
          <CallDateRange hasFilters={filtered} />
        </Row>
        <CallFilterBar agents={agents} hasFilters={filtered} />
      </Stack>

      <Stack as="section" gap="none" aria-label="Call log">
        {nothingToShow ? (
          <Card padding="none">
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
          </Card>
        ) : (
          <>
            <Table caption="Call log" stickyHeader stickyHeight="viewport">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell>Caller or callee</TableHeaderCell>
                  <TableHeaderCell>Agent</TableHeaderCell>
                  <TableHeaderCell>Ended</TableHeaderCell>
                  <TableHeaderCell align="end">Length</TableHeaderCell>
                  <TableHeaderCell align="end">When</TableHeaderCell>
                  <TableHeaderCell labelHidden>Open</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {liveRows.map((row) => (
                  <LogRow key={row.id} row={row} live timeZone={workspace.timezone} now={now} />
                ))}

                {/*
                  The label only when there is something above it to separate from. A
                  "History" heading over the first row of the table, with no live calls
                  before it, would split nothing from nothing.
                */}
                {liveRows.length > 0 && history.rows.length > 0 ? (
                  <TableSectionRow columns={LOG_COLUMNS}>History</TableSectionRow>
                ) : null}

                {history.rows.map((row) => (
                  <LogRow
                    key={row.id}
                    row={row}
                    live={false}
                    timeZone={workspace.timezone}
                    now={now}
                  />
                ))}
              </TableBody>
            </Table>

            <LogFooter
              params={params}
              shown={liveRows.length + history.rows.length}
              live={live}
              history={history}
              pagedOn={cursor !== null}
            />
          </>
        )}
      </Stack>
    </PageBody>
  );
}

type LogRowProps = {
  row: CallListRow;
  /** A call in progress: teal, with a running clock. */
  live: boolean;
  timeZone: string;
  /** The server's clock, so a live row's first paint is the same on the server and in the browser. */
  now: Date;
};

/**
 * One call in the log.
 *
 * The call's link is stretched over the whole row, so the row opens on a click anywhere
 * while the number stays a real anchor that can be middle-clicked and copied. The
 * agent's own link sits above it, so a second destination in the row still takes its
 * own click without nesting one link inside another.
 */
function LogRow({ row, live, timeZone, now }: LogRowProps) {
  const other = counterparty(row);

  // A row still marked in progress or ringing that the live rule left out is stranded:
  // the engine never reported its end, so it says what is known.
  const unfinished = !live && isUnfinishedCall(row, now);
  const shown = shownCallStatus(row.status, unfinished);

  return (
    <TableRow interactive tone={live ? "live" : "default"}>
      <TableCell nowrap>
        <Status tone={shown.tone}>{shown.label}</Status>
      </TableCell>

      <TableCell nowrap>
        <Row gap="sm" align="center" wrap={false}>
          <Text as="span" tone="subtle">
            <Icon icon={directionIcon[row.direction]} size="sm" />
          </Text>
          <TextLink as={Link} href={`/calls/${row.id}`} layer="stretched">
            <VisuallyHidden>{directionPhrase[row.direction]} </VisuallyHidden>
            <PhoneNumber
              value={other}
              fallback={row.direction === "web" ? WEB_CALL_ENDPOINT : "–"}
            />
          </TextLink>
        </Row>
      </TableCell>

      <TableCell>
        <Stack gap="none">
          <Text as="span" size="sm">
            <TextLink as={Link} href={`/agents/${row.agentId}`} layer="raised">
              {row.agentName}
            </TextLink>
          </Text>
          {row.context === null ? null : (
            <Text as="span" size="xs" tone="subtle">
              {row.context}
            </Text>
          )}
        </Stack>
      </TableCell>

      <TableCell nowrap>
        {live ? (
          <Text as="span" size="sm" tone="live">
            In progress
          </Text>
        ) : row.hangupReason === null ? (
          <Text as="span" size="sm" tone="subtle">
            {unfinished ? "No end reported" : "–"}
          </Text>
        ) : (
          <Text as="span" size="sm" tone={hangupTextTone(row.hangupReason)}>
            {hangupLabel(row.hangupReason)}
          </Text>
        )}
      </TableCell>

      <TableCell align="end" tabular nowrap>
        {live ? (
          <ElapsedTime since={row.since.toISOString()} asOf={now.toISOString()} />
        ) : row.durationSec === 0 ? (
          <Text as="span" size="sm" tone="subtle">
            –
          </Text>
        ) : (
          <Text as="span" size="sm" mono>
            {/*
              "3:42" is read as a number or a time of day by most screen readers, so the
              spoken form rides alongside it.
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
            The clock time, in the workspace's own zone: someone matching a call to a
            customer's complaint wants "14:27", not "3 hours ago". The longer form with
            the year is in the title and in the text a screen reader gets.
          */}
          <Text as="span" size="sm" tone="muted">
            <Timestamp
              dateTime={row.createdAt.toISOString()}
              relative={formatShortDateTime(row.createdAt, timeZone)}
              absolute={formatDateTime(row.createdAt, timeZone)}
            />
          </Text>
        </Row>
      </TableCell>

      <TableCell align="end">
        <Row justify="end" align="center" wrap={false}>
          <Text as="span" tone="subtle">
            <Icon icon={ArrowRight01Icon} size="sm" />
          </Text>
        </Row>
      </TableCell>
    </TableRow>
  );
}

type LogFooterProps = {
  params: Readonly<Record<string, string>>;
  /** Rows on this page, live and history together. */
  shown: number;
  /** The live query, or null on a later page where it is not run. */
  live: CallListPage | null;
  history: CallListPage;
  /** Whether this is a page after the first. */
  pagedOn: boolean;
};

/**
 * The row count and the way to the next page. Inside the same box as the table and
 * directly below it, so it reads as part of the table rather than as a separate strip.
 */
function LogFooter({ params, shown, live, history, pagedOn }: LogFooterProps) {
  const total = history.total + (live?.total ?? 0);

  return (
    <Row gap="md" justify="between" align="center" className="px-4 py-3">
      <Text size="xs" tone="muted" tabular>
        {pagedOn
          ? `${formatCount(shown)} older ${shown === 1 ? "call" : "calls"} on this page.`
          : shown === total
            ? `${formatCount(total)} ${total === 1 ? "call" : "calls"}.`
            : `${formatCount(shown)} of ${formatCount(total)} calls.`}
        {live !== null && live.rows.length > 0 ? " Live rows update every few seconds." : ""}
      </Text>

      {history.nextCursor === null ? null : (
        <ButtonLink
          as={Link}
          // Keyset pagination, so "next" carries a cursor rather than a page number. The
          // existing filters travel with it: dropping them here would silently widen the
          // result set on page two.
          href={buildNextHref(params, history.nextCursor)}
          variant="secondary"
          size="sm"
          endIcon={<Icon icon={ArrowRight01Icon} />}
        >
          Older calls
        </ButtonLink>
      )}
    </Row>
  );
}

/**
 * The next page's URL: the current filters plus a new cursor.
 *
 * Built from the incoming parameters rather than from the parsed filters, so a
 * parameter this page does not model is carried through rather than silently
 * dropped. The old cursor is replaced rather than kept: two cursors in one URL is a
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
