import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import { verifyCredentials } from "./verify";

/** The Exotel and Vonage credential probes: which request each makes, and what it needs. */

function captureFetch(
  t: TestContext,
  status = 200,
): { url: string; init: RequestInit | undefined }[] {
  const captured: { url: string; init: RequestInit | undefined }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    captured.push({ url: String(input), init });
    return Response.json({}, { status });
  });
  return captured;
}

const exotel = {
  accountSid: "voxaitest1",
  apiKey: "exotel-api-key",
  apiToken: "exotel-api-token",
  subdomain: "api.in.exotel.com",
  webhookSecret: "exotel-webhook-secret",
};

test("Exotel probe: one page of the v1 call log, with basic auth", async (t) => {
  const captured = captureFetch(t);
  const result = await verifyCredentials({
    providerId: "exotel",
    kind: "telephony",
    credentials: exotel,
  });

  assert.ok(result.ok && result.value.status === "verified");
  assert.equal(
    captured[0]?.url,
    "https://api.in.exotel.com/v1/Accounts/voxaitest1/Calls.json?PageSize=1",
  );
  assert.deepEqual(captured[0]?.init?.headers, {
    Authorization: `Basic ${Buffer.from("exotel-api-key:exotel-api-token").toString("base64")}`,
  });
});

test("Exotel probe: a rejected key and a missing webhook secret both fail", async (t) => {
  captureFetch(t, 401);
  const rejected = await verifyCredentials({
    providerId: "exotel",
    kind: "telephony",
    credentials: exotel,
  });
  assert.ok(!rejected.ok);

  const { webhookSecret: _omitted, ...withoutSecret } = exotel;
  const missing = await verifyCredentials({
    providerId: "exotel",
    kind: "telephony",
    credentials: withoutSecret,
  });
  assert.ok(!missing.ok);
  assert.equal(missing.error.code, "credential_missing");
});

test("Vonage probe: one page of calls, with a JWT signed by the private key", async (t) => {
  const captured = captureFetch(t);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const result = await verifyCredentials({
    providerId: "vonage",
    kind: "telephony",
    credentials: {
      applicationId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      privateKey: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
      signatureSecret: "vonage-signature-secret",
    },
  });

  assert.ok(result.ok && result.value.status === "verified");
  assert.equal(captured[0]?.url, "https://api.nexmo.com/v1/calls?page_size=1");
  const headers = z.object({ Authorization: z.string() }).parse(captured[0]?.init?.headers);
  assert.match(headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
});

test("Vonage probe: a key that is not a PEM fails before any request", async (t) => {
  const captured = captureFetch(t);
  const result = await verifyCredentials({
    providerId: "vonage",
    kind: "telephony",
    credentials: {
      applicationId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      privateKey: "not a key",
      signatureSecret: "vonage-signature-secret",
    },
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "invalid_input");
  assert.equal(captured.length, 0);
});
