"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { isValidTimezone } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { getAuth } from "../../../../lib/auth";
import { canAdminister, requireWorkspace } from "../../../../lib/session";

/**
 * Changing the workspace: its details, its members, and its existence.
 *
 * ## Two systems, one workspace
 *
 * A workspace is a Better Auth `organization` plus our own `workspace` row. Membership,
 * roles, and invitations belong to the plugin, so every member change here goes through
 * its API rather than inserting into `member` directly — the plugin enforces the
 * membership cap, writes ids in its own format, and would be bypassed by a raw insert.
 * Name and slug live in both tables and are written to both, or they drift and the
 * switcher disagrees with this page.
 *
 * ## Authorization
 *
 * Every action re-reads the session and re-checks the role, because a server action is a
 * public endpoint whichever component calls it. Hiding a button is presentation; these
 * checks are the boundary.
 */

export type WorkspaceActionResult =
  | { readonly status: "saved" }
  | { readonly status: "error"; readonly message: string; readonly field?: string };

/**
 * The failure branch both result types share.
 *
 * One named type rather than two identical inline shapes, so a single builder can serve
 * every action here: it is assignable to the error member of `WorkspaceActionResult` and
 * of `InviteResult` alike. Mutable so `field` can be left genuinely absent rather than
 * assigned `undefined` — different types under `exactOptionalPropertyTypes` — without the
 * conditional empty-object spread that hides the omission behind an empty object.
 */
type ActionError = {
  status: "error";
  message: string;
  field?: string;
};

/**
 * The first validation problem, as a message and the field it belongs to.
 *
 * Zod reports a path of `PropertyKey` segments, and only the fields a form actually
 * renders can be marked. So the caller passes the names it knows and this matches against
 * them by identity — which also means a schema growing a nested field cannot silently
 * produce a `field` no input carries. `find` compares with `===`, so no runtime `typeof`
 * check is needed to establish that the segment is one of them.
 */
function firstIssue<Field extends string>(
  error: z.ZodError,
  fields: readonly Field[],
  fallback: string,
) {
  const issue = error.issues[0];
  const [segment] = issue?.path ?? [];
  return {
    message: issue?.message ?? fallback,
    field: fields.find((candidate) => candidate === segment),
  };
}

/**
 * Builds the failure result, attaching `field` only when there is one.
 *
 * Two statements rather than a spread, which is what the omission actually is.
 */
function invalidInput(message: string, field: string | undefined): ActionError {
  const result: ActionError = { status: "error", message };
  if (field !== undefined) {
    result.field = field;
  }
  return result;
}

export type InviteResult =
  | {
      readonly status: "invited";
      /**
       * The invitation's id, which is what an accept link is built from.
       *
       * Returned because nothing emails it. See `inviteMember` below: this deployment
       * configures no `sendInvitationEmail`, so an invitation that is not shown here is
       * an invitation nobody can act on.
       */
      readonly invitationId: string;
      readonly email: string;
    }
  | { readonly status: "error"; readonly message: string; readonly field?: string };

/**
 * A workspace name.
 *
 * Capped for the reason the onboarding action gives: the name reaches a database column
 * and a page title, and an unbounded one lets a pasted paragraph become both.
 */
const nameSchema = z.string().trim().min(1).max(100);

/**
 * A URL slug.
 *
 * Lowercase alphanumerics and single hyphens, and validated rather than slugified. This
 * is a rename of something people have already linked to, so silently rewriting their
 * input to something they did not type is worse than telling them what is allowed.
 */
const slugSchema = z
  .string()
  .trim()
  .min(2)
  .max(48)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Use lowercase letters, numbers, and single hyphens between them.",
  );

/**
 * The roles this UI can assign.
 *
 * Deliberately not `owner`. Transferring ownership is a different operation with
 * different consequences — the current owner may end up unable to undo it — and it
 * deserves its own deliberate flow rather than being a value in a dropdown next to
 * "member".
 */
const assignableRoles = ["admin", "member"] as const;
const roleSchema = z.enum(assignableRoles);

const detailsSchema = z.object({
  name: nameSchema,
  slug: slugSchema,
  /**
   * An IANA zone, checked against the runtime's own database via
   * `Intl.DateTimeFormat`.
   *
   * Not `Intl.supportedValuesOf("timeZone").includes(...)`, which is the obvious
   * implementation and rejects `"UTC"` — the column's own default and the most likely
   * choice for a distributed team. That list holds only the region zones.
   * `isValidTimezone` in `@voxai/core` formats a date in the zone and reports whether
   * the runtime accepted it, which admits `UTC` and every alias besides.
   */
  timezone: z.string().min(1).max(64).refine(isValidTimezone, {
    message: "That is not a timezone this server recognises.",
  }),
});

