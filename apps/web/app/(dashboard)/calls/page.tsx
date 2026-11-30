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
  Box,
  ButtonLink,
  Card,
  EmptyState,
  Heading,
  Icon,
  LinkRow,
  PageBody,
  PageHeader,
  Row,
  RowList,
  Stack,
  Status,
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

/** The history under the "Live now" view, which shows none. */
const NO_HISTORY: CallListPage = { rows: [], nextCursor: null, total: 0 };

/**
 * The call log.
 *
 * The audit surface. Every call the workspace has placed or received, with how it
 * ended, which is what someone reaches for when a customer says the agent got
 * something wrong.
 *
 * ## One list, two lines a call
 *
 * Each call is a row of two lines: who was on the other end and when, then which agent
 * took it, how it ended, and how long it ran. It used to be a seven-column table, which
 * on a phone either scrolled sideways or broke agent names mid-word. Two lines keep the
 * same facts at every width, the trailing edge still lines up times and lengths from row
 * to row, and the status shows only when it is not the ordinary "Completed", so the
 * calls that went wrong are the ones that stand out.
 *
 * ## Live calls are pinned, then history
 *
 * Calls in progress sit on top in their own teal list with a running clock. They come
 * from their own query (`listCalls` with the `live` scope) by the same rule the sidebar's
 * count uses, so the number beside Calls and the rows pinned here cannot disagree. A
 * call is in one list or the other, never both, which is why a page boundary or a filter
 * cannot show it twice.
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

/** Per-direction glyph. Decorative, since the link's hidden text says the same thing. */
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
    <PageBody wide>
      <PageHeader
        title="Calls"
        description="Every call your agents placed or took. Open one for its transcript and recording."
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
        Above the log, since these are the ones that still need attention, and only when
        there are any.
      */}
      {scheduled.length === 0 ? null : (
        <Stack as="section" gap="sm" aria-labelledby="scheduled-heading">
          <Heading level={2} size="sm" id="scheduled-heading">
            Scheduled
          </Heading>
          <RowList label="Calls scheduled from the dashboard, soonest first">
            {scheduled.map((call) => (
              <LinkRow
                key={call.id}
                title={<PhoneNumber value={call.toNumber} fallback={call.toNumber} />}
                status={
                  call.status === "failed" ? (
                    <Status tone="danger">Not placed</Status>
                  ) : call.status === "placing" ? (
                    <Status tone="live">Dialling</Status>
                  ) : null
                }
                titleEnd={formatShortDateTime(call.scheduledAt, workspace.timezone)}
                description={
                  call.status === "failed" && call.errorMessage !== null
                    ? `${call.agentName} · ${call.errorMessage}`
                    : call.agentName
                }
                {...(mayPlaceCalls && call.status === "pending"
                  ? { action: <CancelScheduledCallButton scheduledCallId={call.id} /> }
                  : {})}
              />
            ))}
          </RowList>
        </Stack>
      )}

      {/*
        The questions people open this page to ask, then the search and the one button
        for every other filter. Every control writes the address.
      */}
      <Row gap="md" align="center" justify="between">
        <CallQuickViews params={params} liveCount={liveCount} />
        <Box className="w-full md:w-auto md:min-w-0 md:basis-120">
          <CallFilterBar agents={agents} hasFilters={filtered} />
        </Box>
      </Row>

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
        <Stack gap="lg">
          {liveRows.length === 0 ? null : (
            <Stack as="section" gap="sm" aria-labelledby="live-heading">
              <Heading level={2} size="sm" id="live-heading">
                Live now
              </Heading>
              <RowList label="Calls in progress">
                {liveRows.map((row) => (
                  <CallRow key={row.id} row={row} live timeZone={workspace.timezone} now={now} />
                ))}
              </RowList>
            </Stack>
          )}

          {history.rows.length === 0 ? null : (
            <Stack
              as="section"
              gap="sm"
              aria-labelledby={liveRows.length > 0 ? "history-heading" : undefined}
            >
              {/*
                The label only when there is a live list above it to separate from. A
                "History" heading over the only list on the page would split nothing.
              */}
              {liveRows.length === 0 ? null : (
                <Heading level={2} size="sm" id="history-heading">
                  History
                </Heading>
              )}
              <RowList label="Call log">
                {history.rows.map((row) => (
                  <CallRow
                    key={row.id}
                    row={row}
                    live={false}
                    timeZone={workspace.timezone}
                    now={now}
                  />
                ))}
              </RowList>
            </Stack>
          )}

          <LogFooter
            params={params}
            shown={liveRows.length + history.rows.length}
            live={live}
            history={history}
            pagedOn={cursor !== null}
          />
        </Stack>
      )}
    </PageBody>
  );
}

