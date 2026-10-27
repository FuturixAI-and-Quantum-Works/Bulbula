import { cookies } from "next/headers";
import {
  GOOGLE_CALENDAR_FLOW_COOKIE,
  GOOGLE_CALENDAR_ROUTE_PATH,
  finishGoogleCalendarSignIn,
} from "../../../../../lib/google-calendar-sign-in";
import { canAdminister, requireWorkspace } from "../../../../../lib/session";
import { backToConnections } from "../outcome";

/**
 * Where Google's consent screen sends the person back to.
 *
 * The attempt's cookie is read and deleted first, whatever happens next, so a code is
 * exchanged at most once, and a callback that names another browser's or another
 * workspace's attempt finds nothing to finish.
 */
export async function GET(request: Request): Promise<Response> {
  const { workspace } = await requireWorkspace("/connections");
  const jar = await cookies();
  const flowCookie = jar.get(GOOGLE_CALENDAR_FLOW_COOKIE)?.value;
  jar.delete({ name: GOOGLE_CALENDAR_FLOW_COOKIE, path: GOOGLE_CALENDAR_ROUTE_PATH });

  if (!canAdminister(workspace.role)) {
    return backToConnections({
      ok: false,
      message: "Only an owner or admin can connect a calendar.",
    });
  }

  const params = new URL(request.url).searchParams;
  const code = params.get("code");
  if (code === null) {
    // The person cancelled on Google's screen, or Google refused.
    const reason = params.get("error");
    return backToConnections({
      ok: false,
      message:
        reason === null || reason === "access_denied"
          ? "Google Calendar was not connected: the sign-in was cancelled."
          : `Google did not connect the calendar: ${reason.slice(0, 200)}`,
    });
  }

  const finished = await finishGoogleCalendarSignIn({
    workspaceId: workspace.id,
    flowCookie,
    state: params.get("state") ?? "",
    code,
  });
  if (!finished.ok) return backToConnections({ ok: false, message: finished.error.message });
  return backToConnections({ ok: true, account: finished.value.account });
}
