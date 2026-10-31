import type { Metadata } from "next";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import { findProvider, utcToZonedLocal } from "@voxai/core";
import { Callout, PageBody, PageHeader } from "@voxai/ui";
import { PlaceCallForm } from "../../../../components/PlaceCallForm";
import { languageName } from "../../../../lib/format";
import { canAdminister, requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "New call" };

/**
 * Placing one call, now or at a set time.
 *
 * The everyday counterpart of a campaign: one person, one agent, optionally later. Also
 * how anyone tests an agent over a real phone line before giving it a list.
 */
export default async function NewCallPage() {
  const { workspace } = await requireWorkspace("/calls/new");
  const db = getDb();

  const [agents, numbers] = await Promise.all([
    db
      .select({
        id: schema.agent.id,
        name: schema.agent.name,
        currentVersion: schema.agent.currentVersion,
        // The saved version the call would run, for the preview beside the form. Null for
        // an agent that has never been saved, which the form lists but cannot place.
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
      .orderBy(asc(schema.agent.name)),
    db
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
      .orderBy(asc(schema.phoneNumber.e164)),
  ]);

  // An hour from now, on the hour, as the suggested time to schedule for.
  const suggested = new Date(Math.ceil((Date.now() + 3_600_000) / 3_600_000) * 3_600_000);
  const [suggestedDate = "", suggestedTime = ""] = utcToZonedLocal(
    suggested,
    workspace.timezone,
  ).split("T");

  return (
    <PageBody>
      <PageHeader
        title="New call"
        description="Have an agent call one person, now or at a time you choose. It is also the way to try an agent on a real phone line."
      />
      {canAdminister(workspace.role) ? (
        <PlaceCallForm
          agents={agents.map((agent) => ({
            id: agent.id,
            name: agent.name,
            isCallable: agent.currentVersion !== null,
            version: agent.currentVersion,
            openingLine: agent.config?.conversation.welcomeMessage ?? null,
            language: agent.config === null ? null : languageName(agent.config.primaryLanguage),
            carrier:
              agent.config === null
                ? null
                : (findProvider("telephony", agent.config.telephonyProvider)?.name ??
                  agent.config.telephonyProvider),
          }))}
          numbers={numbers}
          timezone={workspace.timezone}
          suggestedDate={suggestedDate}
          suggestedTime={suggestedTime}
        />
      ) : (
        <Callout tone="info" title="Only an owner or admin can place calls">
          A call dials a real person on the workspace's carrier account.
        </Callout>
      )}
    </PageBody>
  );
}
