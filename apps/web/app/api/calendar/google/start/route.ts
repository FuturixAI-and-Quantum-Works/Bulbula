import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { serverEnv } from "../../../../../lib/env";
import {
  FLOW_MAX_AGE_SECONDS,
  GOOGLE_CALENDAR_FLOW_COOKIE,
  GOOGLE_CALENDAR_ROUTE_PATH,
  startGoogleCalendarSignIn,
} from "../../../../../lib/google-calendar-sign-in";
import { backToConnections } from "../outcome";
import { canAdminister, requireWorkspace } from "../../../../../lib/session";

/**
 * Where Connections' "Sign in with Google" button goes: remembers the attempt in a cookie
 * only the callback route receives, then sends the person to Google's consent screen.
 */
export async function GET(): Promise<Response> {
  const { workspace } = await requireWorkspace("/connections");
  if (!canAdminister(workspace.role)) {
    return backToConnections({
      ok: false,
      message: "Only an owner or admin can connect a calendar.",
    });
  }

  const started = startGoogleCalendarSignIn({ workspaceId: workspace.id });
  if (!started.ok) return backToConnections({ ok: false, message: started.error.message });

  (await cookies()).set(GOOGLE_CALENDAR_FLOW_COOKIE, started.value.flowCookie, {
    httpOnly: true,
    // Lax, so the cookie comes back on Google's top-level redirect to the callback.
    sameSite: "lax",
    secure: serverEnv().APP_URL.startsWith("https:"),
    path: GOOGLE_CALENDAR_ROUTE_PATH,
    maxAge: FLOW_MAX_AGE_SECONDS,
  });
  return NextResponse.redirect(started.value.url, 303);
}
