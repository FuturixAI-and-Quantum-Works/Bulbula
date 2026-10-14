import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { z } from "zod";
import { exotelAdapter } from "./exotel";
import { plivoAdapter } from "./plivo";
import { telephonyAdapters } from "./registry";
import { telnyxAdapter } from "./telnyx";
import { twilioAdapter } from "./twilio";
import { vonageAdapter } from "./vonage";
import { webAdapter } from "./web";

/**
 * Which recording URLs each carrier's adapter sends the account's credentials to, and in
 * which scheme. Credentials go only to the carrier's own HTTPS hosts; a pre-signed or
 * public URL anywhere else is fetched with no `Authorization` header at all.
 */

const keyPair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privateKeyPem = keyPair.privateKey.export({ format: "pem", type: "pkcs8" }).toString();

const credentials = {
  accountSid: "AC00000000000000000000000000000000",
  authToken: "auth-token-not-a-secret",
  authId: "MA00000000000000000000",
  apiKey: "api-key-not-a-secret",
  apiToken: "api-token-not-a-secret",
  subdomain: "api.in.exotel.com",
  connectionId: "connection-not-a-secret",
  applicationId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  privateKey: privateKeyPem,
};

function basic(user: string, secret: string): string {
  return `Basic ${Buffer.from(`${user}:${secret}`, "utf8").toString("base64")}`;
}

const claimsSchema = z.object({ application_id: z.string() });

test("Twilio's API host gets basic auth over the Account SID and auth token", () => {
  const result = twilioAdapter.authorizeRecording({
    recordingUrl: `https://api.twilio.com/2010-04-01/Accounts/${credentials.accountSid}/Recordings/RE1`,
    credentials,
  });
  assert.deepEqual(result, {
    ok: true,
    value: { kind: "header", authorization: basic(credentials.accountSid, credentials.authToken) },
  });
});

test("Plivo's media host gets basic auth over the Auth ID and auth token", () => {
  const result = plivoAdapter.authorizeRecording({
    recordingUrl: `https://media.plivo.com/v1/Account/${credentials.authId}/Recording/r1.mp3`,
    credentials,
  });
  assert.deepEqual(result, {
    ok: true,
    value: { kind: "header", authorization: basic(credentials.authId, credentials.authToken) },
  });
});

test("an Exotel host gets basic auth over the API key and API token", () => {
  const result = exotelAdapter.authorizeRecording({
    recordingUrl: "https://recordings.exotel.com/exotelrecordings/voxaitest1/abc.mp3",
    credentials,
  });
  assert.deepEqual(result, {
    ok: true,
    value: { kind: "header", authorization: basic(credentials.apiKey, credentials.apiToken) },
  });
});

test("an Exotel recording in public object storage is fetched anonymously", () => {
  const result = exotelAdapter.authorizeRecording({
    recordingUrl: "https://s3-ap-southeast-1.amazonaws.com/exotelrecordings/voxaitest1/abc.mp3",
    credentials,
  });
  assert.deepEqual(result, { ok: true, value: { kind: "anonymous" } });
});

test("a Vonage API host gets a bearer JWT signed with the application's private key", () => {
  const result = vonageAdapter.authorizeRecording({
    recordingUrl: "https://api.nexmo.com/v1/files/aaaaaaaa-0000-4000-8000-000000000001",
    credentials,
  });
  assert.ok(result.ok);
  assert.equal(result.value.kind, "header");
  assert.ok(result.value.kind === "header");
  assert.ok(result.value.authorization.startsWith("Bearer "));
  const [header, claims, signature] = result.value.authorization.replace(/^Bearer /, "").split(".");
  assert.ok(header !== undefined && claims !== undefined && signature !== undefined);
  assert.ok(
    verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      keyPair.publicKey,
      Buffer.from(signature, "base64url"),
    ),
    "the JWT is signed by the application's private key",
  );
  const parsed = claimsSchema.parse(JSON.parse(Buffer.from(claims, "base64url").toString()));
  assert.equal(parsed.application_id, credentials.applicationId);
});

test("a pre-signed Telnyx object-store URL gets no header even with an API key stored", () => {
  const result = telnyxAdapter.authorizeRecording({
    recordingUrl: "https://s3.amazonaws.com/telnyx-recordings/abc.mp3?X-Amz-Signature=x",
    credentials,
  });
  assert.deepEqual(result, { ok: true, value: { kind: "anonymous" } });
});

test("Telnyx's API host gets the API key as a bearer token", () => {
  const result = telnyxAdapter.authorizeRecording({
    recordingUrl: "https://api.telnyx.com/v2/recordings/abc/download",
    credentials,
  });
  assert.deepEqual(result, {
    ok: true,
    value: { kind: "header", authorization: `Bearer ${credentials.apiKey}` },
  });
});

test("a look-alike host never receives Twilio's credentials", () => {
  const result = twilioAdapter.authorizeRecording({
    recordingUrl: "https://evil-twilio.com/r.mp3",
    credentials,
  });
  assert.deepEqual(result, { ok: true, value: { kind: "anonymous" } });
});

test("a carrier host over plain HTTP is refused rather than sent credentials in the clear", () => {
  const result = twilioAdapter.authorizeRecording({
    recordingUrl: "http://api.twilio.com/2010-04-01/Accounts/AC0/Recordings/RE1",
    credentials,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "invalid_input");
});

test("an Exotel host with no stored credentials reports credential_missing", () => {
  const result = exotelAdapter.authorizeRecording({
    recordingUrl: "https://recordings.exotel.com/exotelrecordings/voxaitest1/abc.mp3",
    credentials: {},
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "credential_missing");
});

test("a recording URL that does not parse is invalid input", () => {
  const result = plivoAdapter.authorizeRecording({ recordingUrl: "not a url", credentials });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "invalid_input");
});

test("the web adapter has no carrier recording to authorize", () => {
  const result = webAdapter.authorizeRecording({
    recordingUrl: "https://unrelated.example/r.mp3",
    credentials,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "unsupported");
});

test("every adapter decides, and none sends credentials to an unrelated host", () => {
  // The member is required on `TelephonyAdapter`, so the typecheck already proves each
  // adapter has one; calling it here proves each one has made a host decision.
  for (const [providerId, adapter] of Object.entries(telephonyAdapters)) {
    const result = adapter.authorizeRecording({
      recordingUrl: "https://unrelated.example/r.mp3",
      credentials,
    });
    if (providerId === "web") {
      assert.ok(!result.ok, providerId);
      assert.equal(result.error.code, "unsupported", providerId);
    } else {
      assert.deepEqual(result, { ok: true, value: { kind: "anonymous" } }, providerId);
    }
  }
});

test("a credential_missing error carries none of the credential values", () => {
  // Every field but the last one Exotel reads, so the secrets were in hand when the error
  // was built; an empty object alone could not show they stayed out of it.
  const { subdomain: _omitted, ...partial } = credentials;
  for (const credentialsTried of [{}, partial]) {
    const result = exotelAdapter.authorizeRecording({
      recordingUrl: "https://recordings.exotel.com/exotelrecordings/voxaitest1/abc.mp3",
      credentials: credentialsTried,
    });
    assert.ok(!result.ok);
    assert.equal(result.error.code, "credential_missing");
    const serialized = JSON.stringify(result.error);
    for (const value of Object.values(credentials)) {
      assert.ok(!serialized.includes(value), "the error does not contain a credential value");
    }
  }
});
