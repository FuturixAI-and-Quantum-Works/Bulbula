import type { Metadata } from "next";
import { and, desc, eq, gte, isNull } from "drizzle-orm";
import { Wallet01Icon } from "@hugeicons/core-free-icons";
import {
  BarChart,
  Card,
  EmptyState,
  Heading,
  HelpText,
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
} from "@voxai/ui";
import { formatMicroDollars } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { canAdminister, requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "Billing" };

/**
 * Balance, spend, and the ledger behind both.
 *
 * ## Money is never a float here
 *
 * Every figure on this page is an integer count of micro-dollars, and every one is
 * rendered through `formatMicroDollars` from `@voxai/core`. Dividing by a million in
 * this file would put a second, drifting copy of that conversion in the app, and a
 * float would accumulate error across a year of per-call charges — which is precisely
 * why the columns are `bigint` rather than `numeric`.
 *
 * ## Why this page is owner and admin only
 *
 * The ledger is the workspace's financial record: what was spent, on what, and what
 * remains. That is not information every member of a support team needs, and unlike the
 * provider page there is no operational reason for them to have it. The check is
 * server-side and happens before any query runs, so a member cannot reach the figures
 * by any request — hiding the nav item would not be a boundary.
 *
 * ## Why the balance is read again here
 *
 * `requireWorkspace` returns `balanceMicros` but not `balanceFloorMicros`, and the
 * floor is half the explanation of why calls stop. Reading both in one query keeps the
 * two numbers from being fetched at different moments and disagreeing.
 */

/** How much history the chart shows. A month reads as a billing period. */
const SPEND_WINDOW_DAYS = 30;

/** How many ledger rows to list. Enough to cover a busy week without paging. */
const LEDGER_PAGE_SIZE = 50;

/**
 * A ledger entry's kind, as something a person can read.
 *
 * The column holds our internal vocabulary, and "number_rental" on an invoice line is
 * the sort of thing that generates a support ticket. Unknown kinds fall back to the raw
 * value with its underscores removed rather than being hidden, because a charge nobody
 * can name still has to appear.
 */
const LEDGER_KIND_LABELS: ReadonlyMap<string, string> = new Map([
  ["call_charge", "Call"],
  ["topup", "Top-up"],
  ["refund", "Refund"],
  ["adjustment", "Adjustment"],
  ["number_rental", "Number rental"],
]);

/**
 * A `Map` rather than an object literal, because `kind` is a `text` column and arrives
 * as an arbitrary string. An object literal would need either an index-signature
 * annotation, which discards the key checking, or an assertion — where a `Map` takes a
 * `string` and answers `undefined` for anything it does not hold.
 */
function ledgerKindLabel(kind: string): string {
  return LEDGER_KIND_LABELS.get(kind) ?? kind.replace(/_/g, " ");
}

/**
 * A signed amount, with the sign outside the currency symbol.
 *
 * `formatMicroDollars` interpolates the number after the `$`, so a charge comes out as
 * `$-1.50` — which reads as a malformed price rather than as money going out. Formatting
 * the magnitude through it and placing the sign in front gives `-$1.50`, and keeps the
 * one conversion from micro-dollars in `@voxai/core` rather than dividing here.
 *
 * `Math.abs` on an integer count of micro-dollars stays exact, so nothing is lost.
 */
function formatSignedMicroDollars(amountMicros: number): string {
  const magnitude = formatMicroDollars(Math.abs(amountMicros));
  return amountMicros < 0 ? `-${magnitude}` : magnitude;
}

/**
 * The start of the spend window, at midnight.
 *
 * Truncated to a day boundary so the chart covers whole days: without it the oldest
 * bucket would start mid-afternoon and read as a quiet day. The workspace's own
 * timezone governs which midnight, since `dailyUsage.day` is written in it.
 */
function spendWindowStart(): Date {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (SPEND_WINDOW_DAYS - 1));
  return start;
}

/**
 * A day's label for the chart's axis and its accessible table.
 *
 * Two forms, because they serve different readers: the axis gets "14 Aug", short enough
 * that thirty of them fit, and the table gets the full date, since a screen reader user
 * reading a column of figures needs to know which day each one is.
 */
function dayLabels(day: Date, timezone: string) {
  const options = { timeZone: timezone } as const;
  return {
    full: new Intl.DateTimeFormat("en-GB", { ...options, dateStyle: "full" }).format(day),
    short: new Intl.DateTimeFormat("en-GB", {
      ...options,
      day: "numeric",
      month: "short",
    }).format(day),
  };
}

/** A ledger row's timestamp, in the workspace's timezone rather than the server's. */
function formatLedgerDate(createdAt: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(createdAt);
}

