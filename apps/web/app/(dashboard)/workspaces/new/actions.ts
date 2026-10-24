"use server";

import { headers } from "next/headers";
import { APIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { isValidTimezone } from "@voxai/core";
import { schema } from "@voxai/db";
import { runAction } from "../../../../lib/action";
import { actionError, firstIssue, type ActionResult } from "../../../../lib/action-result";
import { getAuth } from "../../../../lib/auth";
import { canAdminister } from "../../../../lib/session";
import { canonicalTimezone } from "../../../../lib/timezones";
import { copyWorkspaceSetup, type WorkspaceCopySummary } from "../../../../lib/workspace-copy";
import { availableSlug, slugify } from "../../../../lib/workspace-slug";

/**
 * Creating another workspace, set up from the one the user is in.
 *
 * Onboarding bootstraps a user's first workspace and refuses to make a second, so adding
 * one is this action instead. The new workspace is two rows in two systems, like any
 * other: a Better Auth `organization`, then our `workspace` row. The copy from the current
 * workspace runs in the same transaction as that row, so a failed copy leaves no
 * workspace half set up. The organization is created first, outside the transaction,
 * because Better Auth writes it; a failure after that deletes it again.
 *
 * Copying needs admin rights in the current workspace. Its provider keys can spend the
 * owner's money, and a member who could copy them into a workspace of their own would
 * hold those keys beyond the owner's reach. A member can still create a workspace; it
 * just starts empty.
 */

export type CreateAnotherWorkspaceResult = ActionResult<{
  readonly status: "created";
  /** Null when nothing was copied, because the user is not an admin of the current workspace. */
  readonly copied: WorkspaceCopySummary | null;
}>;

const inputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give the workspace a name.")
    .max(100, "Use 100 characters or fewer."),
  timezone: z
    .string()
    .min(1)
    .max(64)
    .refine(isValidTimezone, { message: "Pick a timezone from the list." })
    .transform(canonicalTimezone),
  includeAgents: z.boolean(),
  includeKnowledgeBases: z.boolean(),
});

export async function createAnotherWorkspace(input: {
  name: string;
  timezone: string;
  includeAgents: boolean;
  includeKnowledgeBases: boolean;
}): Promise<CreateAnotherWorkspaceResult> {
  return runAction(
    { role: "member", returnTo: "/workspaces/new" },
    async (context): Promise<CreateAnotherWorkspaceResult> => {
      const { db, workspace: current, user } = context;

      const parsed = inputSchema.safeParse(input);
      if (!parsed.success) {
        const issue = firstIssue(parsed.error.issues, {
          fields: ["name", "timezone"],
          fallback: "Check the values and try again.",
        });
        return actionError(issue.message, issue.field);
      }
      const { name, timezone, includeAgents, includeKnowledgeBases } = parsed.data;

      const auth = getAuth();
      const requestHeaders = await headers();
      const slug = await availableSlug(db, slugify(name));

      let organizationId: string;
      try {
        const organization = await auth.api.createOrganization({
          headers: requestHeaders,
          body: { name, slug },
        });
        if (organization === null) {
          return actionError("Could not create the workspace. Try again in a moment.");
        }
        organizationId = organization.id;
      } catch (cause) {
        // Better Auth throws for its own refusals, such as the per-user workspace cap, and
        // the user needs to see those. Anything else is unexpected and goes to the logs.
        if (cause instanceof APIError) {
          return actionError(cause.message);
        }
        throw new Error(`Failed to create organization for workspace "${slug}"`, { cause });
      }

      const canCopy = canAdminister(current.role);

      let copied: WorkspaceCopySummary | null;
      try {
        copied = await db.transaction(async (tx) => {
          const [created] = await tx
            .insert(schema.workspace)
            .values({ organizationId, name, slug, timezone })
            .returning({ id: schema.workspace.id });
          if (created === undefined) {
            throw new Error("Workspace insert returned no row");
          }
          if (!canCopy) return null;

          const result = await copyWorkspaceSetup(tx, {
            fromWorkspaceId: current.id,
            toWorkspaceId: created.id,
            userId: user.id,
            options: { includeAgents, includeKnowledgeBases },
          });
          if (!result.ok) {
            // Thrown to roll the transaction back; the message is the user's.
            throw new CopyFailed(result.error.message);
          }
          return result.value;
        });
      } catch (cause) {
        // The organization is the one write the transaction could not undo. Its member
        // row cascades with it, so the user is left exactly as they were.
        await db.delete(schema.organization).where(eq(schema.organization.id, organizationId));
        if (cause instanceof CopyFailed) {
          return actionError(cause.message);
        }
        throw new Error(`Failed to set up workspace "${slug}" from workspace ${current.id}`, {
          cause,
        });
      }

      await auth.api.setActiveOrganization({
        headers: requestHeaders,
        body: { organizationId },
      });

      // The whole dashboard, since every page now reads the new workspace and the
      // switcher in the layout has to list it.
      context.revalidate("/", "layout");
      return { status: "created", copied };
    },
  );
}

/** A copy that failed for a reason the user can be told, such as a missing encryption key. */
class CopyFailed extends Error {}
