import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { and, asc, eq, isNull } from "drizzle-orm";
import { callGuardrailsSchema } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { ButtonLink, Icon, PageBody, PageHeader, Row, Stack } from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../../lib/session";
import {
  CampaignForm,
  type CampaignFormAgent,
  type CampaignFormNumber,
} from "../../../../components/CampaignForm";

export const metadata: Metadata = { title: "New campaign" };

/**
 * Setting up a campaign.
 *
 * The page reads what the form needs to describe the choices — the agents and their
 * calling windows, the workspace's numbers — and the form owns the interaction. The
 * split matters because the guardrails have to be parsed on the server: they live in a
 * `jsonb` column whose `$type<AgentConfig>()` annotation is a compile-time claim the
 * database does not enforce, so the boundary parse belongs where the row is read
 * rather than in a client component that would have to trust it.
 */
export default async function NewCampaignPage() {
  const { workspace } = await requireWorkspace("/campaigns/new");

  // Placing calls spends the workspace's balance, so composing a campaign is an
  // administrative action. Redirected rather than shown a disabled form: a form nobody
  // can submit is a worse explanation than the list they came from.
  if (!canAdminister(workspace.role)) {
    redirect("/campaigns");
  }

  const db = getDb();

  /*
    Every agent, with the config of its pinned version.

    A left join on the pinned version rather than an inner one: an agent with no saved
    version cannot place calls, and it must still appear in the picker — disabled, with
    the reason — because hiding it leaves a user hunting for an agent they know exists.
    Same reasoning the campaign runner gives for its own left join.
  */
  const agentRows = await db
    .select({
      id: schema.agent.id,
      name: schema.agent.name,
      currentVersion: schema.agent.currentVersion,
      config: schema.agentVersion.config,
    })
    .from(schema.agent)
    .leftJoin(
      schema.agentVersion,
      and(
        eq(schema.agentVersion.agentId, schema.agent.id),
        eq(schema.agentVersion.version, schema.agent.currentVersion),
      ),
    )
    .where(and(eq(schema.agent.workspaceId, workspace.id), isNull(schema.agent.archivedAt)))
    .orderBy(asc(schema.agent.name));

  const agents: readonly CampaignFormAgent[] = agentRows.map((row) => {
    /*
      Parsed rather than trusted, and defaulted rather than failed.

      `callGuardrailsSchema`'s defaults are 9-21 enabled, and defaulting to *enabled* is
      the only defensible direction: a missing config must not widen a legal constraint
      to 24 hours. The campaign runner makes the same choice for the same reason.
    */
    const parsed = callGuardrailsSchema.safeParse(row.config?.guardrails ?? {});
    return {
      id: row.id,
      name: row.name,
      guardrails: parsed.success ? parsed.data : callGuardrailsSchema.parse({}),
      isCallable: row.currentVersion !== null,
    };
  });

  // Released numbers are excluded: the row survives so historical calls still resolve
  // their number, but dialling from one would be rejected by the carrier.
  const numberRows = await db
    .select({
      id: schema.phoneNumber.id,
      e164: schema.phoneNumber.e164,
      label: schema.phoneNumber.label,
    })
    .from(schema.phoneNumber)
    .where(
      and(
        eq(schema.phoneNumber.workspaceId, workspace.id),
        isNull(schema.phoneNumber.releasedAt),
      ),
    )
    .orderBy(asc(schema.phoneNumber.e164));

  const numbers: readonly CampaignFormNumber[] = numberRows;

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
          title="New campaign"
          description="Pick an agent, upload the list, and decide how hard to retry. Nothing is dialled until you start it."
        />
      </Stack>

      <CampaignForm agents={agents} numbers={numbers} />
    </PageBody>
  );
}
