import { and, desc, eq, isNotNull, max, sql } from "drizzle-orm";
import { schema, type Database } from "@voxai/db";

/**
 * Which workspace a session should open in when it has none selected.
 *
 * Better Auth starts every new session with `activeOrganizationId` null. Before
 * this existed, `requireWorkspace` read that as "no workspace yet" and sent the
 * user to onboarding, so a returning user who signed in again was shown the
 * create form and made a second workspace with a suffixed slug. One install
 * collected six workspaces for one user that way.
 *
 * A null active organization therefore means "not chosen yet", and this picks
 * one from what the user already belongs to. Only a user with no workspace at
 * all has nothing to pick, and only that user belongs on onboarding.
 */

export type DefaultWorkspace = {
  organizationId: string;
  slug: string;
};

/**
 * The workspace a user should land in, or null when they belong to none.
 *
 * The one they used last wins, read from the newest session that had it
 * active, so someone who switched to a client's workspace yesterday is not
 * bounced back to their first one. A workspace never opened in any surviving
 * session falls back to the newest, which is the one a user who has only ever
 * signed in once just created.
 *
 * Joins to `workspace` rather than reading `member` alone: an organization with
 * no workspace row is interrupted onboarding, and landing a user in it would
 * only redirect them again.
 */
export async function findDefaultWorkspace(
  db: Database,
  userId: string,
): Promise<DefaultWorkspace | null> {
  const lastUsed = db
    .select({
      organizationId: schema.session.activeOrganizationId,
      lastUsedAt: max(schema.session.updatedAt).as("last_used_at"),
    })
    .from(schema.session)
    .where(and(eq(schema.session.userId, userId), isNotNull(schema.session.activeOrganizationId)))
    .groupBy(schema.session.activeOrganizationId)
    .as("last_used");

  const rows = await db
    .select({
      organizationId: schema.workspace.organizationId,
      slug: schema.workspace.slug,
    })
    .from(schema.member)
    .innerJoin(schema.workspace, eq(schema.workspace.organizationId, schema.member.organizationId))
    .leftJoin(lastUsed, eq(lastUsed.organizationId, schema.workspace.organizationId))
    .where(eq(schema.member.userId, userId))
    // Postgres sorts nulls first in a descending order, which would put every
    // never-used workspace ahead of the one actually used last.
    .orderBy(sql`${lastUsed.lastUsedAt} desc nulls last`, desc(schema.workspace.createdAt))
    .limit(1);

  return rows[0] ?? null;
}

/**
 * Point a session that has no usable workspace at the user's default one.
 *
 * Returns the organization the session now points at, or null when the user
 * has no workspace and onboarding is the right place for them.
 *
 * Writes the session row directly rather than calling Better Auth's
 * `setActiveOrganization`, because this runs while a server component renders,
 * where Next refuses to set the cookie that call refreshes. The row is what
 * matters: the cookie cache catches up within its five minutes, and until then
 * each request lands here again and makes the same choice.
 */
export async function restoreDefaultWorkspace(
  db: Database,
  session: { id: string; userId: string },
): Promise<string | null> {
  const fallback = await findDefaultWorkspace(db, session.userId);
  if (fallback === null) {
    return null;
  }

  await db
    .update(schema.session)
    .set({ activeOrganizationId: fallback.organizationId })
    .where(eq(schema.session.id, session.id));

  return fallback.organizationId;
}
