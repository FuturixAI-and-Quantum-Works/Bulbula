import {
  appError,
  engineCallResponseSchema,
  err,
  ok,
  type EngineCallRequest,
  type EngineCallResponse,
  type JsonValue,
  type Result,
} from "@voxai/core";

/**
 * The worker's client for the engine's `POST /calls`.
 *
 * Separate from `packages/providers`' `providerFetch` on purpose. That helper is
 * shaped for a third-party provider — it maps a 401 to "reconnect the provider in
 * Settings", which is exactly the wrong message when the service that rejected us is
 * our own engine and the fix is an operator's, not a customer's.
 *
 * The request and response are `@voxai/core`'s `engineCallRequestSchema` and
 * `engineCallResponseSchema`, which the engine parses with too. `server-contract.test.ts`
 * in the engine sends this client's requests to the real handler.
 *
 * The one thing this client must get right is **what a failed request means for the
 * contact that triggered it**, because the answer is not the same for every failure:
 *
 * - A timeout means we do not know whether the call was placed. This is the genuinely
 *   dangerous case, handled below.
 * - A 4xx means the request was wrong and repeating it unchanged will fail identically.
 *
 * A duplicate is not a failure. The engine answers a repeated idempotency key with the
 * original call and `reused: true`.
 */

/**
 * Ceiling on a call-placement request.
 *
 * Longer than the 10s `providerFetch` allows, because the engine's own work here
 * includes reaching a carrier. Still bounded: an unbounded request would let one
 * unresponsive engine instance stall a campaign's whole concurrency budget.
 */
const PLACE_CALL_TIMEOUT_MS = 20_000;

export type EngineClientOptions = {
  readonly baseUrl: string;
  /** Shared secret for the internal API. Never logged, never in an error. */
  readonly token?: string | undefined;
  /** Injected for tests. Defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
};

/**
 * The engine's request, with the idempotency key required rather than optional.
 *
 * The core schema makes it optional because a human clicking "call now" in the
 * dashboard has nothing to deduplicate against. Every call this worker places is
 * machine-triggered and therefore replayable, so omitting the key is never correct
 * here and the type says so rather than trusting each call site to remember.
 */
export type PlaceCallInput = EngineCallRequest & { readonly idempotencyKey: string };

export type EngineClient = {
  readonly placeCall: (input: PlaceCallInput) => Promise<Result<EngineCallResponse>>;
};

export function createEngineClient(options: EngineClientOptions): EngineClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  // Trailing slashes doubled with the path produce a 404 on most routers, and the
  // env var is hand-edited.
  const base = options.baseUrl.replace(/\/+$/, "");

  return {
    async placeCall(input: PlaceCallInput): Promise<Result<EngineCallResponse>> {
      // A `Headers` instance rather than a mutable record, so the optional bearer is
      // added by assignment.
      const requestHeaders = new Headers({ "content-type": "application/json" });
      if (options.token !== undefined) {
        requestHeaders.set("authorization", `Bearer ${options.token}`);
      }

      const body = JSON.stringify(input);

      const timeout = AbortSignal.timeout(PLACE_CALL_TIMEOUT_MS);

      let response: Response;
      try {
        response = await fetchImpl(`${base}/calls`, {
          method: "POST",
          headers: requestHeaders,
          body,
          signal: timeout,
        });
      } catch (cause) {
        // The dangerous branch. A timeout leaves the outcome genuinely unknown: the
        // engine may have dialled the recipient and failed to answer us.
        //
        // Marked retryable anyway, and that is safe *only* because the retry carries
        // the same idempotency key — the engine's unique constraint on
        // (workspace_id, idempotency_key) turns the second attempt into a lookup of
        // the first. Without that constraint this branch would be a double-dial, and
        // the honest behaviour would be to give up on the contact instead.
        const timedOut = timeout.aborted;
        return err(
          appError(
            timedOut ? "provider_timeout" : "provider_error",
            timedOut
              ? `The engine did not respond within ${PLACE_CALL_TIMEOUT_MS}ms.`
              : "Could not reach the engine.",
            {
              details: { service: "engine", outcomeKnown: false },
              retryable: true,
              // Carries the URL but no header, so the bearer token does not ride
              // along into a log.
              cause,
            },
          ),
        );
      }

      const text = await response.text();

      if (!response.ok) {
        // 5xx and 429 are worth another attempt; a 4xx means our request is wrong
        // and will be wrong again. 501 excluded, matching `providerFetch`.
        const retryable =
          response.status === 429 || (response.status >= 500 && response.status !== 501);
        return err(
          appError(
            response.status === 401 || response.status === 403
              ? "forbidden"
              : response.status === 429
                ? "rate_limited"
                : "provider_error",
            `The engine returned ${response.status} placing a call.`,
            {
              // The body is not included. Unlike a third-party provider's message,
              // the engine's is not written for a customer, and it can echo the
              // request — token included.
              details: { service: "engine", status: response.status },
              retryable,
            },
          ),
        );
      }

      // Parsed rather than trusted: the engine is deployed separately and can be a
      // release ahead of or behind this worker.
      const parsed = engineCallResponseSchema.safeParse(safeJson(text));
      if (!parsed.success) {
        return err(
          appError(
            "provider_error",
            "The engine's response to placing a call did not match the expected shape.",
            { details: { service: "engine" }, retryable: false },
          ),
        );
      }

      return ok(parsed.data);
    },
  };
}

/**
 * Parses JSON into the widest well-typed shape it can have.
 *
 * `JsonValue` rather than `unknown`: JSON's grammar admits exactly this set, so it is
 * the honest type for the result and keeps the value parseable by a Zod schema without
 * a cast. Returns `null` on malformed input, which `safeParse` then rejects with a
 * proper error — a `try`/`catch` at each call site would be three copies of this.
 */
function safeJson(text: string): JsonValue {
  try {
    // SAFETY: `JSON.parse` is typed `any` by the standard library, and its output is by
    // definition a JSON value — that is the only thing the grammar can produce. The
    // schema `safeParse` immediately below is what establishes the actual shape; this
    // narrows `any` to the widest type that is still checked, rather than trusting it.
    const parsed: JsonValue = JSON.parse(text);
    return parsed;
  } catch {
    return null;
  }
}