export default async function BillingSettingsPage() {
  const { workspace } = await requireWorkspace("/settings/billing");

  /*
    The authorization check, before any query.

    Rendered as an explanation rather than a redirect. A member who followed a link
    here should learn that billing is restricted, not be bounced to the overview with no
    reason given — which reads as the link being broken. Nothing below this branch runs,
    so no ledger row is read for a user who may not see one.
  */
  if (!canAdminister(workspace.role)) {
    return (
      <PageBody>
        <PageHeader
          eyebrow="Settings"
          title="Billing"
          description="What is left on the balance, what has been spent, and where the money went."
        />
        <Card padding="none" elevation="flat">
          <EmptyState
            icon={<Icon icon={Wallet01Icon} size="display" />}
            title="Billing is restricted"
            description="Only an owner or admin can see this workspace's balance and spending. Ask one of them if you need a figure from here."
          />
        </Card>
      </PageBody>
    );
  }

  const db = getDb();

  /*
    Three reads, run together.

    They are independent — the balance, the daily rollups, and the ledger — so awaiting
    them in sequence would be three round trips for a page that needs one. Every one is
    scoped by workspace in the query itself rather than filtered afterwards.
  */
  const [balanceRows, usage, ledger] = await Promise.all([
    db
      .select({
        balanceMicros: schema.workspace.balanceMicros,
        balanceFloorMicros: schema.workspace.balanceFloorMicros,
      })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, workspace.id))
      .limit(1),

    db
      .select({
        day: schema.dailyUsage.day,
        totalCostMicros: schema.dailyUsage.totalCostMicros,
        callCount: schema.dailyUsage.callCount,
      })
      .from(schema.dailyUsage)
      .where(
        and(
          eq(schema.dailyUsage.workspaceId, workspace.id),
          gte(schema.dailyUsage.day, spendWindowStart()),
          /*
            Workspace totals only.

            `dailyUsage` holds a row per workspace per day *and* a row per agent per
            day, distinguished by `agentId` being null on the total. Without this
            filter every figure would be the total plus every agent's share of it —
            roughly double, and silently so. The `nullsNotDistinct` constraint on that
            table exists to keep the totals unique, and this is the read that depends
            on it.
          */
          // `isNull`, not `eq(column, null)`: SQL comparison to NULL yields NULL rather
          // than true, so the equality form matches no rows at all and the chart would
          // be silently empty.
          isNull(schema.dailyUsage.agentId),
        ),
      )
      .orderBy(schema.dailyUsage.day),

    db
      .select({
        id: schema.ledgerEntry.id,
        kind: schema.ledgerEntry.kind,
        amountMicros: schema.ledgerEntry.amountMicros,
        description: schema.ledgerEntry.description,
        createdAt: schema.ledgerEntry.createdAt,
      })
      .from(schema.ledgerEntry)
      .where(eq(schema.ledgerEntry.workspaceId, workspace.id))
      .orderBy(desc(schema.ledgerEntry.createdAt))
      .limit(LEDGER_PAGE_SIZE),
  ]);

  const balances = balanceRows[0] ?? {
    balanceMicros: workspace.balanceMicros,
    balanceFloorMicros: 0,
  };

  /**
   * What is actually spendable: the balance above the floor.
   *
   * This is the number that decides whether a call can be placed, and it is not the
   * balance. Clamped at zero because a balance already under its floor is not negative
   * spendable credit, it is none.
   */
  const spendableMicros = Math.max(balances.balanceMicros - balances.balanceFloorMicros, 0);
  const isBelowFloor = balances.balanceMicros <= balances.balanceFloorMicros;

  const windowSpendMicros = usage.reduce((total, day) => total + day.totalCostMicros, 0);
  const windowCalls = usage.reduce((total, day) => total + day.callCount, 0);

  const chartData = usage.map((day) => {
    const labels = dayLabels(day.day, workspace.timezone);
    return {
      label: labels.full,
      shortLabel: labels.short,
      value: day.totalCostMicros,
    };
  });

  return (
    <PageBody>
      <PageHeader
        eyebrow="Settings"
        title="Billing"
        description="What is left on the balance, what has been spent, and where the money went."
      />

      <Row gap="md" align="stretch" className="grid grid-cols-1 sm:grid-cols-3">
        <Card elevation="flat" tone={isBelowFloor ? "danger" : "default"}>
          <StatTile
            label="Available to spend"
            value={formatMicroDollars(spendableMicros)}
            detail={
              isBelowFloor
                ? "At or below the floor, so new calls are not being placed."
                : "The balance above the floor. This is what new calls draw on."
            }
          />
        </Card>
        <Card elevation="flat">
          <StatTile
            label="Balance"
            value={formatMicroDollars(balances.balanceMicros)}
            detail={`Reserve floor ${formatMicroDollars(balances.balanceFloorMicros)}`}
          />
        </Card>
        <Card elevation="flat">
          <StatTile
            label={`Spent, last ${SPEND_WINDOW_DAYS} days`}
            value={formatMicroDollars(windowSpendMicros)}
            detail={
              windowCalls === 0
                ? "No calls in this period."
                : `Across ${windowCalls.toLocaleString("en-GB")} calls.`
            }
          />
        </Card>
      </Row>

      {/*
        The floor, explained in plain language rather than as a labelled number.

        It is the setting most likely to be mistaken for a bug: someone with credit left
        sees calls stop and concludes the platform is broken. Saying why here, next to
        the figure, is cheaper than the support conversation.
      */}
      <Card elevation="flat" tone="accent">
        <Stack gap="sm">
          <Heading level={2} size="sm">
            Why calls stop before the balance reaches zero
          </Heading>
          <Text size="sm" prose>
            A call is billed as it runs, so its final cost is not known when it starts.
            VoxAI keeps {formatMicroDollars(balances.balanceFloorMicros)} in reserve and
            stops placing new calls once the balance reaches it. Without that reserve a
            campaign could spend the last of the credit part-way through a conversation
            and cut the caller off mid-sentence.
          </Text>
          <Text size="xs" tone="muted">
            Calls already in progress are allowed to finish, which is why a balance can
            dip below the floor.
          </Text>
        </Stack>
      </Card>

      <Stack gap="md" as="section" aria-labelledby="billing-spend-heading">
        <Stack gap="xs">
          <Heading level={2} size="sm" id="billing-spend-heading">
            Spend over time
          </Heading>
          <Text size="xs" tone="muted">
            Daily totals for the last {SPEND_WINDOW_DAYS} days, in {workspace.timezone}.
          </Text>
        </Stack>

        <Card elevation="flat">
          {chartData.length === 0 ? (
            <EmptyState
              compact
              icon={<Icon icon={Wallet01Icon} size="lg" />}
              title="No usage yet"
              description="Once calls have run, this shows what each day cost so a spike is visible before the invoice arrives."
            />
          ) : (
            <BarChart
              data={chartData}
              label={`Daily spend for the last ${SPEND_WINDOW_DAYS} days`}
              valueLabel="Spend"
              formatValue={(value) => formatMicroDollars(value)}
              // Thirty labels do not fit a phone. Every fifth keeps the axis readable
              // while the accessible table below carries every date in full.
              labelEvery={5}
            />
          )}
        </Card>
      </Stack>

      <Stack gap="md" as="section" aria-labelledby="billing-ledger-heading">
        <Stack gap="xs">
          <Heading level={2} size="sm" id="billing-ledger-heading">
            Transactions
          </Heading>
          <Text size="xs" tone="muted">
            Every charge and credit, newest first. A charge is negative and a credit
            positive, so the balance is the sum of this list.
          </Text>
        </Stack>

        <Card padding="none" elevation="flat">
          {ledger.length === 0 ? (
            <EmptyState
              compact
              icon={<Icon icon={Wallet01Icon} size="lg" />}
              title="Nothing billed yet"
              description="Charges appear here as calls complete, alongside any top-ups and refunds."
            />
          ) : (
            <Table caption="Billing transactions, newest first">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Date</TableHeaderCell>
                  <TableHeaderCell>Type</TableHeaderCell>
                  <TableHeaderCell>Description</TableHeaderCell>
                  <TableHeaderCell align="end">Amount</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {ledger.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell nowrap>
                      {formatLedgerDate(entry.createdAt, workspace.timezone)}
                    </TableCell>
                    <TableCell nowrap>{ledgerKindLabel(entry.kind)}</TableCell>
                    <TableCell>{entry.description}</TableCell>
                    {/*
                      Tabular and right-aligned so two amounts can be compared digit
                      against digit, which is the only reason to make this a column. The
                      leading minus is the signal for money going out; the sign is a
                      character rather than a color, so it survives without color vision.
                    */}
                    <TableCell align="end" tabular nowrap>
                      {formatSignedMicroDollars(entry.amountMicros)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>

        {ledger.length === LEDGER_PAGE_SIZE ? (
          <HelpText>
            Showing the most recent {LEDGER_PAGE_SIZE} transactions. Older entries are
            kept and will be reachable from an invoice.
          </HelpText>
        ) : null}
      </Stack>
    </PageBody>
  );
}
