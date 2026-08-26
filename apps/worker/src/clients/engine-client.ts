import { appError, err, ok, type JsonValue, type Result } from "@voxai/core";
import { z } from "zod";

/**
 * The worker's client for the engine's `POST /calls`.
 *
 * Separate from `packages/providers`' `providerFetch` on purpose. That helper is
 * shaped for a third-party provider — it maps a 401 to "reconnect the provider in
 * Settings", which is exactly the wrong message when the service that rejected us is
 * our own engine and the fix is an operator's, not a customer's.
 *
 * The one thing this client must get right is **what a failed request means for the
 * contact that triggered it**, because the answer is not the same for every failure:
 *
 * - A 409 means the engine already has a call with our idempotency key. That is a
 *   success, not an error: it is the duplicate-suppression working, and the contact
 *   has been dialled. Treating it as a failure would retry it forever.
 * - A timeout means we do not know whether the call was placed. This is the genuinely
 *   dangerous case, handled below.
 * - A 4xx other than 409 means the request was wrong and repeating it unchanged will
 *   fail identically.
 */

/**
 * Ceiling on a call-placement request.
 *
 * Longer than the 10s `providerFetch` allows, because the engine's own work here
 * includes reaching a carrier. Still bounded: an unbounded request would let one
 * unresponsive engine instance stall a campaign's whole concurrency budget.
 */
const PLACE_CALL_TIMEOUT_MS = 20_000;

/**
 * What the engine returns from `POST /calls`.
 *
 * Parsed rather than trusted. The engine is our own service, but it is a separately
 * deployed one that can be a release ahead or behind this worker, which makes its
 * response an external payload by `AGENTS.md` §4's definition.
 */
const placeCallResponseSchema = z.object({
  callId: z.string().uuid(),
  /**
   * Whether the engine matched our idempotency key to an existing call instead of
   * placing a new one. Reported so the campaign runner can log a duplicate as the
   * non-event it is.
   */
  deduplicated: z.boolean().default(false),
});

export type PlacedCallResult = z.infer<typeof placeCallResponseSchema>;

export type EngineClientOptions = {
  readonly baseUrl: string;
  /** Shared secret for the internal API. Never logged, never in an error. */
  readonly token?: string | undefined;
  /** Injected for tests. Defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
};

export type PlaceCallInput = {
  readonly workspaceId: string;
  readonly agentId: string;
  readonly toNumber: string;
  readonly fromNumber?: string | undefined;
  readonly variables: Readonly<Record<string, string>>;
  readonly batchId?: string | undefined;
  /**
   * Required, not optional, unlike `placeCallRequestSchema`'s version of this field.
   *
   * The core schema makes it optional because a human clicking "call now" in the
   * dashboard has nothing to deduplicate against. Every call this worker places is
   * machine-triggered and therefore replayable, so omitting the key is never correct
   * here and the type says so rather than trusting each call site to remember.
   */
  readonly idempotencyKey: string;
  /**
   * Skip the engine's own calling-hours check.
   *
   * The worker has already applied the window against the *recipient's* zone, which
   * is stricter than what the engine can do without the contact's timezone. Passed
   * through rather than defaulted true: a bug that set this unconditionally would
   * disable the legal guardrail everywhere.
   */
  readonly bypassGuardrails: boolean;
};

export type EngineClient = {
  readonly placeCall: (input: PlaceCallInput) => Promise<Result<PlacedCallResult>>;
};

/**
 * The request body, as the engine's `placeCallRequestSchema` expects it.
 *
 * A named contract rather than an inline dictionary so the optional fields can be
 * assigned one at a time. Under `exactOptionalPropertyTypes` an explicit `undefined` is
 * a different type from a missing key, and the engine parses this with Zod — so a
 * spread that wrote `fromNumber: undefined` would be rejected rather than ignored.
 * `@voxai/core`'s `appError` uses the same pattern for the same reason.
 */
type PlaceCallBody = {
  agentId: string;
  toNumber: string;
  variables: Readonly<Record<string, string>>;
  idempotencyKey: string;
  bypassGuardrails: boolean;
  fromNumber?: string;
  batchId?: string;
};

export function createEngineClient(options: EngineClientOptions): EngineClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  // Trailing slashes doubled with the path produce a 404 on most routers, and the
  // env var is hand-edited.
  const base = options.baseUrl.replace(/\/+$/, "");

  return {
    async placeCall(input: PlaceCallInput): Promise<Result<PlacedCallResult>> {
      const headers = {
        "content-type": "application/json",
        // The engine reads this to scope the call. Sent as a header rather than in
        // the body so it is present even on a request whose body failed to build.
        "x-voxai-workspace": input.workspaceId,
        // Belt and braces: the engine also reads the key from the body. A proxy that
        // strips unknown headers must not silently disable deduplication.
        "idempotency-key": input.idempotencyKey,
      } satisfies Record<string, string>;

      // A `Headers` instance rather than a mutable record, so the optional bearer is
      // added by assignment. A conditional spread would hide the omission, and a
      // dictionary-annotated object would discard the known key set.
      const requestHeaders = new Headers(headers);
      if (options.token !== undefined) {
        requestHeaders.set("authorization", `Bearer ${options.token}`);
      }

      // Built by assignment against a named contract, so an absent `fromNumber` is a
      // missing key rather than an explicit `undefined` — which
      // `exactOptionalPropertyTypes` treats as a different type, and which the engine's
      // Zod schema would reject outright.
      const payload: PlaceCallBody = {
        agentId: input.agentId,
        toNumber: input.toNumber,
        variables: input.variables,
        idempotencyKey: input.idempotencyKey,
        bypassGuardrails: input.bypassGuardrails,
      };
      if (input.fromNumber !== undefined) {
        payload.fromNumber = input.fromNumber;
      }
      if (input.batchId !== undefined) {
        payload.batchId = input.batchId;
      }

      const body = JSON.stringify(payload);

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

      // 409 is success. The engine is telling us this exact key already produced a
      // call, which is precisely what we asked it to do.
      if (response.status === 409) {
        const parsed = placeCallResponseSchema.safeParse(safeJson(text));
        if (parsed.success) {
          return ok({ callId: parsed.data.callId, deduplicated: true });
        }
        // A 409 whose body we cannot read still means "already exists", so retrying
        // would loop. Reported as non-retryable rather than guessing a call id.
        return err(
          appError(
            "conflict",
            "The engine reported this call already exists but returned an unreadable body.",
            { details: { service: "engine", status: 409 }, retryable: false },
          ),
        );
      }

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

      const parsed = placeCallResponseSchema.safeParse(safeJson(text));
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
