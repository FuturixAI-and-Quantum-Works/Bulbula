import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import { scriptFetch } from "./testing/fake-fetch";
import { cartesiaSynthesizerAdapter } from "./tts/cartesia";
import { synthesizerFor } from "./tts/registry";
import { verifyCredentials } from "./verify";

/**
 * Credential probes: which request each makes, what it needs, and that it authenticates
 * the way its adapter does.
 */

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
  webhookSecret: "exotel-webhook-secret-for-tests-only",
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

test("Cartesia probe: sends the same auth headers as the adapter's voice list", async (t) => {
  const sent = scriptFetch(t, () => ({ json: { data: [] } }));
  const credentials = { apiKey: "cartesia-test-key" };

  const probe = await verifyCredentials({ providerId: "cartesia", kind: "tts", credentials });
  const voices = await cartesiaSynthesizerAdapter.listVoices({ credentials });

  assert.ok(probe.ok && probe.value.status === "verified");
  assert.ok(voices.ok);
  const [probeRequest, voicesRequest] = sent;
  assert.ok(probeRequest !== undefined && voicesRequest !== undefined);
  assert.equal(probeRequest.url, "https://api.cartesia.ai/voices");
  assert.equal(voicesRequest.url, "https://api.cartesia.ai/voices");
  assert.equal(probeRequest.headers.authorization, voicesRequest.headers.authorization);
  assert.equal(probeRequest.headers["cartesia-version"], voicesRequest.headers["cartesia-version"]);
  assert.equal("x-api-key" in probeRequest.headers, false);
});

test("Cartesia probe: a missing key fails before any request", async (t) => {
  const sent = scriptFetch(t, () => ({ json: {} }));
  const result = await verifyCredentials({ providerId: "cartesia", kind: "tts", credentials: {} });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "credential_missing");
  assert.equal(sent.length, 0);
});

test("Azure Speech probe: sends the voice list's key header to the region's token endpoint", async (t) => {
  const sent = scriptFetch(t, () => ({ json: [] }));
  const credentials = { apiKey: "azure-test-key", region: "westeurope" };

  const probe = await verifyCredentials({ providerId: "azure-speech", kind: "tts", credentials });
  const voices = await synthesizerFor("azure-speech")?.listVoices({ credentials });

  assert.ok(probe.ok && probe.value.status === "verified");
  assert.ok(voices?.ok);
  const [probeRequest, voicesRequest] = sent;
  assert.ok(probeRequest !== undefined && voicesRequest !== undefined);
  assert.equal(
    probeRequest.url,
    "https://westeurope.api.cognitive.microsoft.com/sts/v1.0/issueToken",
  );
  assert.equal(probeRequest.method, "POST");
  assert.equal(
    probeRequest.headers["ocp-apim-subscription-key"],
    voicesRequest.headers["ocp-apim-subscription-key"],
  );
});

test("Azure Speech probe: trims a region with surrounding spaces, as the adapter does", async (t) => {
  const sent = scriptFetch(t, () => ({ json: {} }));
  const result = await verifyCredentials({
    providerId: "azure-speech",
    kind: "stt",
    credentials: { apiKey: "azure-test-key", region: " westeurope " },
  });

  assert.ok(result.ok && result.value.status === "verified");
  assert.equal(new URL(sent[0]?.url ?? "").host, "westeurope.api.cognitive.microsoft.com");
});

test("Azure Speech probe: a region that is not a region name fails before any request", async (t) => {
  const sent = scriptFetch(t, () => ({ json: {} }));
  const result = await verifyCredentials({
    providerId: "azure-speech",
    kind: "tts",
    credentials: { apiKey: "azure-test-key", region: "evil.example/x" },
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "credential_missing");
  assert.equal(sent.length, 0);
});

test("Exotel probe: a webhook secret the adapter would refuse as too short fails", async (t) => {
  const sent = scriptFetch(t, () => ({ json: {} }));
  const result = await verifyCredentials({
    providerId: "exotel",
    kind: "telephony",
    credentials: { ...exotel, webhookSecret: "short-secret" },
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "invalid_input");
  assert.equal(sent.length, 0);
});