type CallRowProps = {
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
 * agent's own link is raised above it, so it still takes its own click without nesting
 * one link inside another.
 */
function CallRow({ row, live, timeZone, now }: CallRowProps) {
  const other = counterparty(row);

  // A row still marked in progress or ringing that the live rule left out is stranded:
  // the engine never reported its end, so it says what is known.
  const unfinished = !live && isUnfinishedCall(row, now);
  const shown = shownCallStatus(row.status, unfinished);

  // The status only when it is news. Most calls complete, and a column of "Completed"
  // hid the few that did not.
  const status = live ? (
    <Status tone="live">{shown.label}</Status>
  ) : row.status === "completed" && !unfinished ? null : (
    <Status tone={shown.tone}>{shown.label}</Status>
  );

  const ending = live ? null : row.hangupReason === null ? (
    unfinished ? (
      "No end reported"
    ) : null
  ) : (
    <Text as="span" size="xs" tone={hangupTextTone(row.hangupReason)}>
      {hangupLabel(row.hangupReason)}
    </Text>
  );

  return (
    <LinkRow
      tone={live ? "live" : "default"}
      leading={<Icon icon={directionIcon[row.direction]} size="sm" />}
      title={
        <TextLink as={Link} href={`/calls/${row.id}`} layer="stretched">
          <VisuallyHidden>{directionPhrase[row.direction]} </VisuallyHidden>
          {row.direction === "web" ? (
            WEB_CALL_ENDPOINT
          ) : (
            <PhoneNumber value={other} fallback="Unknown number" />
          )}
        </TextLink>
      }
      status={status}
      titleEnd={
        <Row gap="sm" align="center" wrap={false}>
          {row.hasRecording ? <Icon icon={PlayIcon} size="xs" label="Has a recording" /> : null}
          {/*
            The clock time, in the workspace's own zone: someone matching a call to a
            customer's complaint wants "14:27", not "3 hours ago". The longer form with
            the year is in the title and in the text a screen reader gets.
          */}
          <Timestamp
            dateTime={row.createdAt.toISOString()}
            relative={formatShortDateTime(row.createdAt, timeZone)}
            absolute={formatDateTime(row.createdAt, timeZone)}
          />
        </Row>
      }
      description={
        <>
          <TextLink as={Link} href={`/agents/${row.agentId}`} layer="raised">
            {row.agentName}
          </TextLink>
          {row.context === null ? null : ` · ${row.context}`}
          {ending === null ? null : <> · {ending}</>}
        </>
      }
      descriptionEnd={
        live ? (
          <ElapsedTime since={row.since.toISOString()} asOf={now.toISOString()} />
        ) : row.durationSec === 0 ? undefined : (
          <>
            {/*
              "3:42" is read as a number or a time of day by most screen readers, so the
              spoken form rides alongside it.
            */}
            <VisuallyHidden>{spokenDuration(row.durationSec)}</VisuallyHidden>
            <Text as="span" size="xs" tone="muted" mono aria-hidden="true">
              {formatDuration(row.durationSec)}
            </Text>
          </>
        )
      }
      data-item={row.id}
    />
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

/** The row count and the way to the next page, directly under the list. */
function LogFooter({ params, shown, live, history, pagedOn }: LogFooterProps) {
  const total = history.total + (live?.total ?? 0);

  return (
    <Row gap="md" justify="between" align="center">
      <Text size="xs" tone="muted" tabular>
        {pagedOn
          ? `${formatCount(shown)} older ${shown === 1 ? "call" : "calls"} on this page.`
          : shown === total
            ? `${formatCount(total)} ${total === 1 ? "call" : "calls"}.`
            : `${formatCount(shown)} of ${formatCount(total)} calls.`}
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
