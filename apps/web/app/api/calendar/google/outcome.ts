import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { serverEnv } from "../../../../lib/env";
import {
  GOOGLE_CALENDAR_OUTCOME_COOKIE,
  GOOGLE_CALENDAR_OUTCOME_PATH,
  serializeGoogleCalendarOutcome,
  type GoogleCalendarOutcome,
} from "../../../../lib/google-calendar-sign-in";

/**
 * Back to Connections with how the sign-in went.
 *
 * The outcome travels in a cookie that lives for a minute rather than in the query string,
 * so a crafted link cannot make Connections show a message of its author's choosing.
 */
export async function backToConnections(outcome: GoogleCalendarOutcome): Promise<Response> {
  (await cookies()).set(GOOGLE_CALENDAR_OUTCOME_COOKIE, serializeGoogleCalendarOutcome(outcome), {
    httpOnly: true,
    sameSite: "lax",
    secure: serverEnv().APP_URL.startsWith("https:"),
    path: GOOGLE_CALENDAR_OUTCOME_PATH,
    maxAge: 60,
  });
  return NextResponse.redirect(new URL("/connections", serverEnv().APP_URL), 303);
}
