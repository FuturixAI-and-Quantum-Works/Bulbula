"use server";

import { headers } from "next/headers";
import { inArray } from "drizzle-orm";
import { isValidTimezone } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { getAuth } from "../../lib/auth";
import { findDefaultWorkspace } from "../../lib/default-workspace";
import { requireSession } from "../../lib/session";
import { canonicalTimezone } from "../../lib/timezones";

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

/**
 * A URL-safe slug from a workspace name.
 *
 * Lowercased, non-alphanumerics collapsed to single hyphens, and trimmed of leading
 * and trailing ones. The length cap is not cosmetic: the slug is unique across the
 * platform, and an unbounded one lets a pasted paragraph become a database key.
 */
function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      // Strip combining marks, so "Café" becomes "cafe" rather than "caf".
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
  );
}

/**
 * A random suffix, for when a slug is already taken.
 *
 * Base 36 and six characters, which is enough that a collision on the retry is not
 * worth handling and short enough to stay readable in a URL.
 */
function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 8);
}

/**
 * A slug nobody else has.
 *
 * Checks our own table rather than Better Auth's, because ours carries the unique
 * index that would throw, and the two are kept in step by this function being the
 * only thing that writes either. The loop is bounded: an unbounded retry against a
 * database is a way to hang a request rather than a way to succeed.
 *
 * This is a check followed by a write, so two simultaneous signups picking the same
 * name could still collide. The unique index is what actually prevents the duplicate;
 * this only keeps the common case from hitting it, and the caller reports the error if
 * the race is lost.
 */
async function availableSlug(base: string): Promise<string> {
  const db = getDb();
  const preferred = base === "" ? `workspace-${randomSuffix()}` : base;

  /*
    The preferred slug plus four pre-suffixed fallbacks, checked in one query rather
    than one query per candidate. A loop of awaits would be up to five sequential
    round trips to Postgres on a request the user is watching, and every one after
    the first only exists because of a collision that is already improbable.
  */
  const candidates = [
    preferred,
    ...Array.from({ length: 4 }, () => `${preferred}-${randomSuffix()}`),
  ];

  const taken = await db
    .select({ slug: schema.workspace.slug })
    .from(schema.workspace)
    .where(inArray(schema.workspace.slug, candidates));

  const takenSlugs = new Set(taken.map((row) => row.slug));
  const free = candidates.find((slug) => !takenSlugs.has(slug));

  // All five taken means the random suffix is not doing its job. Fall back to
  // something that cannot realistically collide rather than retrying.
  return free ?? `workspace-${randomSuffix()}${randomSuffix()}`;
}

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

  const slug = await availableSlug(slugify(trimmedName));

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
