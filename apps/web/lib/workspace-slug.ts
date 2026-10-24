import { inArray } from "drizzle-orm";
import { schema, type DatabaseExecutor } from "@voxai/db";

/**
 * Slugs for new workspaces, shared by onboarding and by creating another workspace.
 *
 * Server-only, and deliberately not part of a `"use server"` file, where every export
 * would become a public endpoint.
 */

/**
 * A URL-safe slug from a workspace name.
 *
 * Lowercased, non-alphanumerics collapsed to single hyphens, and trimmed of leading
 * and trailing ones. The length cap is not cosmetic: the slug is unique across the
 * platform, and an unbounded one lets a pasted paragraph become a database key.
 */
export function slugify(name: string): string {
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
 * index that would throw, and the two are kept in step by the workspace-creating
 * actions being the only things that write either.
 *
 * This is a check followed by a write, so two simultaneous signups picking the same
 * name could still collide. The unique index is what actually prevents the duplicate;
 * this only keeps the common case from hitting it, and the caller reports the error if
 * the race is lost.
 */
export async function availableSlug(db: DatabaseExecutor, base: string): Promise<string> {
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
