import {
  engineErrorBodySchema,
  engineWebCallResponseSchema,
  type EngineWebCallRequest,
} from "@voxai/core";
import type { StartFailure } from "./failure";

/**
 * The dashboard server's half of starting a browser test call: one authenticated request
 * to the engine's internal API, with every failure turned into a value the panel can draw.
 *
 * Kept apart from the server action so it can be tested against a stand-in `fetch`. The
 * engine's `http/web-call.test.ts` also sends this function's request to the real
 * `POST /calls/web` handler.
 */

export type EngineWebCallOptions = {
  readonly baseUrl: string;
  /** Absent only in local development, where the engine accepts unauthenticated callers. */
  readonly token: string | undefined;
  readonly request: EngineWebCallRequest;
  readonly fetchImpl?: typeof fetch;
};

export type EngineWebCallResult =
  | { readonly ok: true; readonly callId: string; readonly mediaUrl: string }
  | { readonly ok: false; readonly failure: StartFailure };

const REQUEST_TIMEOUT_MS = 5000;

const UNEXPECTED_RESPONSE: StartFailure = {
  kind: "engine_error",
  message: "The engine sent a reply this page could not read.",
};

export async function createEngineWebCall(
  options: EngineWebCallOptions,
): Promise<EngineWebCallResult> {
  const { baseUrl, token, request, fetchImpl = fetch } = options;

  const headers = new Headers({ "content-type": "application/json" });
  if (token !== undefined) {
    headers.set("authorization", `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/calls/web`, {
      method: "POST",
      headers,
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    // A refused connection, a DNS failure and the timeout all mean the same thing to the
    // user, and the error object can carry the request URL, so none of it is kept.
    return { ok: false, failure: { kind: "engine_unreachable" } };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, failure: UNEXPECTED_RESPONSE };
  }

  if (response.ok) {
    const parsed = engineWebCallResponseSchema.safeParse(body);
    if (!parsed.success) {
      return { ok: false, failure: UNEXPECTED_RESPONSE };
    }
    return { ok: true, callId: parsed.data.callId, mediaUrl: parsed.data.mediaUrl };
  }

  const error = engineErrorBodySchema.safeParse(body);
  if (!error.success) {
    return { ok: false, failure: UNEXPECTED_RESPONSE };
  }
  const { code, message } = error.data.error;
  switch (code) {
    case "credential_missing":
      return { ok: false, failure: { kind: "provider_not_connected", message } };
    case "rate_limited":
      return { ok: false, failure: { kind: "busy", message } };
    default:
      return { ok: false, failure: { kind: "engine_error", message } };
  }
}
