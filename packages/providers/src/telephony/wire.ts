import { timingSafeEqual } from "node:crypto";
import { appError, err, ok, type AppError, type CallStatus, type Result } from "@voxai/core";
import { z } from "zod";
import { providerFetchJson, type ProviderRequest } from "../http";

/**
 * Wire-level helpers shared by the telephony adapters.
 *
 * These are the operations every provider needs and every provider is easy to get
 * subtly wrong: comparing a signature without leaking its bytes through timing,
 * moving audio between base64 and typed arrays without handing the engine a view
 * into a pooled buffer, and building an auth header without it ending up anywhere
 * near a log line.
 *
 * All of it is synchronous and pure, which is deliberate — the signature and frame
 * paths are the parts that most need tests, and a pure function is testable without
 * a socket or a credential.
 */

// ------------------------------------------------------------------ signatures

/**
 * Whether two signatures match, in constant time.
 *
 * A `===` on a signature returns as soon as it finds a differing byte, and that
 * timing difference is measurable across a network — enough to recover a valid
 * signature one byte at a time and then post whatever you like to an endpoint that
 * starts phone calls. Length is compared first because `timingSafeEqual` throws on
 * mismatched lengths, and the length of a signature is not itself a secret.
 *
 * Mirrors `secretsMatch` in `@voxai/db`, duplicated rather than imported because
 * this package must not depend on the database layer.
 */
