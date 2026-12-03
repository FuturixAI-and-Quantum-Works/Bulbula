import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test, type TestContext } from "node:test";
import { providerKinds, providers, type LlmConfig, type ProviderKind } from "@voxai/core";
import { z } from "zod";
import { llmFor } from "./llm/registry";
import { assemblyAuthorization } from "./stt/assembly";
import { telephonyFor } from "./telephony/registry";
import { scriptFetch, type RecordedRequest } from "./testing/fake-fetch";
import { cartesiaSynthesizerAdapter } from "./tts/cartesia";
import { synthesizerFor } from "./tts/registry";
import type { Credentials, LlmEvent } from "./types";
import { canVerify, verificationUnavailableReason, verifyCredentials } from "./verify";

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

test("knowledge probes: each makes one free, authenticated read against its own host", async (t) => {
  const sent = scriptFetch(t, () => ({ json: {} }));

  const results = [
    await verifyCredentials({
      providerId: "supermemory",
      kind: "knowledge",
      credentials: { apiKey: "supermemory-test-key" },
    }),
    await verifyCredentials({
      providerId: "mem0",
      kind: "knowledge",
      credentials: { apiKey: "mem0-test-key" },
    }),
    await verifyCredentials({
      providerId: "cloudflare-ai-search",
      kind: "knowledge",
      credentials: { accountId: "0123456789abcdef", apiToken: "cloudflare-test-token" },
    }),
  ];

  for (const result of results) {
    assert.deepEqual(result, { ok: true, value: { status: "verified" } });
  }
  assert.deepEqual(
    sent.map((request) => [request.method, request.url, request.authorization]),
    [
      ["GET", "https://api.supermemory.ai/organization", "Bearer supermemory-test-key"],
      ["POST", "https://api.mem0.ai/v3/memories/?page=1&page_size=1", "Token mem0-test-key"],
      [
        "GET",
        "https://api.cloudflare.com/client/v4/accounts/0123456789abcdef/ai-search/namespaces?per_page=1",
        "Bearer cloudflare-test-token",
      ],
    ],
  );
  assert.deepEqual(JSON.parse(sent[1]?.body ?? "null"), {
    filters: { agent_id: "voxai-credential-check" },
  });
});

