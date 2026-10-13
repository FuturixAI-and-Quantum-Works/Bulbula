import assert from "node:assert/strict";
import { test } from "node:test";
import { issueMediaToken, verifyMediaToken, WEB_CALL_TOKEN_TTL_MS } from "./secrets.js";

/**
 * A stand-in master key. Never a real one — and note that nothing in these tests asserts on a
 * token's *contents*, only on whether it verifies, which is the property that matters.
 */
const masterKey = "dGVzdC1tYXN0ZXIta2V5LWZvci11bml0LXRlc3RzLW9ubHk=";
const callId = "11111111-1111-4111-8111-111111111111";
const now = 1_700_000_000_000;

test("a freshly issued token verifies for its own call", () => {
  const token = issueMediaToken({ masterKey, callId, now });
  assert.equal(verifyMediaToken({ masterKey, callId, token, now }).ok, true);
});

test("a token is bound to one call and does not work for another", () => {
  // The whole point of binding: a token valid for *any* call would let a caller who
  // legitimately holds one reattach to a different conversation — the same breach by a longer
  // route.
  const token = issueMediaToken({ masterKey, callId, now });
  const other = "22222222-2222-4222-8222-222222222222";

  assert.equal(verifyMediaToken({ masterKey, callId: other, token, now }).ok, false);
});

test("a token signed with a different master key is refused", () => {
  const token = issueMediaToken({ masterKey, callId, now });
  const attackerKey = "YXR0YWNrZXIta2V5LXRoYXQtaXMtbm90LW91cnMtYXQtYWxsIQ==";

  assert.equal(verifyMediaToken({ masterKey: attackerKey, callId, token, now }).ok, false);
});

test("a token expires", () => {
  const token = issueMediaToken({ masterKey, callId, now });

  // Inside the window: a scheduled call can ring for a minute before anyone answers, so the
  // token has to outlive the dial.
  assert.equal(verifyMediaToken({ masterKey, callId, token, now: now + 60_000 }).ok, true);
  assert.equal(verifyMediaToken({ masterKey, callId, token, now: now + 9 * 60_000 }).ok, true);

  // Past it: a URL that leaked into a log stops being useful on its own.
  assert.equal(verifyMediaToken({ masterKey, callId, token, now: now + 11 * 60_000 }).ok, false);
});

test("a browser test call's token lives for one minute", () => {
  const token = issueMediaToken({ masterKey, callId, now, ttlMs: WEB_CALL_TOKEN_TTL_MS });

  assert.equal(verifyMediaToken({ masterKey, callId, token, now: now + 59_000 }).ok, true);
  assert.equal(verifyMediaToken({ masterKey, callId, token, now: now + 61_000 }).ok, false);
});

test("the embedded expiry cannot be extended without breaking the signature", () => {
  // The expiry is inside the signed material, which is the whole reason this is safe to put in
  // a URL. A token whose expiry could be edited would never expire.
  const token = issueMediaToken({ masterKey, callId, now });
  const [, signature] = token.split(".");
  const forged = `${now + 100 * 60_000}.${signature}`;

  assert.equal(verifyMediaToken({ masterKey, callId, token: forged, now }).ok, false);
});

test("a malformed token is refused rather than throwing", () => {
  for (const token of ["", ".", "notatoken", "abc.def", `${now}.`, `.${now}`, "1e9.sig"]) {
    const result = verifyMediaToken({ masterKey, callId, token, now });
    assert.equal(result.ok, false, `expected ${JSON.stringify(token)} to be refused`);
  }
});

test("an expiry that is not strictly digits is refused", () => {
  // `Number("12abc")` is NaN but `parseInt` would accept it. A loosely-parsed expiry is one
  // that can be smuggled past.
  const token = issueMediaToken({ masterKey, callId, now });
  const [expiry, signature] = token.split(".");
  const smuggled = `${expiry ?? ""}abc.${signature ?? ""}`;

  assert.equal(verifyMediaToken({ masterKey, callId, token: smuggled, now }).ok, false);
});

test("every failure reports the same message", () => {
  // Distinguishing "expired" from "wrong signature" tells someone probing the endpoint which
  // half to work on.
  const token = issueMediaToken({ masterKey, callId, now });

  const expired = verifyMediaToken({ masterKey, callId, token, now: now + 11 * 60_000 });
  const forged = verifyMediaToken({ masterKey, callId, token: `${now + 1}.nope`, now });
  const malformed = verifyMediaToken({ masterKey, callId, token: "garbage", now });

  const messages = [expired, forged, malformed].map((result) =>
    result.ok ? "ok" : result.error.message,
  );
  assert.equal(new Set(messages).size, 1, `expected one message, got ${messages.join(" | ")}`);
  assert.equal(expired.ok === false && expired.error.code, "forbidden");
});

test("no failure message or details carries the token or a signature", () => {
  const token = issueMediaToken({ masterKey, callId, now });
  const result = verifyMediaToken({ masterKey, callId: "other-call", token, now });

  assert.equal(result.ok, false);
  const serialised = result.ok ? "" : JSON.stringify(result.error);
  const signature = token.split(".")[1] ?? "";
  assert.equal(serialised.includes(signature), false);
  assert.equal(serialised.includes(masterKey), false);
});

test("two calls get different tokens", () => {
  const first = issueMediaToken({ masterKey, callId, now });
  const second = issueMediaToken({
    masterKey,
    callId: "22222222-2222-4222-8222-222222222222",
    now,
  });

  assert.notEqual(first, second);
});

test("a token is URL-safe, since it travels in a query string", () => {
  // base64url throughout: base64's `+` and `/` would need escaping that some carriers get
  // wrong, and a mangled token fails closed — every call refused, with no obvious cause.
  const token = issueMediaToken({ masterKey, callId, now });
  assert.match(token, /^\d+\.[A-Za-z0-9_-]+$/);
  assert.equal(encodeURIComponent(token), token);
});
