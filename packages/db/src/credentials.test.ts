import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  credentialHint,
  decryptCredential,
  encryptCredential,
  secretsMatch,
} from "./credentials";

/**
 * Tests for credential encryption.
 *
 * This is the one part of the codebase where a silent bug is unrecoverable: a key
 * that encrypts but never decrypts destroys every customer's provider credentials
 * with no way back. So these tests check the properties that make the scheme
 * sound, not just that a round trip happens to work.
 *
 * The tampering cases matter most. AES-GCM's whole reason for being here is that
 * modifying stored ciphertext must cause a *failure* rather than returning
 * corrupted bytes that get sent to a provider — and a missing `setAuthTag` call
 * would leave the round trip passing while quietly removing that guarantee.
 *
 * No database is involved. Everything here is pure over the record shape.
 */

/** A valid 32-byte master key, base64-encoded, as the env var holds it. */
function generateMasterKey(): string {
  return randomBytes(32).toString("base64");
}

const originalKey = process.env.CREDENTIAL_ENCRYPTION_KEY;

describe("credential encryption", () => {
  beforeEach(() => {
    process.env.CREDENTIAL_ENCRYPTION_KEY = generateMasterKey();
  });

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    } else {
      process.env.CREDENTIAL_ENCRYPTION_KEY = originalKey;
    }
  });

  it("round-trips a credential set", () => {
    const fields = { accountSid: "AC123", authToken: "super-secret-token" };

    const encrypted = encryptCredential(fields);
    assert.ok(encrypted.ok, "encryption should succeed with a valid master key");

    const decrypted = decryptCredential(encrypted.value);
    assert.ok(decrypted.ok, "decryption should succeed");
    assert.deepEqual(decrypted.value, fields);
  });

  it("never stores the plaintext anywhere in the record", () => {
    // The point of the whole scheme. A record that contains the secret in any
    // field means a database compromise leaks it regardless of the cryptography.
    const secret = "sk-live-do-not-leak-me";
    const encrypted = encryptCredential({ apiKey: secret });
    assert.ok(encrypted.ok);

    const serialised = JSON.stringify(encrypted.value);
    assert.ok(
      !serialised.includes(secret),
      "the secret must not appear in the stored record",
    );
    // Nor should the field name's value be recoverable by base64-decoding a column.
    const decodedCiphertext = Buffer.from(encrypted.value.ciphertext, "base64").toString("utf8");
    assert.ok(
      !decodedCiphertext.includes(secret),
      "the ciphertext must not decode to the plaintext",
    );
  });

  it("uses a fresh IV and data key for every encryption", () => {
    // Reusing an IV under the same key in GCM leaks the XOR of the two plaintexts
    // and can expose the authentication subkey. Identical input must still produce
    // a different record.
    const fields = { apiKey: "same-input-every-time" };

    const first = encryptCredential(fields);
    const second = encryptCredential(fields);
    assert.ok(first.ok && second.ok);

    assert.notEqual(first.value.iv, second.value.iv, "IV must not repeat");
    assert.notEqual(
      first.value.wrappedDataKey,
      second.value.wrappedDataKey,
      "each credential must get its own data key",
    );
    assert.notEqual(
      first.value.ciphertext,
      second.value.ciphertext,
      "identical plaintext must not produce identical ciphertext",
    );
  });

  it("fails when the ciphertext is tampered with", () => {
    const encrypted = encryptCredential({ apiKey: "original-value" });
    assert.ok(encrypted.ok);

    // Flip a bit in the middle of the ciphertext, as an attacker with write access
    // to the database would.
    const bytes = Buffer.from(encrypted.value.ciphertext, "base64");
    const target = Math.floor(bytes.length / 2);
    // SAFETY: `noUncheckedIndexedAccess` types this as possibly undefined, but the
    // index is derived from the buffer's own length and the ciphertext is never
    // empty — an empty one would have failed the round-trip test above.
    bytes[target] = (bytes[target] as number) ^ 0x01;

    const result = decryptCredential({
      ...encrypted.value,
      ciphertext: bytes.toString("base64"),
    });

    assert.ok(!result.ok, "a modified ciphertext must not decrypt");
    assert.equal(result.error.code, "internal");
  });

  it("fails when the authentication tag is tampered with", () => {
    const encrypted = encryptCredential({ apiKey: "original-value" });
    assert.ok(encrypted.ok);

    const tag = Buffer.from(encrypted.value.authTag, "base64");
    // SAFETY: a GCM tag is always 16 bytes, so index 0 exists.
    tag[0] = (tag[0] as number) ^ 0xff;

    const result = decryptCredential({ ...encrypted.value, authTag: tag.toString("base64") });
    assert.ok(!result.ok, "a modified auth tag must not decrypt");
  });

  it("fails when the wrapped data key is tampered with", () => {
    const encrypted = encryptCredential({ apiKey: "original-value" });
    assert.ok(encrypted.ok);

    const wrapped = Buffer.from(encrypted.value.wrappedDataKey, "base64");
    // Past the IV and tag, into the wrapped key itself.
    const target = wrapped.length - 1;
    // SAFETY: the wrapped value is at least IV + tag + key bytes long, verified by
    // the length check in `decryptCredential`, so the last index exists.
    wrapped[target] = (wrapped[target] as number) ^ 0x01;

    const result = decryptCredential({
      ...encrypted.value,
      wrappedDataKey: wrapped.toString("base64"),
    });
    assert.ok(!result.ok, "a modified wrapped key must not decrypt");
  });

  it("fails when the wrapped data key is truncated", () => {
    // A truncated row would otherwise produce confusing buffer slices rather than
    // a clean error.
    const encrypted = encryptCredential({ apiKey: "original-value" });
    assert.ok(encrypted.ok);

    const result = decryptCredential({
      ...encrypted.value,
      wrappedDataKey: Buffer.from("too-short").toString("base64"),
    });
    assert.ok(!result.ok, "a truncated wrapped key must be rejected");
  });

  it("cannot decrypt a credential encrypted under a different master key", () => {
    // The database-compromise case: ciphertext without the master key is useless.
    const encrypted = encryptCredential({ apiKey: "original-value" });
    assert.ok(encrypted.ok);

    process.env.CREDENTIAL_ENCRYPTION_KEY = generateMasterKey();

    const result = decryptCredential(encrypted.value);
    assert.ok(!result.ok, "a different master key must not decrypt the record");
  });

  it("gives the same error for every decryption failure", () => {
    // Distinguishing "wrong key" from "bad tag" hands an attacker an oracle. Both
    // must be indistinguishable to the caller.
    const encrypted = encryptCredential({ apiKey: "original-value" });
    assert.ok(encrypted.ok);

    const tag = Buffer.from(encrypted.value.authTag, "base64");
    // SAFETY: a GCM tag is always 16 bytes.
    tag[0] = (tag[0] as number) ^ 0xff;
    const tampered = decryptCredential({ ...encrypted.value, authTag: tag.toString("base64") });

    process.env.CREDENTIAL_ENCRYPTION_KEY = generateMasterKey();
    const wrongKey = decryptCredential(encrypted.value);

    assert.ok(!tampered.ok && !wrongKey.ok);
    assert.equal(
      tampered.error.message,
      wrongKey.error.message,
      "tampering and a wrong key must be indistinguishable",
    );
  });

  it("refuses to encrypt without a master key", () => {
    delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    const result = encryptCredential({ apiKey: "value" });
    assert.ok(!result.ok);
    assert.equal(result.error.code, "internal");
  });

  it("refuses a master key of the wrong length", () => {
    // Node silently pads a short key in some configurations, which produces
    // ciphertext that only ever decrypts on the machine that made it.
    process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(16).toString("base64");
    const result = encryptCredential({ apiKey: "value" });
    assert.ok(!result.ok, "a 16-byte key must be rejected rather than padded");
    assert.match(result.error.message, /32 bytes/);
  });

  it("round-trips values that would break naive serialisation", () => {
    // Real provider credentials include JSON (Google's service account key),
    // newlines (PEM blocks), and non-ASCII.
    const fields = {
      serviceAccountJson: JSON.stringify({ type: "service_account", private_key: "abc" }),
      pem: "-----BEGIN KEY-----\nline1\nline2\n-----END KEY-----",
      unicode: "clé-privée-🔐",
      quotes: 'he said "hello" and \\escaped\\',
    };

    const encrypted = encryptCredential(fields);
    assert.ok(encrypted.ok);
    const decrypted = decryptCredential(encrypted.value);
    assert.ok(decrypted.ok);
    assert.deepEqual(decrypted.value, fields);
  });
});

describe("credentialHint", () => {
  it("shows the last four characters of a long secret", () => {
    assert.equal(credentialHint("sk-live-abcdef123456"), "••••3456");
  });

  it("masks a short value entirely", () => {
    // Four of eight characters is a meaningful fraction of the secret.
    assert.equal(credentialHint("12345678"), "••••");
    assert.equal(credentialHint("abc"), "••••");
  });
});

describe("secretsMatch", () => {
  it("matches identical secrets", () => {
    assert.equal(secretsMatch("signature-value", "signature-value"), true);
  });

  it("rejects different secrets of the same length", () => {
    assert.equal(secretsMatch("signature-value", "signature-valuf"), false);
  });

  it("rejects different lengths without throwing", () => {
    // `timingSafeEqual` throws on a length mismatch, which would turn a forged
    // signature into a 500 instead of a clean rejection.
    assert.equal(secretsMatch("short", "much-longer-value"), false);
  });

  it("handles an empty string", () => {
    assert.equal(secretsMatch("", ""), true);
    assert.equal(secretsMatch("", "x"), false);
  });
});
