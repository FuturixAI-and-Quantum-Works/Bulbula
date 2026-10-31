"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAuth } from "../../../lib/auth";
import { requireSession } from "../../../lib/session";

/**
 * Joining a workspace from an invitation link.
 *
 * Better Auth does the work: `acceptInvitation` refuses unless the invitation is
 * pending, unexpired, and addressed to the signed-in user's email, so a link forwarded
 * to the wrong person joins nobody. This action adds the one step the plugin leaves to
 * the caller, pointing the session at the workspace just joined, so the next page is
 * that workspace and not whichever one the user was last in.
 *
 * A server action rather than the page's GET, because accepting changes who has access
 * to a workspace, and a link that did it on load would be triggered by anything that
 * prefetches the URL, such as a chat app's link preview.
 */

export type AcceptInvitationResult =
  { readonly status: "joined" } | { readonly status: "error"; readonly message: string };

const invitationInput = z.object({ invitationId: z.string().min(1).max(128) });

export async function acceptInvitation(input: {
  invitationId: string;
}): Promise<AcceptInvitationResult> {
  const parsed = invitationInput.safeParse(input);
  if (!parsed.success) {
    return { status: "error", message: "That invitation link is not valid." };
  }

  await requireSession(`/accept-invitation/${encodeURIComponent(parsed.data.invitationId)}`);

  const auth = getAuth();
  const requestHeaders = await headers();

  try {
    const accepted = await auth.api.acceptInvitation({
      headers: requestHeaders,
      body: { invitationId: parsed.data.invitationId },
    });

    if (accepted === null) {
      return { status: "error", message: "Could not accept the invitation. Try again." };
    }

    await auth.api.setActiveOrganization({
      headers: requestHeaders,
      body: { organizationId: accepted.invitation.organizationId },
    });
  } catch (cause) {
    // The plugin's own refusals are the expected failures: expired, already used,
    // addressed to someone else, or the workspace is full. Its message names which, and
    // contains nothing secret.
    const message =
      cause instanceof Error ? cause.message : "Could not accept the invitation. Try again.";
    return { status: "error", message };
  }

  revalidatePath("/", "layout");
  return { status: "joined" };
}

export type DeclineInvitationResult =
  { readonly status: "declined" } | { readonly status: "error"; readonly message: string };

/**
 * Turning an invitation down.
 *
 * Better Auth's `rejectInvitation` applies the same checks as accepting: the invitation
 * must be pending and addressed to the signed-in user's email. It marks the row
 * `rejected` rather than deleting it, and `closedReason` on the page treats that as
 * withdrawn, so a declined link stops being a way in.
 */
export async function declineInvitation(input: {
  invitationId: string;
}): Promise<DeclineInvitationResult> {
  const parsed = invitationInput.safeParse(input);
  if (!parsed.success) {
    return { status: "error", message: "That invitation link is not valid." };
  }

  await requireSession(`/accept-invitation/${encodeURIComponent(parsed.data.invitationId)}`);

  try {
    await getAuth().api.rejectInvitation({
      headers: await headers(),
      body: { invitationId: parsed.data.invitationId },
    });
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : "Could not decline the invitation. Try again.";
    return { status: "error", message };
  }

  revalidatePath("/", "layout");
  return { status: "declined" };
}
