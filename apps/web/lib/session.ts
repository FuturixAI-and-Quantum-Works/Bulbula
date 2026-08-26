import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import { getAuth } from "./auth";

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
  balanceMicros: number;
  timezone: string;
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
 * domain state Better Auth does not hold: balance, timezone, plan.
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
  const activeOrganizationId = session.session.activeOrganizationId ?? null;

  if (activeOrganizationId === null) {
    // Signed in with no workspace selected. Either a brand new account or a
    // session created before any organization existed.
    redirect("/onboarding");
  }

  const db = getDb();

  const rows = await db
    .select({
      id: schema.workspace.id,
      organizationId: schema.workspace.organizationId,
      name: schema.workspace.name,
      slug: schema.workspace.slug,
      balanceMicros: schema.workspace.balanceMicros,
      timezone: schema.workspace.timezone,
    })
    .from(schema.workspace)
    .where(eq(schema.workspace.organizationId, activeOrganizationId))
    .limit(1);

  const workspace = rows[0];
  if (workspace === undefined) {
    // The organization exists in Better Auth but has no workspace row, which
    // means onboarding was interrupted between the two writes.
    redirect("/onboarding");
  }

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
 * Whether a role may perform an owner-only action: billing, deleting the
 * workspace, removing members.
 *
 * A function rather than a comparison at each call site, so adding an "admin"
 * role later is one edit here instead of a search for every `=== "owner"`.
 */
export function canAdminister(role: string): boolean {
  return role === "owner" || role === "admin";
}

/**
 * Asserts that a record belongs to the active workspace.
 *
 * The last line of defence behind the query filters. An id arriving from a URL
 * is user input, and a query that fetches by id alone returns another
 * workspace's row perfectly happily.
 */
export async function assertWorkspaceOwns(
  workspaceId: string,
  table: "agent" | "call" | "campaign" | "phoneNumber" | "knowledgeBase",
  recordId: string,
): Promise<boolean> {
  const db = getDb();

  // A switch rather than a dynamic table lookup, so the compiler checks that
  // each branch names a real table with a real workspace column.
  switch (table) {
    case "agent": {
      const rows = await db
        .select({ id: schema.agent.id })
        .from(schema.agent)
        .where(and(eq(schema.agent.id, recordId), eq(schema.agent.workspaceId, workspaceId)))
        .limit(1);
      return rows.length > 0;
    }
    case "call": {
      const rows = await db
        .select({ id: schema.call.id })
        .from(schema.call)
        .where(and(eq(schema.call.id, recordId), eq(schema.call.workspaceId, workspaceId)))
        .limit(1);
      return rows.length > 0;
    }
    case "campaign": {
      const rows = await db
        .select({ id: schema.campaign.id })
        .from(schema.campaign)
        .where(and(eq(schema.campaign.id, recordId), eq(schema.campaign.workspaceId, workspaceId)))
        .limit(1);
      return rows.length > 0;
    }
    case "phoneNumber": {
      const rows = await db
        .select({ id: schema.phoneNumber.id })
        .from(schema.phoneNumber)
        .where(
          and(eq(schema.phoneNumber.id, recordId), eq(schema.phoneNumber.workspaceId, workspaceId)),
        )
        .limit(1);
      return rows.length > 0;
    }
    case "knowledgeBase": {
      const rows = await db
        .select({ id: schema.knowledgeBase.id })
        .from(schema.knowledgeBase)
        .where(
          and(
            eq(schema.knowledgeBase.id, recordId),
            eq(schema.knowledgeBase.workspaceId, workspaceId),
          ),
        )
        .limit(1);
      return rows.length > 0;
    }
  }
}