const inviteSchema = z.object({
  // Lowercased, because an invitation is matched against the address on sign-in and
  // "Sam@example.com" and "sam@example.com" are the same mailbox.
  email: z.string().trim().toLowerCase().pipe(z.string().email()).pipe(z.string().max(320)),
  role: roleSchema,
});

/**
 * Confirms the caller may administer this workspace.
 *
 * Returns the workspace rather than a boolean, so a caller cannot accidentally use the
 * check without the scoped data it authorises.
 */
async function requireAdmin() {
  const { user, workspace } = await requireWorkspace("/settings/workspace");

  if (!canAdminister(workspace.role)) {
    return { ok: false as const, message: "Only an owner or admin can change this." };
  }

  return { ok: true as const, user, workspace };
}

/**
 * Renames the workspace and sets its timezone.
 *
 * Written to both systems, in a deliberate order: Better Auth first, because it owns the
 * slug's uniqueness across organizations and will reject a duplicate, and our row second
 * once that has succeeded. Doing ours first would mean a rejected slug had already been
 * written locally.
 */
export async function updateWorkspaceDetails(input: {
  name: string;
  slug: string;
  timezone: string;
}): Promise<WorkspaceActionResult> {
  const authorized = await requireAdmin();
  if (!authorized.ok) {
    return { status: "error", message: authorized.message };
  }

  const parsed = detailsSchema.safeParse(input);
  if (!parsed.success) {
    const issue = firstIssue(
      parsed.error,
      ["name", "slug", "timezone"],
      "Check the values and try again.",
    );
    return invalidInput(issue.message, issue.field);
  }

  const { name, slug, timezone } = parsed.data;
  const db = getDb();

  /*
    The slug's uniqueness, checked before either write.

    Our own table carries the unique index that would throw, and the check excludes this
    workspace's own row so re-saving an unchanged slug is not a conflict with itself.
    This is a check followed by a write, so a simultaneous rename could still collide —
    the index is what actually prevents the duplicate, and this only turns the common
    case into a readable message instead of a 500.
  */
  const conflicting = await db
    .select({ id: schema.workspace.id })
    .from(schema.workspace)
    .where(and(eq(schema.workspace.slug, slug), ne(schema.workspace.id, authorized.workspace.id)))
    .limit(1);

  if (conflicting.length > 0) {
    return {
      status: "error",
      message: "Another workspace already uses that URL. Pick a different one.",
      field: "slug",
    };
  }

  const auth = getAuth();
  const requestHeaders = await headers();

  try {
    await auth.api.updateOrganization({
      headers: requestHeaders,
      body: {
        organizationId: authorized.workspace.organizationId,
        data: { name, slug },
      },
    });
  } catch (cause) {
    // Rethrown with context rather than swallowed: the user gets a message, and the
    // original stays reachable in the logs or a failing rename is undiagnosable.
    throw new Error(`Failed to update organization for workspace "${authorized.workspace.id}"`, {
      cause,
    });
  }

  await db
    .update(schema.workspace)
    .set({ name, slug, timezone })
    .where(eq(schema.workspace.id, authorized.workspace.id));

  /*
    The layout as well as this page.

    The workspace name is in the sidebar's switcher, which the dashboard layout renders.
    Revalidating only this route would leave the old name in the chrome next to the new
    one in the form, which reads as the save having failed.
  */
  revalidatePath("/settings/workspace");
  revalidatePath("/", "layout");
  return { status: "saved" };
}

/**
 * Invites someone by email.
 *
 * **Nothing sends an email.** `apps/web/lib/auth.ts` configures no
 * `sendInvitationEmail`, so the plugin creates the invitation row and delivers nothing.
 * That is why this returns the invitation id: the UI shows the link for the inviter to
 * pass on themselves. Reporting "invitation sent" would be a plain falsehood, and the
 * kind that surfaces a week later as "they never got it".
 */
