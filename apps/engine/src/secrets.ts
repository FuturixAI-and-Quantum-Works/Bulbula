import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { appError, err, ok, type Result } from "@voxai/core";

/**
 * Media stream tokens: what stops a stranger attaching to a live call.
 *
 * ## The threat
 *
 * `WS /media/:callId` has to be public, because a telephony carrier dials it from its
 * own infrastructure. Without authentication, anyone who guesses or observes a call id
 * gets a bidirectional audio socket on someone else's phone conversation — they hear
 * the caller and can speak to them. A call id is a UUID, so guessing is impractical,
 * but it is not a secret either: it appears in our own API responses and in the web
 * app's URLs. Unguessability is not authentication.
 *
 * So the URL we hand the provider carries a token, and the socket handler verifies it
 * before wiring any audio.
 *
 * ## Why HMAC rather than a stored random token
 *
 * A random token in a database row would work and costs a query on the connection
 * path, at the moment the caller is already listening to silence. An HMAC over the
 * call id verifies with no I/O at all, and carries its own expiry, so a token that
 * leaks into a log becomes useless on its own rather than staying valid until someone
 * revokes it.
 *
 * ## Why the key is derived rather than configured
 *
 * `render.yaml` already carries `CREDENTIAL_ENCRYPTION_KEY` with `sync: false`, and
 * every additional `sync: false` secret is one more thing an operator has to set
 * correctly for the service to work at all. Deriving from it via HMAC with a fixed
 * label gives an independent key: HMAC is a PRF, so this key reveals nothing about
 * the master key, and a token forgery does not become a credential decryption. The
 * label is what keeps it independent — the same construction with a different label
 * yields an unrelated key, which is how one master secret safely serves two purposes.
 */

/**
 * Domain separation label.
 *
 * Changing this string invalidates every outstanding token, which matters during a
 * deploy: a call whose token was signed by the previous version has to keep
 * verifying, so this is not something to edit casually.
 */
const MEDIA_TOKEN_LABEL = "voxai/engine/media-token/v1";

/**
 * How long a freshly issued token stays valid.
 *
 * Generous relative to how fast a carrier connects — Twilio opens the media socket
 * within a second or two of the callee answering — but the gap that matters is a
 * *scheduled* call: we sign the URL when placing the call, and the phone may ring for
 * 60 seconds before anyone picks up. Ten minutes covers that with room to spare while
 * keeping a leaked URL from being useful an hour later.
 */
const TOKEN_TTL_MS = 10 * 60 * 1000;

/**
 * How long a browser test call's media URL stays valid.
 *
 * The browser asks for the microphone before it creates the call, so it connects within a
 * second or two of receiving the URL. A minute covers a slow network, and a URL leaked from
 * a devtools panel or a proxy log dies almost at once.
 */
export const WEB_CALL_TOKEN_TTL_MS = 60_000;

/**
 * Derives the token-signing key from the master secret.
 *
 * Per call rather than cached, matching `credentials.ts`: a derived key held in a
 * module constant lives in memory for the whole process and shows up in a heap dump,
 * where one derived per verification is live for microseconds. An HMAC over 32 bytes
 * costs nothing next to the socket handshake that follows.
 */
function signingKey(masterKey: string): Buffer {
  return createHmac("sha256", masterKey).update(MEDIA_TOKEN_LABEL).digest();
}

/**
 * Signs `callId.expiresAt`.
 *
 * The expiry is inside the signed material rather than alongside it, which is the
 * whole reason this is safe to put in a URL: a token whose expiry could be edited
 * without breaking the signature would never expire.
 */
function sign(masterKey: string, callId: string, expiresAtMs: number): string {
  return createHmac("sha256", signingKey(masterKey))
    .update(`${callId}.${expiresAtMs}`)
    .digest("base64url");
}

/**
 * Issues a token for one call.
 *
 * Returned as `expiresAt.signature` so verification needs no state: everything
 * required to check it travels in the token. base64url throughout, because this ends
 * up in a query string and base64's `+` and `/` would need escaping that some
 * carriers get wrong.
 */
export function issueMediaToken(params: {
  readonly masterKey: string;
  readonly callId: string;
  readonly now?: number;
  readonly ttlMs?: number;
}): string {
  const expiresAtMs = (params.now ?? Date.now()) + (params.ttlMs ?? TOKEN_TTL_MS);
  return `${expiresAtMs}.${sign(params.masterKey, params.callId, expiresAtMs)}`;
}

/**
 * Verifies a token against the call id it was issued for.
 *
 * Binding to the call id is load-bearing: a token valid for *any* call would let a
 * caller who legitimately holds one reattach to a different conversation, which is
 * the same breach by a longer route.
 *
 * Order matters. The signature is checked before the expiry, so an attacker cannot
 * learn whether a forged token's embedded timestamp was in range — that is a
 * one-bit oracle over material they control, and checking cheap-first here would
 * leak it for no benefit.
 *
 * Every failure returns the same message. Distinguishing "expired" from "wrong
 * signature" tells someone probing the endpoint which half to work on.
 */
export function verifyMediaToken(params: {
  readonly masterKey: string;
  readonly callId: string;
  readonly token: string;
  readonly now?: number;
}): Result<void> {
  const separator = params.token.indexOf(".");
  if (separator === -1) return err(rejected());

  const expiresAtText = params.token.slice(0, separator);
  const provided = params.token.slice(separator + 1);

  // Parsed strictly: `Number("12abc")` is NaN but `parseInt` would accept it, and a
  // token whose expiry parses loosely is a token whose expiry can be smuggled past.
  if (!/^\d+$/.test(expiresAtText)) return err(rejected());
  const expiresAtMs = Number(expiresAtText);

  const expected = sign(params.masterKey, params.callId, expiresAtMs);
  if (!signaturesMatch(expected, provided)) return err(rejected());

  if ((params.now ?? Date.now()) > expiresAtMs) return err(rejected());

  return ok(undefined);
}

/**
 * Constant-time comparison.
 *
 * A `===` on a signature returns at the first differing byte, and that timing
 * difference is measurable across a network — enough to recover a valid signature one
 * byte at a time and then attach to any call. Length is compared first because
 * `timingSafeEqual` throws on mismatched lengths, and a length difference is not
 * itself a secret. Mirrors `signaturesMatch` in `@voxai/providers` and `secretsMatch`
 * in `@voxai/db`; duplicated because the first is not exported and the second would
 * make the token path depend on the database layer.
 */
function signaturesMatch(expected: string, provided: string): boolean {
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(provided, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Whether a request carries the internal bearer token.
 *
 * An undefined `expected` means no token is configured, which `env.ts` only permits outside
 * production, and every caller is let through. Both sides are hashed before comparing so
 * the comparison is fixed-length and constant-time, and the token's length does not leak
 * through an early return the way it does in `signaturesMatch`.
 */
export function isInternalCaller(params: {
  readonly expected: string | undefined;
  readonly authorization: string | undefined;
}): boolean {
  if (params.expected === undefined) return true;
  const presented = /^Bearer (.+)$/.exec(params.authorization ?? "")?.[1];
  if (presented === undefined) return false;
  return timingSafeEqual(digest(presented), digest(params.expected));
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * The single rejection every failure produces.
 *
 * `forbidden` rather than `unauthenticated`: there is no session to renew and nothing
 * the caller can do to authenticate: either the token is right or the request has no
 * business here. Neither the token nor the expected signature appears anywhere in it.
 */
function rejected() {
  return appError("forbidden", "This media stream token is not valid for this call.", {
    retryable: false,
  });
}
