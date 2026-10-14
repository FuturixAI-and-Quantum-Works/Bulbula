import { revalidatePath } from "next/cache";
import { getDb, type Database } from "@voxai/db";
import { hasRole } from "./action-access";
import { requireWorkspace, type ActiveWorkspace, type SessionUser } from "./session";

/**
 * The shell every dashboard server action runs in.
 *
 * Server-only, and deliberately not a `"use server"` file: every export of one of those is
 * a public endpoint, and `runAction` takes a callback no client could supply.
 */

export type ActionContext = {
  readonly db: Database;
  readonly workspace: ActiveWorkspace;
  readonly user: SessionUser;
  /** Queues a path to revalidate when the action finishes. Call it only on success. */
  readonly revalidate: (path: string, type?: "layout" | "page") => void;
};

type Access<Result> =
  | { readonly role: "member"; readonly returnTo?: string }
  | { readonly role: "admin" | "owner"; readonly returnTo?: string; readonly denied: Result };

type QueuedRevalidation = { readonly path: string; readonly type: "layout" | "page" | undefined };

/**
 * The opening every dashboard action shares: resolve the session's workspace, check the
 * role, run, then revalidate what the action queued.
 *
 * Deliberately no `catch`. `requireWorkspace` and some actions call Next's `redirect()`,
 * which throws, and catching it would swallow the navigation. Revalidation runs in
 * `finally`, so a path queued before a redirect is still revalidated.
 */
export async function runAction<Result>(
  // `NoInfer`, so `Result` comes from `run` and a shared `denied` constant cannot narrow it.
  access: Access<NoInfer<Result>>,
  run: (context: ActionContext) => Promise<Result>,
): Promise<Result> {
  const { user, workspace } = await requireWorkspace(access.returnTo);
  if (access.role !== "member" && !hasRole(workspace.role, access.role)) {
    return access.denied;
  }
  const queued: QueuedRevalidation[] = [];
  try {
    return await run({
      db: getDb(),
      workspace,
      user,
      revalidate: (path, type) => {
        queued.push({ path, type });
      },
    });
  } finally {
    for (const target of queued) revalidatePath(target.path, target.type);
  }
}
