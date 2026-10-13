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
  Badge,
  ButtonLink,
  CallStatusDot,
  Card,
  EmptyState,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  Tooltip,
  VisuallyHidden,
  type IconSvgElement,
} from "@voxai/ui";
import type { CallDirection } from "@voxai/core";
import { CallFilterBar } from "../../../components/CallFilterBar";
import {
  callDirectionLabel,
  callStatusDot,
  callStatusLabel,
  hangupBadgeTone,
  hangupLabel,
  WEB_CALL_ENDPOINT,
} from "../../../lib/call-display";
import {
  formatCost,
  formatCount,
  formatDateTimeParts,
  formatDuration,
  formatPhoneNumber,
  spokenDuration,
} from "../../../lib/format";
import {
  callFiltersSchema,
  decodeCursor,
  hasActiveFilters,
  listAgentOptions,
  listCalls,
  normalizeSearchParams,
} from "../../../lib/queries/calls";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Calls" };

/**
 * Call history.
 *
 * The audit surface. Every call the workspace has placed or received, with what it
 * cost and how it ended, which is what someone reaches for when a customer says the
 * agent got something wrong.
 *
 * ## Density is the design
 *
 * This is built for someone who leaves it open and scans it, so it is a table
 * rather than a list of cards: eight facts per call, aligned into columns, is what
 * lets the eye run down "cost" or "duration" and find the outlier. Cards would show
 * three calls per screen and make that comparison impossible.
 *
 * ## Paginated in SQL
 *
 * `listCalls` applies the filters and a `LIMIT` in the query, so this page costs
 * the same at fifty calls and at fifty thousand. Nothing is filtered or sliced in
 * the browser — the filter bar writes to the URL and the server re-queries. See the
 * notes in `lib/queries/calls.ts`.
 *
 * A server component throughout, apart from the filter bar, which needs event
 * handlers. That keeps the timezone-correct formatting on the server: rendering a
 * timestamp in the browser would render it in the *browser's* zone, and "the agent
 * called at 3am" is only true in one zone.
 */

