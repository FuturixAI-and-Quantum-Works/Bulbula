"use server";

import { runAction } from "../../../lib/action";
import type { ActionResult } from "../../../lib/action-result";
import { createWorkspaceAudience, deleteWorkspaceAudience } from "../../../lib/audiences";

/**
 * Saving and deleting contact lists. Thin adapters over `lib/audiences`.
 *
 * Admin-only, like campaigns: a list holds people's phone numbers and details, and it is
 * what a campaign calls.
 */

const adminOnly = {
  role: "admin",
  denied: { status: "error", message: "Only an owner or admin can manage contact lists." },
} as const;

export type CreateAudienceResult = ActionResult<{
  readonly status: "created";
  readonly audienceId: string;
}>;

export async function createAudience(input: {
  name: string;
  contacts: readonly {
    readonly toNumber: string;
    readonly variables: Readonly<Record<string, string>>;
    readonly referenceId?: string | undefined;
  }[];
}): Promise<CreateAudienceResult> {
  return runAction(adminOnly, async (context): Promise<CreateAudienceResult> => {
    // Parsed again inside, by the same schema a campaign's contacts pass: the browser's
    // parse decided what to show, this decides what is stored.
    const result = await createWorkspaceAudience(context.db, {
      workspaceId: context.workspace.id,
      userId: context.user.id,
      name: input.name,
      contacts: input.contacts,
    });
    if (result.status === "created") context.revalidate("/audiences");
    return result;
  });
}

export async function deleteAudience(
  audienceId: string,
): Promise<ActionResult<{ readonly status: "ok" }>> {
  return runAction(adminOnly, async (context) => {
    const result = await deleteWorkspaceAudience(context.db, {
      workspaceId: context.workspace.id,
      audienceId,
    });
    if (result.status === "ok") context.revalidate("/audiences");
    return result;
  });
}
