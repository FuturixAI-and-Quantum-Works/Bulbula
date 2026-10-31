import { headers } from "next/headers";
import { getAuth } from "../../lib/auth";
import { countLiveCallsNow } from "../../lib/queries/overview";
import { canAdminister, requireWorkspace } from "../../lib/session";
import { PATHNAME_HEADER } from "../../lib/request-headers";
import { DashboardShell } from "../../components/DashboardShell";
import type { WorkspaceOption } from "../../components/WorkspaceSwitcher";

/**
 * The authenticated area.
 *
 * A route group — the `(dashboard)` folder adds nothing to any URL — so
 * `/overview` and `/agents` sit at the root of the site while sharing this one
 * layout. That is what keeps `/sign-in` and `/onboarding` outside the shell
 * without a second copy of the app's chrome: they are simply not in the group.
 *
 * The gate lives here rather than in each page. `requireWorkspace()` runs once per
 * navigation into the group and redirects to sign-in or to onboarding as needed, so
 * no page can be reached without a session and an active workspace, and no page has
 * to remember to check. Pages still call it themselves for the workspace *data* —
 * a layout cannot pass props to a page in the App Router — but by then the redirect
 * has already happened.
 *
 * Note what this is not: an authorization boundary for data. A layout does not
 * re-run on every request in a client-side navigation, so a query that needs to
 * know which workspace it is scoped to must still say so itself: every query scopes by
 * the workspace in its own `where`.
 */

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  /*
    The requested path, so an unauthenticated user is sent to
    `/sign-in?next=<path>` and lands back where they were going.

    It arrives in a header set by `middleware.ts`, because a server layout has no way
    to read the current pathname: there is no API for it, and this layout runs before
    the page that knows its own path. Without it every dashboard route redirected to a
    bare `/sign-in` and the destination was silently lost — verified with curl.

    Falling back to `undefined` rather than to a guessed path: `requireWorkspace` then
    omits the parameter entirely, which lands the user on the default. A wrong `next`
    would be worse than none.
  */
  const requestHeaders = await headers();
  const requestedPath = requestHeaders.get(PATHNAME_HEADER) ?? undefined;

  const { user, workspace } = await requireWorkspace(requestedPath);

  /**
   * Every workspace this user belongs to, for the switcher.
   *
   * Read from Better Auth rather than from our `workspace` table, because
   * membership lives in the organization plugin's tables and querying ours would
   * list workspaces the user cannot actually open.
   */
  const auth = getAuth();
  const [organizations, liveCalls] = await Promise.all([
    auth.api.listOrganizations({ headers: await headers() }),
    // The first value of the count beside Calls in the sidebar. The shell polls from
    // here on, because this layout does not render again on a client navigation.
    countLiveCallsNow(workspace.id),
  ]);

  /**
   * The organizations, mapped onto what the switcher shows.
   *
   * The active workspace is put in explicitly rather than only being found in this
   * list. It is the one entry that is definitely real — `requireWorkspace` just
   * resolved it against our own table — and a switcher whose trigger shows a name
   * absent from its own menu looks broken. This also covers the ordinary case of a
   * user with exactly one workspace whose `listOrganizations` call has not yet been
   * populated.
   */
  const workspaces: readonly WorkspaceOption[] = organizations.map((organization) =>
    organization.id === workspace.organizationId
      ? // Our row is the better source for the active one: the name shown in the
        // trigger and the name shown in the menu then come from the same place and
        // cannot disagree.
        {
          organizationId: workspace.organizationId,
          name: workspace.name,
          slug: workspace.slug,
        }
      : {
          organizationId: organization.id,
          name: organization.name,
          slug: organization.slug,
        },
  );

  return (
    <DashboardShell
      user={{ name: user.name, email: user.email }}
      workspace={{
        organizationId: workspace.organizationId,
        name: workspace.name,
        slug: workspace.slug,
      }}
      workspaces={workspaces}
      canAdminister={canAdminister(workspace.role)}
      liveCalls={liveCalls}
    >
      {children}
    </DashboardShell>
  );
}