export function signaturesMatch(expected: string, provided: string): boolean {
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(provided, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Whether any signature in a comma-separated header matches, in constant time.
 *
 * Plivo sends one signature per active auth token, comma-joined, so that a token
 * rotation does not break webhooks mid-flight: during the overlap both the old and the
 * new token produce a valid signature and both are sent. Checking only the first
 * rejects every webhook for whichever half of the rotation we are not holding.
 *
 * Every candidate is compared even after one matches. Returning early would make the
 * time taken reveal the matching position, and the loop is over at most a handful of
 * fixed-length strings.
 */
export function anySignatureMatches(expected: string, providedHeader: string): boolean {
  let matched = false;
  for (const candidate of providedHeader.split(",")) {
    if (signaturesMatch(expected, candidate.trim())) matched = true;
  }
  return matched;
}

/**
 * Reads a header case-insensitively.
 *
 * Node lowercases incoming header names and most frameworks follow, but not all —
 * and a signature header that is looked up as `X-Twilio-Signature` against a map
 * keyed `x-twilio-signature` reads as absent, which fails the request closed. That
 * is the safe direction, but it also means every webhook from the provider is
 * rejected, so it is worth not having to debug.
 */
export function readHeader(
  headers: Readonly<Record<string, string>>,
  name: string,
): string | undefined {
  const direct = headers[name];
  if (direct !== undefined) return direct;

  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

/**
 * A form body's parameters, grouped by key and ordered by key.
 *
 * Both Twilio and Plivo sign a string built from the request's parameters in
 * ascending key order, so the ordering belongs here. What they do with a *repeated*
 * key differs — Twilio's SDK deduplicates the values, Plivo's does not — so this
 * returns the values grouped rather than flattened, and each adapter applies its own
 * rule. Flattening here would bake one provider's behaviour into both.
 *
 * The sort is a plain codepoint comparison, not `localeCompare`: both providers
 * specify "Unix-style case-sensitive" ordering, and a locale-aware sort puts `a`
 * before `B` on some machines, which produces a signature that verifies in one region
 * and fails in another.
 *
 * `URLSearchParams` rather than a hand-rolled split so `+` decodes to a space and
 * percent-escapes decode exactly once. Decoding twice, or not at all, changes the
 * bytes being hashed and breaks the signature on precisely the payloads that carry a
 * caller's name with a space in it.
 */
export function groupedFormParams(
  rawBody: string,
): readonly (readonly [string, readonly string[]])[] {
  const grouped = new Map<string, string[]>();
  for (const [key, value] of new URLSearchParams(rawBody)) {
    const existing = grouped.get(key);
    if (existing === undefined) grouped.set(key, [value]);
    else existing.push(value);
  }
  return [...grouped].toSorted(([left], [right]) => compareCodepoints(left, right));
}

/** Codepoint ordering, matching the `sorted()` both providers' SDKs use. */
export function compareCodepoints(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * A form body as a plain record, taking the first value of any repeated key.
 *
 * For reading a webhook's fields after its signature has been verified. Repeated keys
 * do not occur in the payloads we read, and taking the first is what every provider
 * SDK does.
 */
export function formParamsRecord(rawBody: string) {
  const record: Record<string, string> = {};
  for (const [key, values] of groupedFormParams(rawBody)) {
    const first = values[0];
    if (first !== undefined) record[key] = first;
  }
  return record;
}

// ------------------------------------------------------------ routing and status

const nonEmptyTextSchema = z.string().min(1);

/**
 * An unverified body's non-empty text fields, from a parsed JSON object or a form record.
 *
 * Only for routing, before the signature is checked: values that are not text (a number, a
 * nested object) and empty strings are dropped, so a blank field is never taken for an
 * identifier. Fails on anything that is not an object, such as text that was not JSON.
 */
export const unverifiedFieldsSchema = z
  .record(z.string(), z.unknown())
  .transform((record): ReadonlyMap<string, string> => {
    const fields = new Map<string, string>();
    for (const [name, value] of Object.entries(record)) {
      const text = nonEmptyTextSchema.safeParse(value);
      if (text.success) fields.set(name, text.data);
    }
    return fields;
  });

/** The first of `names` present in an unverified body's fields (see `unverifiedFieldsSchema`). */
export function firstPresentField(
  fields: ReadonlyMap<string, string>,
  names: readonly string[],
): string | undefined {
  for (const name of names) {
    const value = fields.get(name);
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
}

/** Looks a carrier status up in the carrier's own table, ignoring case and `-`/space. */
export function callStatusFrom(
  table: ReadonlyMap<string, CallStatus>,
  providerStatus: string,
): CallStatus | null {
  return table.get(providerStatus.toLowerCase().replace(/[\s-]+/g, "_")) ?? null;
}

/** An HTTP basic auth header value. Never logged, never put in an error's `details`. */
export function basicAuthHeader(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

/**
 * Whether a recording URL is on the carrier's own host, where the account's credentials
 * belong. Anywhere else (a pre-signed object-store URL, say) gets no credentials, so a
 * carrier's key never travels to a host the carrier does not run.
 *
 * Refuses a carrier host over plain HTTP rather than sending credentials in the clear.
 */
export function isCredentialedRecordingHost(
  recordingUrl: string,
  providerId: string,
  isCarrierHost: (hostname: string) => boolean,
): Result<boolean> {
  let url: URL;
  try {
    url = new URL(recordingUrl);
  } catch {
    return err(
      appError("invalid_input", "The recording URL the carrier reported is not a valid URL.", {
        details: { provider: providerId },
        retryable: false,
      }),
    );
  }
  if (!isCarrierHost(url.hostname.toLowerCase())) return ok(false);
  if (url.protocol !== "https:") {
    return err(
      appError(
        "invalid_input",
        "The carrier's recording URL is not HTTPS, so VoxAI will not send the account's credentials to it.",
        { details: { provider: providerId }, retryable: false },
      ),
    );
  }
  return ok(true);
}

// -------------------------------------------------------------------- drafts

/**
 * A mutable version of a readonly contract, for building one property at a time.
 *
 * Needed throughout these adapters because `exactOptionalPropertyTypes` makes an
 * explicit `undefined` a different type from an absent key: an optional field a provider
 * did not send has to be *not assigned* rather than assigned `undefined`. Building
 * through a draft and assigning under an `if` is the only way to express that, and it
 * keeps the field list derived from the contract rather than restated beside it.
 *
 * Generalises the same trick `appError` uses in `@voxai/core`.
 */
export type Draft<Contract> = {
  -readonly [Key in keyof Contract]: Contract[Key];
};

// -------------------------------------------------------------------- requests

/**
 * A `ProviderRequest` under construction.
 *
 * Needed because `signal` is optional on `ProviderRequest` and
 * `exactOptionalPropertyTypes` makes an explicit `undefined` a different type from an
 * absent key — so an optional signal has to be assigned conditionally rather than
 * spread in. Every adapter here builds requests the same way, so the mutable shape is
 * declared once.
 */
/**
 * Builds a request, attaching the caller's abort signal only when there is one.
 *
 * The signal is what stops an ended call from continuing to bill a provider, so it is
 * threaded through every request rather than left to each call site to remember.
 */
export function providerRequest(
  fields: Omit<ProviderRequest, "signal">,
  signal?: AbortSignal,
): ProviderRequest {
  // Two returns rather than one conditional spread, so the absent case genuinely omits
  // the key: under `exactOptionalPropertyTypes`, `signal: undefined` is a different type
  // from no `signal` at all.
  if (signal === undefined) return fields;
  return { ...fields, signal };
}

// ---------------------------------------------------------------------- json

/**
 * Parses text as JSON, returning `null` rather than throwing.
 *
 * The return is deliberately `unknown`-free at the call site: every caller feeds the
 * result straight into a Zod schema, which rejects `null` along with everything else
 * malformed. That keeps "not JSON" and "not the shape we expected" on one path.
 */
export function safeJsonParse(text: string): ReturnType<typeof JSON.parse> | null {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Performs a request and validates the response against a schema.
 *
 * Wraps `providerFetchJson`, which hands back an unchecked value by design, so that no
 * unparsed payload is ever visible to an adapter: the request goes in, a typed value
 * or an `AppError` comes out. `what` names the thing being fetched ("the call",
 * "the number search") and appears in the error a user reads.
 *
 * The offending payload is deliberately not attached to `details`. A provider's error
 * body routinely echoes the request back, and the request carried an auth header.
 */
export async function fetchParsed<Schema extends z.ZodType>(
  schema: Schema,
  request: ProviderRequest,
  what: string,
): Promise<Result<z.output<Schema>>> {
  const response = await providerFetchJson<unknown>(request);
  if (!response.ok) return response;

  const parsed = schema.safeParse(response.value);
  if (parsed.success) return ok(parsed.data);

  return err(
    appError(
      "provider_error",
      `${request.providerId} returned ${what} in a shape we do not recognise.`,
      { details: { provider: request.providerId }, retryable: false, cause: parsed.error },
    ),
  );
}

// -------------------------------------------------------------------- numbers

/**
 * The most numbers `listNumbers` returns. Pagination stops here, so an account with tens of
 * thousands of numbers cannot hold a dashboard request open for minutes; an install that
 * routes more than this through one account is not one the import dialog is built for.
 */
export const maxListedNumbers = 1000;

/** The error for an operation the carrier's API does not offer. */
export function unsupportedOperation(providerId: string, message: string): AppError {
  return appError("unsupported", message, { details: { provider: providerId } });
}

// ---------------------------------------------------------------------- audio

/**
 * Base64 audio conversion, re-exported under the names the telephony adapters use.
 *
 * The implementations live in `../audio` and are deliberately not duplicated here: a
 * second copy is a second place for the encoding to go silently wrong, and this is the
 * one kind of bug that raises no error — audio that flows perfectly and is noise.
 *
 * Two properties of those helpers are what the media path depends on, and both are
 * covered by tests in this directory:
 *
 * - Decoding allocates a fresh, exactly-sized array. `Buffer.from(text, "base64")`
 *   can return a view into Node's shared pool at a non-zero `byteOffset`, and the
 *   transcode path reads linear16 as `new Int16Array(bytes.buffer)`, which ignores the
 *   offset and would read unrelated bytes as audio.
 * - Encoding a `subarray` sends only that window's bytes, not the whole backing store.
 */
export { base64ToBytes as decodeBase64Audio, bytesToBase64 as encodeBase64Audio } from "../audio";
