import type { Metadata } from "next";
import Link from "next/link";
import { Add01Icon, Alert02Icon, TelephoneIcon } from "@hugeicons/core-free-icons";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import {
  Badge,
  ButtonLink,
  Callout,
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
} from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../lib/session";
import { formatPhoneNumber } from "../../../lib/format";
import { countryName, numberProblems, numberProblemSummary } from "../../../lib/number-routing";
import { loadNumberRows } from "../../../lib/number-routes";
import { AddNumbersPanel } from "../../../components/AddNumbersPanel";
import { NumberRoutingControl } from "../../../components/NumberRoutingControl";
import { NumberRouteStatus } from "../../../components/NumberRouteStatus";
import { RemoveNumberButton } from "../../../components/RemoveNumberButton";

export const metadata: Metadata = { title: "Phone numbers" };

/** Where a carrier account is connected. */
const CONNECTIONS_HREF = "/connections";

/** Where the "Connect a carrier number" section sits on this page. */
const ADD_HREF = "#add";

/**
 * Phone numbers, as Bulbula routes them.
 *
 * Bulbula never buys or releases a number. They live on the user's own carrier account,
 * and this page imports them, points each at this install's engine, and picks the agent
 * that answers. A number can reach nobody in two independent ways, no agent or a carrier
 * that sends calls elsewhere, and the second is invisible from inside Bulbula, so the page
 * says how many numbers are affected and each row says which problem it has.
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
  const problems = numberProblemSummary(rows);

  const connectLink = (
    <ButtonLink as={Link} href={CONNECTIONS_HREF} variant="secondary">
      Connect a carrier
    </ButtonLink>
  );

  const addLink = (
    <ButtonLink href={ADD_HREF} variant="primary" startIcon={<Icon icon={Add01Icon} />}>
      Connect a carrier number
    </ButtonLink>
  );

  const canAdd = mayAdminister && carriers.length > 0;

  return (
    <PageBody>
      <PageHeader
        title="Phone numbers"
        description="Numbers come from your carrier account. Choose which agent answers each one."
        actions={
          rows.length === 0 || !mayAdminister ? undefined : canAdd ? addLink : connectLink
        }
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
              action={mayAdminister ? addLink : undefined}
            />
          )}
        </Card>
      ) : (
        <Stack gap="lg">
          {problems === null ? null : (
            <Callout
              tone="warning"
              icon={<Icon icon={Alert02Icon} />}
              title={problems.title}
            >
              {problems.detail}
            </Callout>
          )}

          <Card padding="none" className="overflow-hidden">
            <Table caption="Phone numbers in this workspace">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Number</TableHeaderCell>
                  <TableHeaderCell>Carrier</TableHeaderCell>
                  <TableHeaderCell>Answered by</TableHeaderCell>
                  <TableHeaderCell>Capabilities</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell labelHidden align="end">
                    Actions
                  </TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => {
                  const formatted = formatPhoneNumber(row.e164) ?? row.e164;
                  const subline = [row.label, row.country === null ? null : countryName(row.country)]
                    .filter((part): part is string => part !== null)
                    .join(" · ");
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
                          {subline === "" ? null : (
                            <Text size="xs" tone="muted">
                              {subline}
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
                        <Row gap="xs" wrap={false}>
                          {row.voiceEnabled ? <Badge>Voice</Badge> : null}
                          {row.smsEnabled ? <Badge>SMS</Badge> : null}
                          {row.voiceEnabled || row.smsEnabled ? null : (
                            <Text size="xs" tone="subtle">
                              None
                            </Text>
                          )}
                        </Row>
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

          <Text size="xs" tone="subtle">
            Removing a number only detaches it from Bulbula. It stays on your carrier account.
          </Text>
        </Stack>
      )}

      {canAdd ? <AddNumbersPanel carriers={carriers} agents={agents} /> : null}
    </PageBody>
  );
}
