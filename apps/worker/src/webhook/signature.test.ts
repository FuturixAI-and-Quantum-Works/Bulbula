import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  deliveryHeaders,
  isTimestampFresh,
  signWebhookBody,
  signatureHeader,
  timestampHeader,
  verifyWebhookSignature,
} from "./signature";

/**
 * Tests for webhook signing.
 *
 * The signature is the only thing separating our delivery from an attacker's POST to a
 * customer's public endpoint, so what these assert is narrow and specific: that the
 * signature covers both the body *and* the timestamp, that changing either invalidates
 * it, and that the same input always produces the same output — the last being what makes
 * a customer's verification implementation possible at all.
 */

const secret = "a".repeat(48);
const body = JSON.stringify({ event: "call.completed", call: { id: "abc" } });
const timestampSeconds = 1_800_000_000;

describe("signWebhookBody", () => {
  it("is deterministic for the same body, secret, and timestamp", () => {
    // A customer recomputes this to verify. If it were not deterministic, no verification
    // could ever succeed.
    const first = signWebhookBody({ secret, body, timestampSeconds });
    const second = signWebhookBody({ secret, body, timestampSeconds });
    assert.equal(first, second);
  });

  it("carries a version prefix", () => {
    // So the scheme can change without breaking every customer's verifier on the same
    // deploy.
    assert.match(signWebhookBody({ secret, body, timestampSeconds }), /^v1=[0-9a-f]{64}$/);
  });

  it("changes when the body changes", () => {
    assert.notEqual(
      signWebhookBody({ secret, body, timestampSeconds }),
      signWebhookBody({ secret, body: `${body} `, timestampSeconds }),
    );
  });

  it("changes when the timestamp changes", () => {
    // The timestamp is inside the signed string, not merely beside it. If it were only a
    // separate header, an attacker could replay a captured body with a fresh timestamp
    // forever.
    assert.notEqual(
      signWebhookBody({ secret, body, timestampSeconds }),
      signWebhookBody({ secret, body, timestampSeconds: timestampSeconds + 1 }),
    );
  });

  it("changes when the secret changes", () => {
    assert.notEqual(
      signWebhookBody({ secret, body, timestampSeconds }),
      signWebhookBody({ secret: "b".repeat(48), body, timestampSeconds }),
    );
  });

  it("distinguishes a body whose fields were reordered", () => {
    // Why the delivery handler serialises once and signs the exact bytes it sends.
    // Serialising twice can reorder keys, and the customer's verification then fails
    // intermittently in a way that is very hard to attribute.
    const one = JSON.stringify({ a: 1, b: 2 });
    const two = JSON.stringify({ b: 2, a: 1 });
    assert.notEqual(
      signWebhookBody({ secret, body: one, timestampSeconds }),
      signWebhookBody({ secret, body: two, timestampSeconds }),
    );
  });
});

describe("verifyWebhookSignature", () => {
  it("accepts a signature it produced", () => {
    const signature = signWebhookBody({ secret, body, timestampSeconds });
    assert.equal(verifyWebhookSignature({ secret, body, timestampSeconds, signature }), true);
  });

  it("rejects a tampered body", () => {
    // The attack the signature exists to stop: a fabricated "the caller agreed" payload.
    const signature = signWebhookBody({ secret, body, timestampSeconds });
    assert.equal(
      verifyWebhookSignature({
        secret,
        body: JSON.stringify({ event: "call.completed", call: { id: "different" } }),
        timestampSeconds,
        signature,
      }),
      false,
    );
  });

  it("rejects a replayed body with a fresh timestamp", () => {
    const signature = signWebhookBody({ secret, body, timestampSeconds });
    assert.equal(
      verifyWebhookSignature({ secret, body, timestampSeconds: timestampSeconds + 600, signature }),
      false,
    );
  });

  it("rejects a signature made with a different secret", () => {
    const signature = signWebhookBody({ secret: "c".repeat(48), body, timestampSeconds });
    assert.equal(verifyWebhookSignature({ secret, body, timestampSeconds, signature }), false);
  });

  it("rejects a malformed signature without throwing", () => {
    // `timingSafeEqual` throws on a length mismatch, so the length is compared first. A
    // throw here would turn a garbage header into a crash rather than a rejection.
    for (const signature of ["", "v1=", "nonsense", "v1=abc", "v2=".padEnd(67, "0")]) {
      assert.equal(
        verifyWebhookSignature({ secret, body, timestampSeconds, signature }),
        false,
        `expected rejection for ${JSON.stringify(signature)}`,
      );
    }
  });
});

describe("isTimestampFresh", () => {
  const nowSeconds = 1_800_000_000;

  it("accepts a timestamp inside the tolerance", () => {
    assert.equal(isTimestampFresh({ timestampSeconds: nowSeconds - 60, nowSeconds }), true);
  });

  it("accepts a timestamp at the tolerance boundary", () => {
    assert.equal(isTimestampFresh({ timestampSeconds: nowSeconds - 300, nowSeconds }), true);
  });

  it("rejects a timestamp beyond the tolerance", () => {
    assert.equal(isTimestampFresh({ timestampSeconds: nowSeconds - 301, nowSeconds }), false);
  });

  it("accepts a clock that runs ahead of ours", () => {
    // Absolute difference rather than `now - timestamp`, so a customer whose clock is
    // ahead does not reject every delivery we send.
    assert.equal(isTimestampFresh({ timestampSeconds: nowSeconds + 120, nowSeconds }), true);
  });

  it("honours an explicit tolerance", () => {
    assert.equal(
      isTimestampFresh({ timestampSeconds: nowSeconds - 400, nowSeconds, toleranceSeconds: 600 }),
      true,
    );
  });
});

describe("deliveryHeaders", () => {
  const headers = deliveryHeaders({
    secret,
    body,
    timestampSeconds,
    deliveryId: "webhook:call-1:call.completed",
    event: "call.completed",
  });

  it("includes a signature that verifies against the sent body", () => {
    // The round trip a customer performs, exercised end to end.
    const signature = headers[signatureHeader];
    const sentTimestamp = Number.parseInt(headers[timestampHeader] ?? "", 10);
    assert.equal(
      verifyWebhookSignature({
        secret,
        body,
        timestampSeconds: sentTimestamp,
        signature: signature ?? "",
      }),
      true,
    );
  });

  it("sends the delivery id so a customer can deduplicate a retry", () => {
    // The half of at-least-once delivery we cannot solve on our side: we keep trying, and
    // this header is what lets the customer act exactly once.
    assert.equal(headers["x-voxai-delivery-id"], "webhook:call-1:call.completed");
  });

  it("declares JSON and the event name", () => {
    assert.equal(headers["content-type"], "application/json");
    assert.equal(headers["x-voxai-event"], "call.completed");
  });

  it("never includes the secret in any header value", () => {
    // The rule this whole module is written around. The signature is derived from the
    // secret but must not contain it, and nothing else may leak it either.
    for (const value of Object.values(headers)) {
      assert.equal(value.includes(secret), false, "a header carried the signing secret");
    }
  });
});
