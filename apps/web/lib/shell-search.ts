import { and, desc, eq, ilike, isNull, or } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import type { DynamicKind } from "./breadcrumbs";
import type { SearchResults } from "./shell-search-schema";

/**
 * What the header asks the server: the command palette's search, and the name of
 * the record a breadcrumb points at.
 *
 * Same rule as `queries/calls.ts`, and the same reason: every query takes
 * `workspaceId` first and puts it in the `where`. A search box over all of
 * Postgres that forgets the filter is a cross-tenant leak with a keyboard shortcut.
 */

/** How many of each kind the palette shows. More is scrolling, not finding. */
const PER_KIND = 5;

/**
 * A `LIKE` pattern matching `term` literally anywhere.
 *
 * Wildcards are escaped so a user typing `%` or `_` searches for the character
 * instead of matching every row. Drizzle parameterises the value, so this is
 * correctness rather than injection.
 */
export function containsPattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, "\\$&")}%`;
}

/**
 * The digits of a query, when it looks like part of a phone number.
 *
 * Numbers are stored as E.164 (`+14155550123`) and people type `415 555`, so the
 * query is also matched as bare digits. Three or more, so typing "1" does not
 * match every number in the workspace.
 */
export function phoneDigits(term: string): string | null {
  const digits = term.replace(/\D/g, "");
  return digits.length >= 3 ? digits : null;
}

export async function searchWorkspace(workspaceId: string, term: string): Promise<SearchResults> {
  const db = getDb();
  const pattern = containsPattern(term);
  const digits = phoneDigits(term);
  const digitPattern = digits === null ? null : containsPattern(digits);

  const [agents, calls, numbers, campaigns] = await Promise.all([
    db
      .select({
        id: schema.agent.id,
        name: schema.agent.name,
        description: schema.agent.description,
      })
      .from(schema.agent)
      .where(
        and(
          eq(schema.agent.workspaceId, workspaceId),
          isNull(schema.agent.archivedAt),
          ilike(schema.agent.name, pattern),
        ),
      )
      .orderBy(desc(schema.agent.updatedAt))
      .limit(PER_KIND),

    db
      .select({
        id: schema.call.id,
        agentName: schema.agent.name,
        fromNumber: schema.call.fromNumber,
        toNumber: schema.call.toNumber,
        status: schema.call.status,
        createdAt: schema.call.createdAt,
      })
      .from(schema.call)
      .innerJoin(schema.agent, eq(schema.agent.id, schema.call.agentId))
      .where(
        and(
          eq(schema.call.workspaceId, workspaceId),
          or(
            ilike(schema.call.summary, pattern),
            ilike(schema.agent.name, pattern),
            digitPattern === null ? undefined : ilike(schema.call.fromNumber, digitPattern),
            digitPattern === null ? undefined : ilike(schema.call.toNumber, digitPattern),
          ),
        ),
      )
      .orderBy(desc(schema.call.createdAt))
      .limit(PER_KIND),

    db
      .select({
        id: schema.phoneNumber.id,
        e164: schema.phoneNumber.e164,
        label: schema.phoneNumber.label,
      })
      .from(schema.phoneNumber)
      .where(
        and(
          eq(schema.phoneNumber.workspaceId, workspaceId),
          isNull(schema.phoneNumber.releasedAt),
          or(
            ilike(schema.phoneNumber.label, pattern),
            digitPattern === null ? undefined : ilike(schema.phoneNumber.e164, digitPattern),
          ),
        ),
      )
      .orderBy(desc(schema.phoneNumber.createdAt))
      .limit(PER_KIND),

    db
      .select({
        id: schema.campaign.id,
        name: schema.campaign.name,
        status: schema.campaign.status,
      })
      .from(schema.campaign)
      .where(
        and(eq(schema.campaign.workspaceId, workspaceId), ilike(schema.campaign.name, pattern)),
      )
      .orderBy(desc(schema.campaign.createdAt))
      .limit(PER_KIND),
  ]);

  return {
    agents,
    calls: calls.map((row) => ({
      id: row.id,
      agentName: row.agentName,
      fromNumber: row.fromNumber,
      toNumber: row.toNumber,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    })),
    numbers,
    campaigns,
  };
}

/** Whether a string is a UUID, so a malformed id never reaches a `uuid` column. */
export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/**
 * The display name of the record a breadcrumb points at, or null when it does not
 * exist in this workspace. A call has no name of its own, so it is labelled by the
 * other party's number.
 */
export async function resolveRecordLabel(
  workspaceId: string,
  record: DynamicKind,
  id: string,
): Promise<string | null> {
  // A path segment is user input, and Postgres rejects a non-UUID for a `uuid`
  // column with an error rather than an empty result.
  if (!isUuid(id)) return null;
  const db = getDb();

  switch (record) {
    case "agent": {
      const rows = await db
        .select({ name: schema.agent.name })
        .from(schema.agent)
        .where(and(eq(schema.agent.id, id), eq(schema.agent.workspaceId, workspaceId)))
        .limit(1);
      return rows[0]?.name ?? null;
    }
    case "campaign": {
      const rows = await db
        .select({ name: schema.campaign.name })
        .from(schema.campaign)
        .where(and(eq(schema.campaign.id, id), eq(schema.campaign.workspaceId, workspaceId)))
        .limit(1);
      return rows[0]?.name ?? null;
    }
    case "audience": {
      const rows = await db
        .select({ name: schema.audience.name })
        .from(schema.audience)
        .where(and(eq(schema.audience.id, id), eq(schema.audience.workspaceId, workspaceId)))
        .limit(1);
      return rows[0]?.name ?? null;
    }
    case "knowledge": {
      const rows = await db
        .select({ name: schema.knowledgeBase.name })
        .from(schema.knowledgeBase)
        .where(
          and(eq(schema.knowledgeBase.id, id), eq(schema.knowledgeBase.workspaceId, workspaceId)),
        )
        .limit(1);
      return rows[0]?.name ?? null;
    }
    case "call": {
      const rows = await db
        .select({
          direction: schema.call.direction,
          fromNumber: schema.call.fromNumber,
          toNumber: schema.call.toNumber,
        })
        .from(schema.call)
        .where(and(eq(schema.call.id, id), eq(schema.call.workspaceId, workspaceId)))
        .limit(1);
      const row = rows[0];
      if (row === undefined) return null;
      // The far end: who called in, or who was called.
      const other = row.direction === "inbound" ? row.fromNumber : row.toNumber;
      return other === null ? `Call ${id.slice(0, 8)}` : other;
    }
  }
}
