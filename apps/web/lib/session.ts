import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import { hasRole } from "./action-access";
import { getAuth } from "./auth";
import { restoreDefaultWorkspace } from "./default-workspace";

/**
 * Reading the session and the active workspace on the server.
 *
 * Every page and route handler in the dashboard goes through one of these. The
 * point is that no caller ever writes its own workspace lookup: a call recording
 * belongs to exactly one workspace, and a query that forgets to scope by it
 * shows one customer's phone conversations to another. Centralising the lookup
 * means the check exists in one place that can be reviewed.
 */

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  image: string | null;
  emailVerified: boolean;
};

export type ActiveWorkspace = {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  timezone: string;
  /** ISO 4217 code that the workspace's provider rates, and so its call costs, are in. */
  currency: string;
  /** The signed-in user's role in this workspace. */
  role: string;
};

/**
 * The current session, or null.
 *
 * For a surface that renders differently when signed in but does not require it,
 * such as the marketing page or the sign-in form itself.
 */
export async function getSession(): Promise<{ user: SessionUser } | null> {
  const auth = getAuth();
  const result = await auth.api.getSession({ headers: await headers() });

  if (result === null) {
    return null;
  }

  return {
    user: {
      id: result.user.id,
      email: result.user.email,
      name: result.user.name,
      image: result.user.image ?? null,
      emailVerified: result.user.emailVerified,
    },
  };
}

/**
 * The current session, redirecting to sign-in when there is none.
 *
 * The redirect carries the requested path, so a user who followed a link to a
 * specific agent lands back on that agent after signing in rather than on a
 * generic dashboard.
 */
export async function requireSession(returnTo?: string): Promise<{ user: SessionUser }> {
  const session = await getSession();
  if (session === null) {
    const target =
      returnTo === undefined ? "/sign-in" : `/sign-in?next=${encodeURIComponent(returnTo)}`;
    redirect(target);
  }
  return session;
}

/**
 * The signed-in user and the workspace they are currently working in.
 *
 * This is what almost every dashboard page needs. It resolves the active
 * organization from the session, then joins to our own workspace row for the
 * domain state Better Auth does not hold, such as the timezone.
 *
 * Redirects rather than throwing on each failure, because each one has a
 * specific recovery: no session means sign in, no workspace means finish
 * onboarding, and both are pages rather than errors.
 */
export async function requireWorkspace(returnTo?: string): Promise<{
  user: SessionUser;
  workspace: ActiveWorkspace;
}> {
  const auth = getAuth();
  const requestHeaders = await headers();

  const session = await auth.api.getSession({ headers: requestHeaders });
  if (session === null) {
    const target =
      returnTo === undefined ? "/sign-in" : `/sign-in?next=${encodeURIComponent(returnTo)}`;
    redirect(target);
  }

  /**
   * Better Auth tracks which organization the session is scoped to, so switching
   * workspace is a session update rather than a URL parameter. That matters for
   * safety: a workspace id in the URL is something a user can edit, and every
   * query would then have to re-verify membership.
   */
  const db = getDb();

  const loadWorkspace = async (organizationId: string) => {
    const rows = await db
      .select({
        id: schema.workspace.id,
        organizationId: schema.workspace.organizationId,
        name: schema.workspace.name,
        slug: schema.workspace.slug,
        timezone: schema.workspace.timezone,
        currency: schema.workspace.currency,
      })
      .from(schema.workspace)
      .where(eq(schema.workspace.organizationId, organizationId))
      .limit(1);
    return rows[0];
  };

  const selectedOrganizationId = session.session.activeOrganizationId ?? null;
  let workspace =
    selectedOrganizationId === null ? undefined : await loadWorkspace(selectedOrganizationId);

  if (workspace === undefined) {
    /*
      No workspace selected, or the selected one has no workspace row: a session
      from before the session hook in `auth.ts` existed, or one whose workspace was
      deleted. Neither means the user has no workspace, and treating it that way is
      how a returning user ended up on onboarding making a duplicate. Only a user
      with nothing to fall back to goes there.
    */
    const restoredOrganizationId = await restoreDefaultWorkspace(db, session.session);
    if (restoredOrganizationId === null) {
      redirect("/onboarding");
    }
    workspace = await loadWorkspace(restoredOrganizationId);
    if (workspace === undefined) {
      // Deleted between the two reads. Rare enough that onboarding, which is
      // safe to land on, beats a retry loop.
      redirect("/onboarding");
    }
  }

  const activeOrganizationId = workspace.organizationId;

  const membership = await auth.api.getFullOrganization({
    headers: requestHeaders,
    query: { organizationId: activeOrganizationId },
  });

  const role =
    membership?.members.find((member) => member.userId === session.user.id)?.role ?? "member";

  return {
    user: {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      image: session.user.image ?? null,
      emailVerified: session.user.emailVerified,
    },
    workspace: { ...workspace, role },
  };
}

/**
 * Whether a role may perform an owner-only action: starting a campaign, deleting
 * the workspace, removing members.
 *
 * A function rather than a comparison at each call site, so adding an "admin"
 * role later is one edit here instead of a search for every `=== "owner"`.
 */
export function canAdminister(role: string): boolean {
  return hasRole(role, "admin");
}