/** Per-direction glyph. Decorative — the column's text says the same thing. */
const directionIcon = {
  inbound: CallIncoming01Icon,
  outbound: CallOutgoing01Icon,
  web: GlobeIcon,
} as const satisfies Record<CallDirection, IconSvgElement>;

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

  const [page, agents] = await Promise.all([
    listCalls(workspace.id, filters, cursor),
    listAgentOptions(workspace.id),
  ]);

  const filtered = hasActiveFilters(filters);

  return (
    // `wide` because this table has eight columns. Capping it at the reading
    // measure would force a horizontal scroll on a screen with room to spare.
    <PageBody wide>
      <PageHeader
        title="Calls"
        description="Every call this workspace has placed or received, with its transcript, recording, and cost."
      />

      <CallFilterBar agents={agents} hasFilters={filtered} />

      <Card padding="none" elevation="flat">
        {page.rows.length === 0 ? (
          <EmptyState
            icon={<Icon icon={Call02Icon} size="display" />}
            title={filtered ? "No calls match these filters" : "No calls yet"}
            description={
              filtered
                ? "Nothing in this workspace's history matches what you have selected. Widening the date range is usually the fix."
                : "Once an agent takes or places a call it is listed here. Each row opens the transcript, the recording, and a breakdown of what the call cost."
            }
            action={
              filtered ? (
                <ButtonLink as={Link} href="/calls" variant="secondary">
                  Clear filters
                </ButtonLink>
              ) : (
                <ButtonLink as={Link} href="/agents" variant="primary">
                  Set up an agent
                </ButtonLink>
              )
            }
          />
        ) : (
          <Stack gap="none">
            <Table caption="Call history">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell>Direction</TableHeaderCell>
                  <TableHeaderCell>From</TableHeaderCell>
                  <TableHeaderCell>To</TableHeaderCell>
                  <TableHeaderCell>Agent</TableHeaderCell>
                  <TableHeaderCell>Ended</TableHeaderCell>
                  <TableHeaderCell align="end">Duration</TableHeaderCell>
                  <TableHeaderCell align="end">Cost</TableHeaderCell>
                  <TableHeaderCell>When</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {page.rows.map((row) => {
                  const when = formatDateTimeParts(row.createdAt, workspace.timezone);
                  const from = formatPhoneNumber(row.fromNumber);
                  const to = formatPhoneNumber(row.toNumber);

                  return (
                    <TableRow key={row.id} interactive>
                      <TableCell nowrap>
                        {/*
                          The label is visible rather than hidden. A dot alone is
                          color-only encoding, and this column is the first thing
                          scanned — `CallStatusDot`'s own comment is explicit that
                          the label is mandatory in one form or the other.
                        */}
                        <CallStatusDot
                          status={callStatusDot(row.status)}
                          label={callStatusLabel(row.status)}
                        />
                      </TableCell>

                      <TableCell nowrap>
                        <Row gap="xs" align="center" wrap={false}>
                          <Icon icon={directionIcon[row.direction]} size="xs" />
                          <Text as="span" size="sm">
                            {callDirectionLabel(row.direction)}
                          </Text>
                        </Row>
                      </TableCell>

                      <TableCell nowrap>
                        {from === null ? (
                          // A web call has no number on either end, and two em
                          // dashes read as missing data rather than as the correct
                          // answer.
                          <Text size="xs" tone="subtle">
                            {row.direction === "web" ? WEB_CALL_ENDPOINT : "—"}
                          </Text>
                        ) : (
                          <Text as="span" size="sm" mono>
                            {from}
                          </Text>
                        )}
                      </TableCell>

                      <TableCell nowrap>
                        {to === null ? (
                          <Text size="xs" tone="subtle">
                            {row.direction === "web" ? WEB_CALL_ENDPOINT : "—"}
                          </Text>
                        ) : (
                          <Text as="span" size="sm" mono>
                            {to}
                          </Text>
                        )}
                      </TableCell>

                      <TableCell>
                        {/*
                          The link is on the agent name and the timestamp rather
                          than the whole row: a row-wide anchor cannot hold the
                          recording indicator without nesting interactive elements,
                          and a real anchor is middle-clickable and copyable where
                          an `onClick` row is not.
                        */}
                        <Text
                          as="span"
                          size="sm"
                          weight="medium"
                          className="[&>a]:no-underline [&>a:hover]:underline"
                        >
                          <Link href={`/calls/${row.id}`}>{row.agentName}</Link>
                        </Text>
                      </TableCell>

                      <TableCell nowrap>
                        {row.hangupReason === null ? (
                          <Text size="xs" tone="subtle">
                            {row.status === "in_progress" ? "In progress" : "—"}
                          </Text>
                        ) : (
                          <Badge size="sm" tone={hangupBadgeTone(row.hangupReason)}>
                            {hangupLabel(row.hangupReason)}
                          </Badge>
                        )}
                      </TableCell>

                      <TableCell align="end" tabular nowrap>
                        {row.durationSec === 0 ? (
                          <Text size="xs" tone="subtle">
                            —
                          </Text>
                        ) : (
                          <Text as="span" size="sm" tabular>
                            {/*
                              "3:42" is read as a number or a time of day by most
                              screen readers, so the spoken form rides alongside it.
                            */}
                            <VisuallyHidden>{spokenDuration(row.durationSec)}</VisuallyHidden>
                            <span aria-hidden="true">{formatDuration(row.durationSec)}</span>
                          </Text>
                        )}
                      </TableCell>

                      <TableCell align="end" tabular nowrap>
                        <Text as="span" size="sm" tabular>
                          {formatCost(row.costMicros)}
                        </Text>
                      </TableCell>

                      <TableCell nowrap>
                        <Row gap="sm" align="center" wrap={false} justify="between">
                          <Stack gap="none">
                            <Text as="span" size="sm" tabular>
                              {when.time}
                            </Text>
                            <Text as="span" size="xxs" tone="subtle" tabular>
                              {when.date}
                            </Text>
                          </Stack>
                          {row.hasRecording ? (
                            <Tooltip content="This call has a recording">
                              {/*
                                A span rather than a button: the indicator says
                                audio exists, and playing it happens on the detail
                                page. A control here would be a second click target
                                in a row that already has one.
                              */}
                              <span className="shrink-0 text-subtle-foreground">
                                <Icon icon={PlayIcon} size="xs" label="Has a recording" />
                              </span>
                            </Tooltip>
                          ) : null}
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