test("knowledge probes: a Cloudflare token without an account id fails before any request", async (t) => {
  const sent = scriptFetch(t, () => ({ json: {} }));
  const result = await verifyCredentials({
    providerId: "cloudflare-ai-search",
    kind: "knowledge",
    credentials: { apiToken: "cloudflare-test-token" },
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "credential_missing");
  assert.equal(sent.length, 0);
});

// ------------------------------------------------------------------ coverage

/** What `verificationUnavailableReason` says for a provider nobody wrote a reason for. */
const genericReason = verificationUnavailableReason("no-such-provider");

for (const kind of providerKinds) {
  test(`${kind}: every runnable provider has a probe or a stated reason`, () => {
    for (const provider of providers[kind].filter((entry) => entry.runnable)) {
      assert.ok(
        canVerify(kind, provider.id) ||
          verificationUnavailableReason(provider.id) !== genericReason,
        `${kind} ${provider.id} has neither a probe nor a reason`,
      );
    }
  });
}

// --------------------------------------------- probe and adapter send the same auth

const llmConfig = {
  provider: "anthropic",
  model: "test-model",
  maxTokens: 16,
  temperature: 0,
  topP: 1,
  presencePenalty: 0,
  frequencyPenalty: 0,
} satisfies LlmConfig;

/** Runs one LLM adapter until its stream ends; only its first request matters here. */
async function drainLlm(providerId: string, credentials: Credentials): Promise<void> {
  const adapter = llmFor(providerId);
  assert.ok(adapter !== undefined);
  const events: LlmEvent[] = [];
  for await (const event of adapter.generate({
    config: { ...llmConfig, provider: providerId },
    credentials,
    messages: [{ role: "user", content: "Hi" }],
    signal: new AbortController().signal,
  })) {
    events.push(event);
  }
  assert.ok(events.length > 0);
}

type AuthParityRow = {
  readonly providerId: string;
  readonly kind: ProviderKind;
  readonly credentials: Credentials;
  /** The auth-carrying headers, lower-cased as `scriptFetch` records them. */
  readonly headers: readonly string[];
  /** The adapter's own REST call, whose first request is compared with the probe's. */
  readonly adapterCall: (credentials: Credentials) => Promise<void>;
};

/** Waits for an adapter call whose result does not matter, only the request it sent. */
async function awaitRequest(call: PromiseLike<unknown> | undefined): Promise<void> {
  await call;
}

const authParityRows: readonly AuthParityRow[] = [
  {
    providerId: "deepgram",
    kind: "tts",
    credentials: { apiKey: "deepgram-test-key" },
    headers: ["authorization"],
    adapterCall: async (credentials) =>
      awaitRequest(synthesizerFor("deepgram")?.listVoices({ credentials })),
  },
  {
    providerId: "elevenlabs",
    kind: "tts",
    credentials: { apiKey: "elevenlabs-test-key" },
    headers: ["xi-api-key"],
    adapterCall: async (credentials) =>
      awaitRequest(synthesizerFor("elevenlabs")?.listVoices({ credentials })),
  },
  {
    providerId: "cartesia",
    kind: "tts",
    credentials: { apiKey: "cartesia-test-key" },
    headers: ["authorization", "cartesia-version"],
    adapterCall: async (credentials) =>
      awaitRequest(synthesizerFor("cartesia")?.listVoices({ credentials })),
  },
  {
    providerId: "smallest",
    kind: "tts",
    credentials: { apiKey: "smallest-test-key" },
    headers: ["authorization"],
    adapterCall: async (credentials) =>
      awaitRequest(synthesizerFor("smallest")?.listVoices({ credentials })),
  },
  {
    providerId: "azure-speech",
    kind: "tts",
    credentials: { apiKey: "azure-test-key", region: "westeurope" },
    headers: ["ocp-apim-subscription-key"],
    adapterCall: async (credentials) =>
      awaitRequest(synthesizerFor("azure-speech")?.listVoices({ credentials })),
  },
  {
    providerId: "plivo",
    kind: "telephony",
    credentials: { authId: "MAXXXXXXXXXXXXXXXXXX", authToken: "plivo-test-token" },
    headers: ["authorization"],
    adapterCall: async (credentials) =>
      awaitRequest(telephonyFor("plivo")?.listNumbers?.({ credentials })),
  },
  {
    providerId: "telnyx",
    kind: "telephony",
    credentials: { apiKey: "KEY_test_not_a_real_key", connectionId: "1234567890" },
    headers: ["authorization"],
    adapterCall: async (credentials) =>
      awaitRequest(telephonyFor("telnyx")?.listNumbers?.({ credentials })),
  },
  {
    providerId: "twilio",
    kind: "telephony",
    credentials: { accountSid: "ACtest", authToken: "twilio-test-token" },
    headers: ["authorization"],
    adapterCall: async (credentials) =>
      awaitRequest(telephonyFor("twilio")?.listNumbers?.({ credentials })),
  },
  {
    providerId: "exotel",
    kind: "telephony",
    credentials: exotel,
    headers: ["authorization"],
    adapterCall: async (credentials) =>
      awaitRequest(
        telephonyFor("exotel")?.placeCall({
          to: "+919876543210",
          from: "+918012345678",
          credentials,
          streamUrl: "wss://engine.voxai.test/media/call-id?token=abc",
          statusCallbackUrl: "https://engine.voxai.test/webhook/exotel/status",
          maxDurationSec: 600,
          ringTimeoutSec: 30,
          record: false,
        }),
      ),
  },
  {
    providerId: "anthropic",
    kind: "llm",
    credentials: { apiKey: "anthropic-test-key" },
    headers: ["x-api-key", "anthropic-version"],
    adapterCall: async (credentials) => drainLlm("anthropic", credentials),
  },
  {
    providerId: "google",
    kind: "llm",
    credentials: { apiKey: "gemini-test-key" },
    headers: ["x-goog-api-key"],
    adapterCall: async (credentials) => drainLlm("google", credentials),
  },
];

for (const row of authParityRows) {
  test(`${row.kind} ${row.providerId}: the probe sends the same auth headers as the adapter`, async (t) => {
    const sent = scriptFetch(t, () => ({ json: {} }));

    const probe = await verifyCredentials({
      providerId: row.providerId,
      kind: row.kind,
      credentials: row.credentials,
    });
    assert.deepEqual(probe, { ok: true, value: { status: "verified" } });
    await row.adapterCall(row.credentials);

    const [probeRequest, adapterRequest] = sent;
    assert.ok(probeRequest !== undefined && adapterRequest !== undefined);
    for (const header of row.headers) {
      assert.ok(probeRequest.headers[header] !== undefined, `probe sends ${header}`);
      assert.equal(probeRequest.headers[header], adapterRequest.headers[header], header);
    }
  });
}

test("stt assembly: the probe sends assemblyAuthorization's header, which the token request uses", async (t) => {
  const sent = scriptFetch(t, () => ({ json: {} }));
  const credentials = { apiKey: "assembly-test-key" };

  const probe = await verifyCredentials({ providerId: "assembly", kind: "stt", credentials });
  const expected = assemblyAuthorization(credentials);

  assert.deepEqual(probe, { ok: true, value: { status: "verified" } });
  assert.ok(expected.ok);
  assert.equal(sent[0]?.headers["authorization"], expected.value["authorization"]);
});

// ------------------------------------------------------------------- policy

const marker = "marker-not-a-real-key-123";

/**
 * Every secret field any probe reads, set to the marker. Identifier fields that are part of
 * a provider's URL by design (Twilio's account SID, Plivo's auth id, Exotel's account SID)
 * and the URL-valued fields of `custom` and `azure-openai` are given ordinary values.
 */
const markedCredentials: Credentials = {
  apiKey: marker,
  authToken: marker,
  apiToken: marker,
  webhookSecret: `${marker}-${marker}`,
  signatureSecret: marker,
  accountSid: "ACtestaccount",
  authId: "MAtestauthid",
  subdomain: "api.in.exotel.com",
  region: "westeurope",
  endpoint: "https://contoso.openai.azure.com/",
  baseUrl: "https://llm.example.com/v1",
  connectionId: "1234567890",
  accountId: "0123456789abcdef0123456789abcdef",
  // Google Calendar's sign-in: the client id is public, the other two are not.
  clientId: "google-client-id",
  clientSecret: marker,
  refreshToken: marker,
};

/** gRPC probes that never reach `fetch`, and Vonage, whose key must be a PEM. */
const skippedForUrlCheck = new Set(["stt:google", "tts:google", "telephony:vonage"]);

test("policy: no probe puts a secret in the URL", async (t) => {
  // An access token in every reply, for Google Calendar's probe, which mints one before it
  // reads; every other probe discards the body.
  const sent: RecordedRequest[] = scriptFetch(t, () => ({
    json: { access_token: "access-token", expires_in: 3600 },
  }));
  let probed = 0;

  for (const kind of providerKinds) {
    for (const provider of providers[kind].filter((entry) => entry.runnable)) {
      if (!canVerify(kind, provider.id) || skippedForUrlCheck.has(`${kind}:${provider.id}`)) {
        continue;
      }
      const before = sent.length;
      // eslint-disable-next-line no-await-in-loop -- one probe at a time, so each request is attributable
      const result = await verifyCredentials({
        providerId: provider.id,
        kind,
        credentials: markedCredentials,
      });
      assert.deepEqual(
        result,
        { ok: true, value: { status: "verified" } },
        `${kind} ${provider.id}`,
      );
      assert.ok(sent.length > before, `${kind} ${provider.id} sent a request`);
      for (const request of sent.slice(before)) {
        assert.ok(!request.url.includes(marker), `${kind} ${provider.id}: ${request.url}`);
      }
      probed += 1;
    }
  }
  assert.ok(probed > 20, `probed ${probed} providers`);
});

test("policy: a probe discards the response body", async (t) => {
  scriptFetch(t, () => ({ json: { account: "should-not-leak" } }));
  const result = await verifyCredentials({
    providerId: "deepgram",
    kind: "stt",
    credentials: { apiKey: "deepgram-test-key" },
  });
  assert.deepEqual(result, { ok: true, value: { status: "verified" } });
});
