import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signing an outbound webhook so the customer can prove it came from us.
 *
 * A customer's webhook endpoint is a public URL. Without a signature, anyone who
 * learns it can POST a fabricated "call completed, extracted data says the caller
 * agreed" — so the signature is not a nicety, it is the only thing separating our
 * delivery from an attacker's.
 *
 * ## The scheme, and why each part is in it
 *
 * `v1=<hex hmac-sha256(secret, "<timestamp>.<body>")>`, sent alongside the timestamp.
 * Deliberately the Stripe/Svix shape rather than something bespoke, because customers
 * already have verification code for it and a scheme they have to hand-roll is a
 * scheme they will get wrong.
 *
 * - **The timestamp is inside the signed string, not just beside it.** If it were
 *   only a separate header, an attacker could replay a captured body with a fresh
 *   timestamp forever. Binding it in means the timestamp cannot be changed without
 *   invalidating the signature, which is what lets the customer reject anything
 *   older than their tolerance.
 * - **The exact body bytes are signed, not a parsed object.** JSON round-tripping
 *   reorders keys and changes whitespace, so a receiver that re-serialises before
 *   verifying computes a different digest. This is the same reasoning
 *   `TelephonyAdapter.parseWebhook` gives for taking raw text — the mistake is
 *   common enough to be worth stating in both directions.
 * - **The version prefix exists so the scheme can change.** Rotating from sha256
 *   without a prefix means every customer's verifier breaks on the same deploy.
 *
 * ## What is never logged
 *
 * The secret, and the signature. The secret for obvious reasons; the signature
 * because it is a valid authentication token for that exact body — an attacker with
 * a log line containing one can replay that delivery. `AGENTS.md` §5 says log the
 * field's name, never its value, and a signature is a value.
 */

/** The scheme version, sent as the signature's prefix. */
const SIGNATURE_VERSION = "v1";

export const signatureHeader = "x-voxai-signature";
export const timestampHeader = "x-voxai-timestamp";
export const deliveryIdHeader = "x-voxai-delivery-id";
export const eventHeader = "x-voxai-event";

/**
 * Signs a body.
 *
 * `timestampSeconds` is passed in rather than read from the clock so a delivery
 * retry can be signed with a fresh timestamp deliberately, and so this is testable
 * against a fixed vector.
 */
export function signWebhookBody(params: {
  readonly secret: string;
  readonly body: string;
  readonly timestampSeconds: number;
}): string {
  const signed = `${params.timestampSeconds}.${params.body}`;
  const digest = createHmac("sha256", params.secret).update(signed, "utf8").digest("hex");
  return `${SIGNATURE_VERSION}=${digest}`;
}

/**
 * Verifies a signature, in constant time.
 *
 * Ours to use in tests and for an inbound round-trip, but written as the reference a
 * customer's implementation should match.
 *
 * `timingSafeEqual` rather than `===`, and the difference is not theoretical: string
 * comparison exits at the first differing byte, so the time it takes reveals how many
 * leading bytes were right. An attacker who can measure that recovers a valid
 * signature one byte at a time, which is a few hundred requests rather than a
 * brute-force search.
 */
export function verifyWebhookSignature(params: {
  readonly secret: string;
  readonly body: string;
  readonly timestampSeconds: number;
  readonly signature: string;
}): boolean {
  const expected = signWebhookBody({
    secret: params.secret,
    body: params.body,
    timestampSeconds: params.timestampSeconds,
  });

  const expectedBytes = Buffer.from(expected, "utf8");
  const providedBytes = Buffer.from(params.signature, "utf8");

  // `timingSafeEqual` throws on a length mismatch rather than returning false, and
  // the length of a hex digest is not secret, so comparing it first is safe.
  if (expectedBytes.length !== providedBytes.length) return false;
  return timingSafeEqual(expectedBytes, providedBytes);
}

/**
 * Whether a timestamp is inside the replay tolerance.
 *
 * Five minutes, matching the convention every provider using this scheme has
 * settled on. Wide enough to survive clock skew between our host and the customer's,
 * narrow enough that a captured delivery is not replayable an hour later.
 *
 * Absolute difference rather than `now - timestamp`, so a customer whose clock is
 * ahead of ours does not reject every delivery we send.
 */
export function isTimestampFresh(params: {
  readonly timestampSeconds: number;
  readonly nowSeconds: number;
  readonly toleranceSeconds?: number;
}): boolean {
  const tolerance = params.toleranceSeconds ?? 300;
  return Math.abs(params.nowSeconds - params.timestampSeconds) <= tolerance;
}

/**
 * The headers for one delivery.
 *
 * `deliveryId` is the idempotency key from `idempotency.ts`, sent so the customer can
 * recognise a retry of a delivery they already processed. That is the half of
 * at-least-once delivery we cannot solve on our side: we guarantee we will keep
 * trying, and this header is what lets them guarantee they act once.
 */
export function deliveryHeaders(params: {
  readonly secret: string;
  readonly body: string;
  readonly timestampSeconds: number;
  readonly deliveryId: string;
  readonly event: string;
}) {
  // Inferred and checked with `satisfies`, so the header names stay known to the caller
  // instead of collapsing into a broad dictionary.
  return {
    "content-type": "application/json",
    [signatureHeader]: signWebhookBody({
      secret: params.secret,
      body: params.body,
      timestampSeconds: params.timestampSeconds,
    }),
    [timestampHeader]: String(params.timestampSeconds),
    [deliveryIdHeader]: params.deliveryId,
    [eventHeader]: params.event,
  } satisfies Readonly<Record<string, string>>;
}
