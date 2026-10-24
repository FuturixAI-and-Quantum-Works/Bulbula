"use server";

import { headers } from "next/headers";
import { isValidTimezone } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { getAuth } from "../../lib/auth";
import { findDefaultWorkspace } from "../../lib/default-workspace";
import { requireSession } from "../../lib/session";
import { canonicalTimezone } from "../../lib/timezones";
import { availableSlug, slugify } from "../../lib/workspace-slug";

/**
 * Creating a workspace.
 *
 * A workspace is two rows in two systems: a Better Auth `organization`, which owns
 * membership and roles, and our own `workspace`, which owns the domain state Better
 * Auth knows nothing about, such as the timezone. Both have to exist
 * or the workspace is unusable, and `requireWorkspace` treats an organization with no
 * workspace row as interrupted onboarding and sends the user back here. That recovery
 * path is what this function is written around: it is safe to run twice.
 *
 * A server action rather than a route handler because the form that calls it is a
 * client component and needs the result back inline. It runs on the server either
 * way, which is what matters: creating an organization is not something a browser
 * should be trusted to describe.
 */

export type CreateWorkspaceResult =
  { status: "created"; slug: string } | { status: "error"; message: string };

export async function createWorkspace(
  name: string,
  timezone: string,
): Promise<CreateWorkspaceResult> {
  // The action is a public endpoint whichever component calls it, so the session
  // check happens here rather than being inherited from the page that rendered the
  // form. A server action reached directly with a crafted request would otherwise
  // create an organization for nobody.
  const { user } = await requireSession("/onboarding");

  const trimmedName = name.trim();
  if (trimmedName === "") {
    return { status: "error", message: "Give the workspace a name." };
  }
  if (trimmedName.length > 100) {
    return { status: "error", message: "Use 100 characters or fewer." };
  }

  /*
    Checked with `isValidTimezone` rather than membership in `supportedValuesOf`, which
    omits `UTC` and lists legacy spellings, and stored under its current registry name so
    this page and the workspace settings page never show two spellings of one zone.
  */
  if (!isValidTimezone(timezone)) {
    return { status: "error", message: "Pick a timezone from the list." };
  }

  const auth = getAuth();
  const requestHeaders = await headers();
  const db = getDb();

  /*
    A user who already has a workspace is put back in it rather than given another.

    The page redirects such a user before showing the form, but the form can still be
    submitted from a tab opened earlier, or twice. Onboarding bootstraps a first
    workspace; it is not a way to add one, and a second here is the duplicate the page
    check exists to prevent.
  */
  const existing = await findDefaultWorkspace(db, user.id);
  if (existing !== null) {
    await auth.api.setActiveOrganization({
      headers: requestHeaders,
      body: { organizationId: existing.organizationId },
    });
    return { status: "created", slug: existing.slug };
  }

  const slug = await availableSlug(db, slugify(trimmedName));

  let organizationId: string;
  try {
    const organization = await auth.api.createOrganization({
      headers: requestHeaders,
      body: { name: trimmedName, slug },
    });

    if (organization === null) {
      return {
        status: "error",
        message: "Could not create the workspace. Try again in a moment.",
      };
    }

    organizationId = organization.id;
  } catch (cause) {
    // Rethrowing with context rather than swallowing: the message reaches the user,
    // but the original error has to stay reachable in the logs or a failing signup is
    // undiagnosable.
    throw new Error(`Failed to create organization for workspace "${slug}"`, { cause });
  }

  /*
    The workspace row.

    An `onConflictDoNothing` on the organization id rather than a plain insert,
    because this is the exact point onboarding can be interrupted: if the
    organization was created on a previous attempt and the workspace row was not,
    the user is sent back here and runs this again. Without it the retry would fail
    on the unique index and leave them permanently stuck one step from a working
    account.
  */
  await db
    .insert(schema.workspace)
    .values({ organizationId, name: trimmedName, slug, timezone: canonicalTimezone(timezone) })
    .onConflictDoNothing({ target: schema.workspace.organizationId });

  /*
    Point the session at the new workspace.

    Without this the user has a workspace and a session that does not know it, so
    `requireWorkspace` finds no active organization and sends them straight back to
    onboarding — a loop that looks like the form not working. Better Auth tracks the
    active organization on the session, which is why this is a call rather than a
    field on our own row.
  */
  await auth.api.setActiveOrganization({
    headers: requestHeaders,
    body: { organizationId },
  });

  return { status: "created", slug };
}
