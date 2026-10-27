import type { Metadata } from "next";
import Link from "next/link";
import { TelephoneIcon } from "@hugeicons/core-free-icons";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import {
  ButtonLink,
  Card,
  EmptyState,
  Icon,
  PageBody,
  PageHeader,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
} from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../lib/session";
import { formatPhoneNumber } from "../../../lib/format";
import { numberProblems } from "../../../lib/number-routing";
import { loadNumberRows } from "../../../lib/number-routes";
import { ImportNumbersDialog } from "../../../components/ImportNumbersDialog";
import { NumberRoutingControl } from "../../../components/NumberRoutingControl";
import { NumberRouteStatus } from "../../../components/NumberRouteStatus";
import { RemoveNumberButton } from "../../../components/RemoveNumberButton";

export const metadata: Metadata = { title: "Phone numbers" };

/** Where a carrier account is connected. One constant, since the page is moving. */
const CONNECTIONS_HREF = "/settings/providers";

/**
 * Phone numbers, as Bulbula routes them.
 *
 * Bulbula never buys or releases a number. They live on the user's own carrier account,
 * and this page imports them, points each at this install's engine, and picks the agent
 * that answers. A number can reach nobody in two independent ways, no agent or a carrier
 * that sends calls elsewhere, and the second is invisible from inside Bulbula, so each row
 * says which it is.
 */
export default async function NumbersPage() {
  const { workspace } = await requireWorkspace("/numbers");
  const mayAdminister = canAdminister(workspace.role);

  const { rows, carriers } = await loadNumberRows(workspace.id);

  // Archived agents are left out: pointing a number at one is not something to offer.
  const agents = await getDb()
    .select({ id: schema.agent.id, name: schema.agent.name })
    .from(schema.agent)
    .where(and(eq(schema.agent.workspaceId, workspace.id), isNull(schema.agent.archivedAt)))
    .orderBy(asc(schema.agent.name));

  const carriersById = new Map(carriers.map((carrier) => [carrier.id, carrier]));
  const problemCount = rows.filter((row) => numberProblems(row).length > 0).length;

  const connectLink = (
    <ButtonLink as={Link} href={CONNECTIONS_HREF} variant="secondary">
      Connect a carrier
    </ButtonLink>
  );

  const headerAction = !mayAdminister ? undefined : carriers.length > 0 ? (
    <ImportNumbersDialog carriers={carriers} agents={agents} />
  ) : (
    connectLink
  );

  return (
    <PageBody>
      <PageHeader
        title="Phone numbers"
        description="Numbers come from your carrier account. Choose which agent answers each one."
        actions={rows.length === 0 ? undefined : headerAction}
      />

      {rows.length === 0 ? (
        <Card padding="none">
          {carriers.length === 0 ? (
            <EmptyState
              icon={<Icon icon={TelephoneIcon} size="display" />}
              title="Connect a carrier first"
              description="Bulbula answers calls on numbers from your own carrier account. Connect Twilio, Plivo, Telnyx, Exotel or Vonage, then import a number."
              action={mayAdminister ? connectLink : undefined}
            />
          ) : (
            <EmptyState
              icon={<Icon icon={TelephoneIcon} size="display" />}
              title="No numbers yet"
              description={
                mayAdminister
                  ? "Import a number from your carrier account, then choose the agent that answers it."
                  : "An owner or admin can import numbers from your carrier account."
              }
              action={
                mayAdminister ? (
                  <ImportNumbersDialog carriers={carriers} agents={agents} />
                ) : undefined
              }
            />
          )}
        </Card>
      ) : (
        <Stack gap="md">
          {problemCount === 0 ? null : (
            <Text size="sm" tone="warning">
              {problemCount === 1
                ? "1 number won't reach an agent."
                : `${problemCount} numbers won't reach an agent.`}
            </Text>
          )}

          <Card padding="none" className="overflow-hidden">
            <Table caption="Phone numbers in this workspace">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Number</TableHeaderCell>
                  <TableHeaderCell>Carrier</TableHeaderCell>
                  <TableHeaderCell>Answered by</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell labelHidden align="end">
                    Actions
                  </TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => {
                  const formatted = formatPhoneNumber(row.e164) ?? row.e164;
                  return (
                    <TableRow
                      key={row.id}
                      tone={numberProblems(row).length > 0 ? "warning" : "default"}
                    >
                      <TableCell nowrap>
                        <Stack gap="none">
                          <Text size="sm" mono>
                            {formatted}
                          </Text>
                          {row.label === null ? null : (
                            <Text size="xs" tone="muted">
                              {row.label}
                            </Text>
                          )}
                        </Stack>
                      </TableCell>

                      <TableCell nowrap>
                        <Text size="sm">{row.providerName}</Text>
                      </TableCell>

                      <TableCell>
                        <NumberRoutingControl
                          numberId={row.id}
                          numberLabel={formatted}
                          inboundAgentId={row.inboundAgentId}
                          agents={agents}
                          canAdminister={mayAdminister}
                        />
                      </TableCell>

                      <TableCell>
                        <NumberRouteStatus
                          row={row}
                          carrier={carriersById.get(row.provider)}
                          connectionsHref={CONNECTIONS_HREF}
                          mayAdminister={mayAdminister}
                        />
                      </TableCell>

                      <TableCell align="end" nowrap>
                        {mayAdminister ? (
                          <RemoveNumberButton
                            numberId={row.id}
                            numberLabel={formatted}
                            providerName={row.providerName}
                            inboundAgentName={row.inboundAgentName}
                          />
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>
        </Stack>
      )}
    </PageBody>
  );
}
