import { ok, type Result } from "@voxai/core";
import { providerFetch, type ProviderRequest } from "./http";
import type { Credentials } from "./types";

/**
 * The policy every credential probe obeys, shared by the probes that live beside their
 * adapters.
 *
 * Each provider module owns one implementation of the seam that turns stored
 * credentials into an authenticated request, and builds its probe from that same
 * implementation, so a probe cannot test a different host or header from the one a call
 * sends. This module holds only what every probe shares; it imports no adapter, so the
 * dependency runs one way: adapters import this module, `verify.ts` imports adapters.
 *
 * ## Why this is not `listVoices` or a one-token completion
 *
 * The settings page needs to answer one question — "will this key work on a real
 * call?" — and the honest way to answer it is to make the provider authenticate us.
 * Three constraints shape every probe:
 *
 * 1. **Read-only, and free.** A probe that generates a token or synthesises a
 *    syllable bills the customer for pressing a button labelled "Test". Every probe
 *    is a `GET` against an account or catalogue endpoint, which providers do not
 *    charge for. (Sarvam is the stated exception; see its probe.)
 * 2. **Authentication is the whole signal.** We are not validating a model name or a
 *    voice id; those fail loudly on first use with a message the user can act on. A
 *    401 or 403 is the failure worth catching here, because it is the one that
 *    otherwise surfaces as a call that drops the moment it connects.
 * 3. **Never in the URL.** Several providers accept their key as a query parameter,
 *    and Gemini's own documentation leads with that form. Every probe puts the
 *    credential in a header instead. `providerFetch` attaches the request URL to an
 *    error's `cause` for diagnosis and deliberately never attaches headers, so a key
 *    in the query string would be copied into any log that records a failed probe —
 *    turning a debugging aid into a credential leak.
 */

/**
 * A probe: given credentials, make the provider authenticate us.
 *
 * `signal` is a required key holding `AbortSignal | undefined` rather than an
 * optional property. Under `exactOptionalPropertyTypes` an optional key cannot be
 * assigned `undefined`, which is what pushes callers toward a conditional spread to
 * omit it — the pattern `anti-slop/no-conditional-empty-object-spread` bans, and
 * rightly, since it hides omission behind an empty object. Making the key required
 * and its value nullable means every probe passes the signal straight through, and
 * the single place that needs a genuinely absent property handles it with an
 * assignment.
 */
export type CredentialProbe = (params: {
  readonly credentials: Credentials;
  readonly signal: AbortSignal | undefined;
}) => Promise<Result<void>>;

/**
 * A probe's timeout.
 *
 * Shorter than the ten seconds `http.ts` allows a call-path request. Someone is
 * watching a spinner they pressed themselves, and a provider that has not answered
 * an account lookup in six seconds will not answer a call setup either.
 */
export const PROBE_TIMEOUT_MS = 6_000;

/**
 * A REST base URL and the headers that authenticate against it.
 *
 * Structurally the same as `ChatCompletionsEndpoint`, so the Chat Completions specs'
 * `endpoint` functions satisfy it unchanged.
 */
export type RestEndpoint = {
  readonly baseUrl: string;
  readonly headers: Readonly<Record<string, string>>;
};

/**
 * A `ProviderRequest` under construction, matching the adapters' own pattern.
 *
 * Mutable so an optional property can be left genuinely absent rather than assigned
 * `undefined`, which `exactOptionalPropertyTypes` treats as a different type.
 */
type ProviderRequestDraft = { -readonly [Key in keyof ProviderRequest]: ProviderRequest[Key] };

/**
 * Runs one authenticated request and discards the body.
 *
 * Every probe has the same shape; only the URL and the way the provider wants its
 * key presented differ. Sharing this means no probe can forget the timeout or
 * accidentally return the response — several of these endpoints reply with the
 * account's own details, which is not something to hand back to a caller that only
 * asked whether the key works.
 */
export async function probeRequest(params: {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly providerId: string;
  readonly signal: AbortSignal | undefined;
  readonly method?: "GET" | "POST";
  readonly body?: string;
}): Promise<Result<void>> {
  // A draft, so `signal` and `body` can be left genuinely absent rather than set to
  // `undefined`.
  const request: ProviderRequestDraft = {
    url: params.url,
    method: params.method ?? "GET",
    headers: params.headers,
    providerId: params.providerId,
    timeoutMs: PROBE_TIMEOUT_MS,
  };

  if (params.signal !== undefined) {
    request.signal = params.signal;
  }
  if (params.body !== undefined) {
    request.body = params.body;
  }

  const response = await providerFetch(request);
  if (!response.ok) return response;
  // The body is dropped deliberately: it carries account details on most of these
  // endpoints, and the question was whether the key works, not who owns it.
  return ok(undefined);
}

/**
 * A probe built from the same endpoint function the adapter uses, so the probe cannot
 * test a different host or header from the one a call sends.
 */
export function endpointProbe(params: {
  readonly providerId: string;
  readonly endpoint: (credentials: Credentials) => Result<RestEndpoint>;
  readonly path: string;
  readonly method?: "GET" | "POST";
}): CredentialProbe {
  return async ({ credentials, signal }) => {
    const endpoint = params.endpoint(credentials);
    if (!endpoint.ok) return endpoint;

    return probeRequest({
      url: `${endpoint.value.baseUrl}${params.path}`,
      headers: endpoint.value.headers,
      providerId: params.providerId,
      signal,
      method: params.method ?? "GET",
    });
  };
}
