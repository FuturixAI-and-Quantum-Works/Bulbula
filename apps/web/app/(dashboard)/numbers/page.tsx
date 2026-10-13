import type { Metadata } from "next";
import { InformationCircleIcon, TelephoneIcon } from "@hugeicons/core-free-icons";
import { and, asc, eq, isNull } from "drizzle-orm";
import { findProvider, telephonyProviders } from "@voxai/core";
import { getDb, listCredentials, schema } from "@voxai/db";
import {
  Badge,
  Callout,
  Card,
  EmptyState,
  Heading,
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
import { BuyNumberDialog } from "../../../components/BuyNumberDialog";
import { NumberRoutingControl } from "../../../components/NumberRoutingControl";
import { ReleaseNumberButton } from "../../../components/ReleaseNumberButton";

export const metadata: Metadata = { title: "Numbers" };

/**
 * Phone numbers.
 *
 * The bridge between an agent and the telephone network. A number is bought from or
 * imported out of a carrier, then pointed at an agent, and until that is done an
 * inbound agent has no way for anyone to reach it.
 *
 * ## Why the unbound numbers are called out
 *
 * A number with no `inboundAgentId` rings and reaches nobody, and that failure is
 * invisible from every other surface: the agent's page cannot show it, because the
 * agent does not know a number exists. So the page states it plainly above the table
 * rather than leaving it to be inferred from a column of "No agent" values.
 *
 * ## Why providers without provisioning still appear
 *
 * Exotel and SIP trunks cannot be bought through an API — `numberProvisioning` is false
 * for both — and hiding that would leave a customer searching for a buy button that
 * will never exist. The page says where those numbers come from and what has to be
 * pointed here instead.
 */
export default async function NumbersPage() {
  const { workspace } = await requireWorkspace("/numbers");

  const db = getDb();

  /*
    The workspace's numbers, with the agent each is bound to.

    Left join on the agent: a number with no `inboundAgentId` is the interesting case —
    it rings and reaches nobody — and an inner join would hide exactly those rows.

    Released numbers are excluded from the list. Their rows survive so historical calls
    still resolve the number they came from, but they are not something the workspace
    controls any more and showing them as active would be wrong.
  */
  const numbers = await db
    .select({
      id: schema.phoneNumber.id,
      e164: schema.phoneNumber.e164,
      provider: schema.phoneNumber.provider,
      providerNumberId: schema.phoneNumber.providerNumberId,
      country: schema.phoneNumber.country,
      label: schema.phoneNumber.label,
      voiceEnabled: schema.phoneNumber.voiceEnabled,
      smsEnabled: schema.phoneNumber.smsEnabled,
      acquiredAt: schema.phoneNumber.acquiredAt,
      inboundAgentId: schema.phoneNumber.inboundAgentId,
      inboundAgentName: schema.agent.name,
    })
    .from(schema.phoneNumber)
    .leftJoin(schema.agent, eq(schema.agent.id, schema.phoneNumber.inboundAgentId))
    .where(
      and(
        eq(schema.phoneNumber.workspaceId, workspace.id),
        isNull(schema.phoneNumber.releasedAt),
      ),
    )
    .orderBy(asc(schema.phoneNumber.e164));

  // The agents a number could be pointed at. Archived ones are excluded: binding a
  // number to an agent that is no longer maintained is not something to offer.
  const agents = await db
    .select({ id: schema.agent.id, name: schema.agent.name })
    .from(schema.agent)
    .where(and(eq(schema.agent.workspaceId, workspace.id), isNull(schema.agent.archivedAt)))
    .orderBy(asc(schema.agent.name));

  /*
    Which carriers this workspace could actually buy through: connected *and* capable of
    provisioning. Both halves are needed — a connected Exotel cannot sell us a number,
    and an unconnected Twilio has no credentials to search with.

    `listCredentials` returns summaries with no secret material in them, which is what
    makes it safe to reach for on a page.
  */
  const credentials = await listCredentials({ workspaceId: workspace.id });
  const connectedProviders = new Set(credentials.map((credential) => credential.provider));

  const provisioners = telephonyProviders
    .filter(
      (provider) => provider.numberProvisioning && connectedProviders.has(provider.id),
    )
    .map((provider) => ({ id: provider.id, name: provider.name }));

  /*
    Carriers in use here that cannot provision. Derived from the numbers actually held
    rather than from the whole catalogue, so the explanation only appears when it is
    relevant to this workspace.
  */
  const manualProviderNames = [
    ...new Set(
      numbers
        .filter((number) => {
          const provider = findProvider("telephony", number.provider);
          return provider !== undefined && provider.kind === "telephony"
            ? !provider.numberProvisioning
            : false;
        })
        .map((number) => {
          const provider = findProvider("telephony", number.provider);
          return provider?.name ?? number.provider;
        }),
    ),
  ];

  const unboundCount = numbers.filter(
    (number) => number.inboundAgentId === null && number.voiceEnabled,
  ).length;

  const mayAdminister = canAdminister(workspace.role);

  return (
    <PageBody>
      <PageHeader
        title="Numbers"
        description="The numbers your agents answer on and place calls from, and which agent handles each one."
        actions={mayAdminister ? <BuyNumberDialog provisioners={provisioners} /> : undefined}
      />

      {numbers.length === 0 ? (
        <Card padding="none" elevation="flat">
          <EmptyState
            icon={<Icon icon={TelephoneIcon} size="display" />}
            title="No numbers yet"
            description={
              provisioners.length === 0
                ? "Connect Twilio, Plivo, or Telnyx in Settings → Providers, then buy a number here. Numbers from Exotel or a SIP trunk are bought at the provider and pointed at VoxAI instead."
                : "Buy a number through a connected carrier, then point it at the agent that should answer it."
            }
            action={mayAdminister ? <BuyNumberDialog provisioners={provisioners} /> : undefined}
          />
        </Card>
      ) : (
        <Stack gap="lg">
          {/*
            The unbound warning, above the table. A number that reaches nobody is the
            one problem this page exists to surface, and it cannot be seen from
            anywhere else in the product.
          */}
          {unboundCount === 0 ? null : (
            <Callout
              tone="warning"
              title={`${unboundCount} ${unboundCount === 1 ? "number has" : "numbers have"} no agent`}
              icon={<Icon icon={InformationCircleIcon} />}
            >
              {unboundCount === 1 ? "It rings" : "They ring"} and nobody answers. Pick an agent
              in the table below to make {unboundCount === 1 ? "it" : "them"} reachable.
            </Callout>
          )}

          <Card padding="none" elevation="flat">
            <Table caption="Phone numbers in this workspace">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Number</TableHeaderCell>
                  <TableHeaderCell>Carrier</TableHeaderCell>
                  <TableHeaderCell>Direction</TableHeaderCell>
                  <TableHeaderCell>Answered by</TableHeaderCell>
                  <TableHeaderCell labelHidden align="end">
                    Actions
                  </TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {numbers.map((number) => {
                  const provider = findProvider("telephony", number.provider);
                  const providerName = provider?.name ?? number.provider;
                  const canProvision =
                    provider !== undefined && provider.kind === "telephony"
                      ? provider.numberProvisioning
                      : false;

                  return (
                    <TableRow key={number.id}>
                      <TableCell nowrap>
                        <Stack gap="none">
                          <Text size="sm" mono>
                            {number.e164}
                          </Text>
                          {number.label === null ? null : (
                            <Text size="xs" tone="muted">
                              {number.label}
                            </Text>
                          )}
                        </Stack>
                      </TableCell>

                      <TableCell nowrap>
                        <Stack gap="none">
                          <Text size="sm">{providerName}</Text>
                          <Text size="xs" tone="subtle">
                            {number.country}
                          </Text>
                        </Stack>
                      </TableCell>

                      <TableCell nowrap>
                        {/*
                          Inbound and outbound are not a stored flag: a number takes
                          calls when an agent is bound to it, and places them when a
                          campaign selects it. So this is derived from what is actually
                          true rather than from a column that could disagree.
                        */}
                        <Row gap="xs" align="center">
                          {number.inboundAgentId === null ? (
                            <Badge tone="neutral" size="sm">
                              Outbound only
                            </Badge>
                          ) : (
                            <Badge tone="accent" size="sm">
                              Inbound and outbound
                            </Badge>
                          )}
                          {number.smsEnabled ? (
                            <Badge tone="neutral" size="sm">
                              SMS
                            </Badge>
                          ) : null}
                        </Row>
                      </TableCell>

                      <TableCell>
                        <NumberRoutingControl
                          numberId={number.id}
                          inboundAgentId={number.inboundAgentId}
                          agents={agents}
                          canAdminister={mayAdminister}
                        />
                      </TableCell>

                      <TableCell align="end" nowrap>
                        {mayAdminister ? (
                          <ReleaseNumberButton
                            numberId={number.id}
                            e164={number.e164}
                            inboundAgentName={number.inboundAgentName}
                            // A provider with no release API, or a row with no carrier
                            // id, cannot be released remotely — the dialog says so
                            // rather than implying the billing stops.
                            canReleaseAtProvider={
                              canProvision && number.providerNumberId !== null
                            }
                            providerName={providerName}
                          />
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>

          {/*
            How a number from a non-provisioning carrier gets here. Only shown when the
            workspace actually holds one, so it is an explanation rather than noise.
          */}
          {manualProviderNames.length === 0 ? null : (
            <Card elevation="flat">
              <Stack gap="sm">
                <Heading level={2} size="sm">
                  {manualProviderNames.join(" and ")}{" "}
                  {manualProviderNames.length === 1 ? "number" : "numbers"}
                </Heading>
                <Text size="sm" tone="muted">
                  {manualProviderNames.join(" and ")}{" "}
                  {manualProviderNames.length === 1 ? "has" : "have"} no number-provisioning
                  API, so {manualProviderNames.length === 1 ? "its" : "their"} numbers are
                  bought and configured in the provider&apos;s own console. VoxAI holds the
                  routing but cannot buy or release{" "}
                  {manualProviderNames.length === 1 ? "it" : "them"} for you.
                </Text>
                <Text size="sm" tone="muted">
                  For inbound calls to reach an agent, the number&apos;s voice webhook at the
                  provider has to point at this installation&apos;s engine. Until it does, the
                  agent chosen above will never be called — the setting here is what we do
                  with the call once the provider sends it.
                </Text>
                <Text size="xs" tone="subtle">
                  Releasing such a number here removes it from VoxAI only. Remove it at the
                  provider too, or the monthly charge continues.
                </Text>
              </Stack>
            </Card>
          )}
        </Stack>
      )}
    </PageBody>
  );
}