export async function inviteMember(input: { email: string; role: string }): Promise<InviteResult> {
  const authorized = await requireAdmin();
  if (!authorized.ok) {
    return { status: "error", message: authorized.message };
  }

  const parsed = inviteSchema.safeParse(input);
  if (!parsed.success) {
    const issue = firstIssue(parsed.error, ["email", "role"], "Enter a valid email address.");
    // `ActionError` is assignable to this union's error member too, which is why the
    // builder is shared rather than duplicated per result type.
    return invalidInput(issue.message, issue.field);
  }

  const auth = getAuth();

  try {
    /*
      `createInvitation`, not `inviteMember`.

      The route is `/organization/invite-member` and the client method is
      `inviteMember`, but the server-side handle Better Auth exposes on `auth.api` is
      named after the internal endpoint. Reaching for the client name here typechecks as
      a missing property rather than failing at runtime, which is the good outcome, but
      it costs a detour through the plugin's source to discover.
    */
    const invitation = await auth.api.createInvitation({
      headers: await headers(),
      body: {
        email: parsed.data.email,
        role: parsed.data.role,
        organizationId: authorized.workspace.organizationId,
      },
    });

    if (invitation === null) {
      return { status: "error", message: "Could not create the invitation. Try again." };
    }

    revalidatePath("/settings/workspace");
    return { status: "invited", invitationId: invitation.id, email: parsed.data.email };
  } catch (cause) {
    /*
      The plugin's own refusals are the expected failures here — already a member,
      already invited, membership limit reached — and each is something the user can act
      on. Its message is surfaced rather than replaced, since it names which of those
      happened, and it contains no secret.
    */
    const message =
      cause instanceof Error
        ? cause.message
        : "Could not invite that address. They may already be a member.";
    return { status: "error", message };
  }
}

/** Withdraws a pending invitation. */
export async function cancelInvitation(input: {
  invitationId: string;
}): Promise<WorkspaceActionResult> {
  const authorized = await requireAdmin();
  if (!authorized.ok) {
    return { status: "error", message: authorized.message };
  }

  const parsed = z.object({ invitationId: z.string().min(1).max(128) }).safeParse(input);
  if (!parsed.success) {
    return { status: "error", message: "That invitation is not one we recognise." };
  }

  /*
    Ownership, checked before asking Better Auth to cancel.

    An invitation id arriving from a browser is user input, and the plugin authorises by
    the caller's role in the invitation's *own* organization — so an admin of workspace A
    passing an id from workspace B is the case to rule out. Scoping the lookup by our
    organization id is what does it.
  */
  const db = getDb();
  const owned = await db
    .select({ id: schema.invitation.id })
    .from(schema.invitation)
    .where(
      and(
        eq(schema.invitation.id, parsed.data.invitationId),
        eq(schema.invitation.organizationId, authorized.workspace.organizationId),
      ),
    )
    .limit(1);

  if (owned.length === 0) {
    return { status: "error", message: "That invitation is not part of this workspace." };
  }

  const auth = getAuth();
  await auth.api.cancelInvitation({
    headers: await headers(),
    body: { invitationId: parsed.data.invitationId },
  });

  revalidatePath("/settings/workspace");
  return { status: "saved" };
}

/**
 * Removes someone from the workspace.
 *
 * The member id is verified against this organization first, for the same reason
 * cancelling an invitation is. Better Auth refuses to remove the last owner, which is the
 * guard that stops a workspace being left with nobody who can administer it.
 */
export async function removeMember(input: { memberId: string }): Promise<WorkspaceActionResult> {
  const authorized = await requireAdmin();
  if (!authorized.ok) {
    return { status: "error", message: authorized.message };
  }

  const parsed = z.object({ memberId: z.string().min(1).max(128) }).safeParse(input);
  if (!parsed.success) {
    return { status: "error", message: "That member is not one we recognise." };
  }

  const db = getDb();
  const rows = await db
    .select({ userId: schema.member.userId, role: schema.member.role })
    .from(schema.member)
    .where(
      and(
        eq(schema.member.id, parsed.data.memberId),
        eq(schema.member.organizationId, authorized.workspace.organizationId),
      ),
    )
    .limit(1);

  const member = rows[0];
  if (member === undefined) {
    return { status: "error", message: "That person is not a member of this workspace." };
  }

  if (member.userId === authorized.user.id) {
    return {
      status: "error",
      // Removing yourself is a different action with a different consequence: you lose
      // access to everything here. It belongs behind its own control, not behind the
      // button next to everyone else's name.
      message: "You cannot remove yourself. Ask another owner or admin to do it.",
    };
  }

  const auth = getAuth();

  try {
    await auth.api.removeMember({
      headers: await headers(),
      body: {
        memberIdOrEmail: parsed.data.memberId,
        organizationId: authorized.workspace.organizationId,
      },
    });
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : "Could not remove that member. Try again.";
    return { status: "error", message };
  }

  revalidatePath("/settings/workspace");
  return { status: "saved" };
}

