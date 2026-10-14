/**
 * The role a dashboard action requires.
 *
 * `member` is any signed-in member of the workspace, `admin` is an owner or an admin, and
 * `owner` is the owner alone, for the actions that destroy the workspace.
 */
export type ActionRole = "member" | "admin" | "owner";

/** Whether a workspace role satisfies what an action requires. */
export function hasRole(role: string, required: ActionRole): boolean {
  if (required === "member") return true;
  if (required === "owner") return role === "owner";
  return role === "owner" || role === "admin";
}
