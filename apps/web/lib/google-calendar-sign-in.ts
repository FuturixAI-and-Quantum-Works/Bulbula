import { appError, err, ok, type Result } from "@voxai/core";
import { putCredential, recordCredentialVerification, secretsMatch } from "@voxai/db";
import {
  GOOGLE_CALENDAR_PROVIDER_ID,
  calendarFor,
  exchangeGoogleCode,
  googleAuthorizationUrl,
  oauthState,
  pkcePair,
  type GoogleClient,
} from "@voxai/providers";
import { z } from "zod";
import { serverEnv } from "./env";

/**
 * Connecting a workspace's Google Calendar by signing in with Google, from Connections.
 *
 * `/api/calendar/google/start` calls `startGoogleCalendarSignIn`, keeps the attempt in a
 * cookie and sends the person to Google. Google sends them back to
 * `/api/calendar/google/callback`, which calls `finishGoogleCalendarSignIn` to check the
 * attempt is this workspace's, swap the code for a refresh token, store it as the
 * workspace's Google Calendar credential, and read the calendar list once to prove it works.
 *
 * The attempt lives in an HTTP-only cookie rather than a table: it is one person's, in one
 * browser, for ten minutes, and the `state` it holds is what stops someone else's callback
 * link from connecting their calendar to this workspace.
 *
 * Server-only, and not a `"use server"` file, for the reason `action.ts` gives.
 */

export const GOOGLE_CALENDAR_FLOW_COOKIE = "voxai_google_calendar_flow";
export const GOOGLE_CALENDAR_OUTCOME_COOKIE = "voxai_google_calendar_outcome";

/**
 * Where the outcome cookie is sent. The callback sets it with this path and Connections
 * clears it with this path, and a delete only finds a cookie whose path matches.
 */
export const GOOGLE_CALENDAR_OUTCOME_PATH = "/connections";

/** Where the flow cookie is sent: the two routes, and nowhere else. */
export const GOOGLE_CALENDAR_ROUTE_PATH = "/api/calendar/google";

/** How long someone has to finish on Google's pages. */
export const FLOW_MAX_AGE_SECONDS = 600;

/** How long the dashboard waits on Google while someone watches the page load. */
const EXCHANGE_TIMEOUT_MS = 8_000;

/** The OAuth client, or null when the operator has not set one up. */
export function googleCalendarClient(): GoogleClient | null {
  const env = serverEnv();
  const clientId = env.GOOGLE_CALENDAR_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim() ?? "";
  return clientId === "" || clientSecret === "" ? null : { clientId, clientSecret };
}

/** Where Google sends the person back to. Registered as a redirect URI on the client. */
export function googleCalendarRedirectUri(): string {
  return new URL(`${GOOGLE_CALENDAR_ROUTE_PATH}/callback`, serverEnv().APP_URL).toString();
}

/** Why Connections cannot offer the button yet, for the operator who can fix it. */
export const GOOGLE_CALENDAR_SETUP_HINT =
  "Google Calendar needs a Google OAuth client on the server first: set GOOGLE_CALENDAR_CLIENT_ID and GOOGLE_CALENDAR_CLIENT_SECRET, then restart the dashboard.";

const flowSchema = z.object({
  state: z.string().min(1),
  verifier: z.string().min(1),
  workspaceId: z.string().min(1),
});

type Flow = z.infer<typeof flowSchema>;

/** The URL to send the person to, and the cookie value that remembers the attempt. */
export function startGoogleCalendarSignIn(params: {
  readonly workspaceId: string;
}): Result<{ readonly url: string; readonly flowCookie: string }> {
  const client = googleCalendarClient();
  if (client === null) {
    return err(appError("invalid_input", GOOGLE_CALENDAR_SETUP_HINT, { retryable: false }));
  }
  const pkce = pkcePair();
  const flow: Flow = {
    state: oauthState(),
    verifier: pkce.verifier,
    workspaceId: params.workspaceId,
  };
  return ok({
    url: googleAuthorizationUrl({
      clientId: client.clientId,
      redirectUri: googleCalendarRedirectUri(),
      state: flow.state,
      codeChallenge: pkce.challenge,
    }),
    flowCookie: JSON.stringify(flow),
  });
}

function parseFlow(value: string | undefined): Flow | null {
  if (value === undefined) return null;
  try {
    const parsed = flowSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const expired = () =>
  err(
    appError(
      "invalid_input",
      "This sign-in has expired or was started somewhere else. Connect Google Calendar again.",
      { retryable: false },
    ),
  );

/**
 * Completes a sign-in: checks the callback belongs to the attempt this browser started for
 * this workspace, stores the refresh token, and confirms it can read the calendar list.
 */
export async function finishGoogleCalendarSignIn(params: {
  readonly workspaceId: string;
  readonly flowCookie: string | undefined;
  readonly state: string;
  readonly code: string;
}): Promise<Result<{ readonly account: string | null }>> {
  const flow = parseFlow(params.flowCookie);
  if (
    flow === null ||
    flow.workspaceId !== params.workspaceId ||
    !secretsMatch(flow.state, params.state)
  ) {
    return expired();
  }
  const client = googleCalendarClient();
  if (client === null) {
    return err(appError("invalid_input", GOOGLE_CALENDAR_SETUP_HINT, { retryable: false }));
  }

  const grant = await exchangeGoogleCode({
    client,
    code: params.code,
    codeVerifier: flow.verifier,
    redirectUri: googleCalendarRedirectUri(),
    timeoutMs: EXCHANGE_TIMEOUT_MS,
  });
  if (!grant.ok) return grant;

  // The client travels with the token, so the engine can renew it without the dashboard's
  // environment, and a client rotated later leaves existing connections working.
  const credentials = {
    clientId: client.clientId,
    clientSecret: client.clientSecret,
    refreshToken: grant.value.refreshToken,
  };
  const stored = await putCredential({
    workspaceId: params.workspaceId,
    provider: GOOGLE_CALENDAR_PROVIDER_ID,
    kind: "calendar",
    fields: credentials,
    // The account, not a token's tail, is what tells a person which calendar is connected.
    displayHint: grant.value.account,
  });
  if (!stored.ok) return stored;

  // One read with the new grant, so the row says Verified, or why not, straight away.
  const listed = await calendarFor(GOOGLE_CALENDAR_PROVIDER_ID)?.listEventTypes({
    credentials,
    timeoutMs: EXCHANGE_TIMEOUT_MS,
    signal: undefined,
  });
  await recordCredentialVerification(
    listed === undefined || listed.ok
      ? { workspaceId: params.workspaceId, provider: GOOGLE_CALENDAR_PROVIDER_ID, succeeded: true }
      : {
          workspaceId: params.workspaceId,
          provider: GOOGLE_CALENDAR_PROVIDER_ID,
          succeeded: false,
          message: listed.error.message,
        },
  );
  return ok({ account: grant.value.account });
}

const outcomeSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), account: z.string().max(320).nullable() }),
  z.object({ ok: z.literal(false), message: z.string().max(600) }),
]);

/** How a sign-in ended, carried to Connections in a cookie that lives for a minute. */
export type GoogleCalendarOutcome = z.infer<typeof outcomeSchema>;

export function serializeGoogleCalendarOutcome(outcome: GoogleCalendarOutcome): string {
  return JSON.stringify(outcome);
}

/** The outcome in a cookie's value, or null when there is none or it does not parse. */
export function parseGoogleCalendarOutcome(
  value: string | undefined,
): GoogleCalendarOutcome | null {
  if (value === undefined) return null;
  try {
    const parsed = outcomeSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
