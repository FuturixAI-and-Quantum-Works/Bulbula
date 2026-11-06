import { and, eq, sql } from "drizzle-orm";
import { campaignContactInputSchema, MAX_CONTACT_ROWS } from "@voxai/core";
import { isUniqueViolation, schema, type DatabaseExecutor } from "@voxai/db";
import { z } from "zod";
import type { ActionResult } from "./action-result";

/**
 * Contact lists a workspace keeps for more than one campaign.
 *
 * A list is uploaded once, through the same CSV parser a campaign uses, and a campaign
 * created from it copies its rows (see `copyAudienceIntoCampaign`), so the campaign's
 * progress never depends on the list staying as it was.
 *
 * Trusts the workspace id it is given and scopes every query by it, like every mutation
 * here; the server action resolves that id from the session.
 */

const audienceInputSchema = z.object({
  name: z.string().trim().min(1, "Give the list a name.").max(120, "Use 120 characters or fewer."),
  contacts: z
    .array(campaignContactInputSchema)
    .min(1, "The list has no usable rows.")
    .max(MAX_CONTACT_ROWS),
});

/** Inserts a list's contacts in batches; one statement cannot bind 150,000 rows. */
const BATCH = 500;

export async function createWorkspaceAudience(
  db: DatabaseExecutor,
  params: {
    readonly workspaceId: string;
    readonly userId: string;
    readonly name: string;
    readonly contacts: readonly {
      readonly toNumber: string;
      readonly variables: Readonly<Record<string, string>>;
      readonly referenceId?: string | undefined;
    }[];
  },
): Promise<ActionResult<{ readonly status: "created"; readonly audienceId: string }>> {
  const parsed = audienceInputSchema.safeParse({ name: params.name, contacts: params.contacts });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { status: "error", message: issue?.message ?? "That list could not be saved." };
  }
  const { name, contacts } = parsed.data;
  const columns = Object.keys(contacts[0]?.variables ?? {});

  try {
    const audienceId = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.audience)
        .values({
          workspaceId: params.workspaceId,
          name,
          columns,
          contactCount: contacts.length,
          createdBy: params.userId,
        })
        .returning({ id: schema.audience.id });
      if (row === undefined) throw new Error("The contact list was not written.");

      for (let start = 0; start < contacts.length; start += BATCH) {
        // oxlint-disable-next-line no-await-in-loop -- one transaction runs one query at a time.
        await tx.insert(schema.audienceContact).values(
          contacts.slice(start, start + BATCH).map((contact) => ({
            audienceId: row.id,
            toNumber: contact.toNumber,
            variables: contact.variables,
            referenceId: contact.referenceId ?? null,
          })),
        );
      }
      return row.id;
    });
    return { status: "created", audienceId };
  } catch (cause) {
    if (isUniqueViolation(cause, "audience_workspace_name_key")) {
      return { status: "error", message: "This workspace already has a list with that name." };
    }
    throw new Error(`Failed to save a contact list in workspace ${params.workspaceId}`, { cause });
  }
}

/** Deletes a list. Campaigns made from it keep their own copy of its contacts. */
export async function deleteWorkspaceAudience(
  db: DatabaseExecutor,
  params: { readonly workspaceId: string; readonly audienceId: string },
): Promise<ActionResult<{ readonly status: "ok" }>> {
  const deleted = await db
    .delete(schema.audience)
    .where(
      and(
        eq(schema.audience.id, params.audienceId),
        eq(schema.audience.workspaceId, params.workspaceId),
      ),
    )
    .returning({ id: schema.audience.id });
  return deleted.length === 0
    ? { status: "error", message: "That list no longer exists." }
    : { status: "ok" };
}

/**
 * Copies a list's contacts into a new campaign, inside Postgres.
 *
 * One `insert … select` rather than reading the rows out and writing them back, so a list
 * of a hundred thousand contacts never passes through the web server. Returns how many were
 * copied; zero means the list is not this workspace's or is empty, which the caller refuses.
 */
export async function copyAudienceIntoCampaign(
  db: DatabaseExecutor,
  params: {
    readonly workspaceId: string;
    readonly audienceId: string;
    readonly campaignId: string;
  },
): Promise<number> {
  const result = await db.execute(sql`
    insert into campaign_contact (campaign_id, to_number, variables, reference_id)
    select ${params.campaignId}::uuid, contact.to_number, contact.variables, contact.reference_id
    from audience_contact contact
    join audience list on list.id = contact.audience_id
    where list.id = ${params.audienceId}::uuid and list.workspace_id = ${params.workspaceId}::uuid
  `);
  return result.rowCount ?? 0;
}
