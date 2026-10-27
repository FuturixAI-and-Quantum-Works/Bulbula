import { appError, err, ok, type Result } from "@voxai/core";
import { z } from "zod";
import { providerFetchJson } from "../http";
import { schemaError } from "../sse";

/**
 * Signing a workspace in to Google, so an agent can book into its Google Calendar.
 *
 * Google's own OAuth 2.0 for web server apps, checked against
 * developers.google.com/identity/protocols/oauth2/web-server on 2026-10-27. The dashboard
 * sends the person to `googleAuthorizationUrl`, Google sends them back with a code, and
 * `exchangeGoogleCode` swaps it for a refresh token, which is what gets stored. Access
 * tokens last an hour, so the adapter mints its own from the refresh token as it needs them.
 *
 * Offline access with `prompt=consent`, so Google returns a refresh token every time, not
 * only the first time someone grants access: a reconnect that came back without one would
 * leave nothing to store.
 */

export const GOOGLE_CALENDAR_PROVIDER_ID = "google-calendar";

const AUTHORIZATION_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

/** Reading the calendar list and free times, and adding events. Nothing else in the account. */
const CALENDAR_READ_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const CALENDAR_EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";
const SCOPES = ["openid", "email", CALENDAR_READ_SCOPE, CALENDAR_EVENTS_SCOPE] as const;

/** The OAuth client Bulbula signs in as, registered in the operator's Google Cloud project. */
export type GoogleClient = { readonly clientId: string; readonly clientSecret: string };

export function googleAuthorizationUrl(params: {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly codeChallenge: string;
}): string {
  const url = new URL(AUTHORIZATION_URL);
  url.search = new URLSearchParams({
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: params.state,
    code_challenge: params.codeChallenge,
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

const codeResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().default(""),
  id_token: z.string().optional(),
});

const idTokenClaimsSchema = z.object({ email: z.string().optional() });

/** What a finished sign-in stores, and the account it signed in to. */
export type GoogleGrant = {
  readonly refreshToken: string;
  /** The Google account's address, so Connections can say which calendar is connected. */
  readonly account: string | null;
};

/**
 * The email in an ID token, read without checking its signature.
 *
 * Safe here and only here: the token came straight from Google's token endpoint over TLS,
 * in answer to a request this server made, which OpenID Connect accepts in place of a
 * signature check. It is a label for the Connections page, never used to decide access.
 */
function accountFromIdToken(idToken: string | undefined): string | null {
  const payload = idToken?.split(".")[1];
  if (payload === undefined) return null;
  try {
    const claims = idTokenClaimsSchema.safeParse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
    return claims.success ? (claims.data.email ?? null) : null;
  } catch {
    return null;
  }
}

/**
 * Swaps the code Google sent back for a refresh token.
 *
 * Refused when the person unticked the calendar permissions on Google's consent screen,
 * which Google allows: a connection that cannot read free times or add events would show
 * as connected and fail on the first call.
 */
export async function exchangeGoogleCode(params: {
  readonly client: GoogleClient;
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly timeoutMs: number;
}): Promise<Result<GoogleGrant>> {
  const response = await providerFetchJson<unknown>({
    url: GOOGLE_TOKEN_URL,
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: params.client.clientId,
      client_secret: params.client.clientSecret,
      code: params.code,
      code_verifier: params.codeVerifier,
      redirect_uri: params.redirectUri,
      grant_type: "authorization_code",
    }).toString(),
    timeoutMs: params.timeoutMs,
    providerId: GOOGLE_CALENDAR_PROVIDER_ID,
  });
  if (!response.ok) return response;
  const parsed = codeResponseSchema.safeParse(response.value);
  if (!parsed.success) {
    return err(schemaError(GOOGLE_CALENDAR_PROVIDER_ID, "token", parsed.error));
  }

  const granted = new Set(parsed.data.scope.split(" "));
  if (!granted.has(CALENDAR_READ_SCOPE) || !granted.has(CALENDAR_EVENTS_SCOPE)) {
    return err(
      appError(
        "invalid_input",
        "Google was not given access to the calendar. Connect again and leave both calendar permissions ticked.",
        { retryable: false },
      ),
    );
  }
  if (parsed.data.refresh_token === undefined) {
    return err(
      appError(
        "provider_error",
        "Google did not grant lasting access. Remove Bulbula from your Google account's third-party access, then connect again.",
        { retryable: false },
      ),
    );
  }
  return ok({
    refreshToken: parsed.data.refresh_token,
    account: accountFromIdToken(parsed.data.id_token),
  });
}