/** Changes a member's role between admin and member. */
export async function updateMemberRole(input: {
  memberId: string;
  role: string;
}): Promise<WorkspaceActionResult> {
  const authorized = await requireAdmin();
  if (!authorized.ok) {
    return { status: "error", message: authorized.message };
  }

  const parsed = z
    .object({ memberId: z.string().min(1).max(128), role: roleSchema })
    .safeParse(input);
  if (!parsed.success) {
    return { status: "error", message: "Pick either admin or member." };
  }

  const db = getDb();
  const rows = await db
    .select({ role: schema.member.role })
    .from(schema.member)
    .where(
      and(
        eq(schema.member.id, parsed.data.memberId),
        eq(schema.member.organizationId, authorized.workspace.organizationId),
      ),
    )
    .limit(1);

  const member = rows[0];
  if (member === undefined) {
    return { status: "error", message: "That person is not a member of this workspace." };
  }

  if (member.role === "owner") {
    return {
      status: "error",
      message: "An owner's role cannot be changed here. Transfer ownership first.",
    };
  }

  const auth = getAuth();

  try {
    await auth.api.updateMemberRole({
      headers: await headers(),
      body: {
        memberId: parsed.data.memberId,
        role: parsed.data.role,
        organizationId: authorized.workspace.organizationId,
      },
    });
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : "Could not change that role. Try again.";
    return { status: "error", message };
  }

  revalidatePath("/settings/workspace");
  return { status: "saved" };
}

/**
 * Deletes the workspace and everything in it.
 *
 * ## What this destroys
 *
 * Deleting the organization cascades to our `workspace` row through
 * `workspace.organizationId`, and from there to every agent, call, recording, phone
 * number, knowledge base, and provider credential the workspace owns. The cascade on
 * `provider_credential` is the one that matters most: a deleted tenant's encrypted keys
 * must not outlive it.
 *
 * `ledger_entry` is the exception. It references the workspace with `onDelete: "restrict"`
 * because it is the financial record, so a workspace with any billing history **cannot**
 * be deleted until that is settled. This action reports that rather than letting Postgres
 * raise a foreign-key violation the user cannot interpret.
 *
 * ## Owner only
 *
 * An admin can invite and remove people; only an owner can destroy the workspace. This is
 * the one place `canAdminister` is deliberately not the check.
 */
export async function deleteWorkspace(input: {
  confirmation: string;
}): Promise<WorkspaceActionResult> {
  const { workspace } = await requireWorkspace("/settings/workspace");

  if (workspace.role !== "owner") {
    return { status: "error", message: "Only the workspace owner can delete it." };
  }

  /*
    The typed confirmation, re-checked here.

    The client requires it before enabling the button, and that is a convenience rather
    than a control: this action is reachable directly. Compared after trimming, because a
    name pasted with a trailing space is the same name, and case-sensitively, because
    this is the deliberate friction that makes the deletion intentional.
  */
  if (input.confirmation.trim() !== workspace.name) {
    return {
      status: "error",
      message: "The name did not match, so nothing was deleted.",
      field: "confirmation",
    };
  }

  const db = getDb();

  const ledgerRows = await db
    .select({ id: schema.ledgerEntry.id })
    .from(schema.ledgerEntry)
    .where(eq(schema.ledgerEntry.workspaceId, workspace.id))
    .limit(1);

  if (ledgerRows.length > 0) {
    return {
      status: "error",
      message:
        "This workspace has billing history, which VoxAI keeps as a financial record, so it cannot be deleted yet. Contact support to close the account.",
    };
  }

  const auth = getAuth();

  try {
    await auth.api.deleteOrganization({
      headers: await headers(),
      body: { organizationId: workspace.organizationId },
    });
  } catch (cause) {
    throw new Error(`Failed to delete organization for workspace "${workspace.id}"`, { cause });
  }

  /*
    Onboarding, not the overview.

    The session's active organization now points at something that no longer exists, so
    `requireWorkspace` would redirect to onboarding from wherever we sent them. Going
    there directly skips a bounce through a page that cannot render.
  */
  revalidatePath("/", "layout");
  redirect("/onboarding");
}
