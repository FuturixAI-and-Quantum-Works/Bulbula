import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, sign } from "node:crypto";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, mock, test, type TestContext } from "node:test";
import { appError, err, ok } from "@voxai/core";
import { z } from "zod";
import type { resolveCurrentVersion } from "../store/agent.js";
import type {
  applyProviderStatus,
  attachRecording,
  createInboundCall,
  createOutboundCall,
  findCallWorkspace,
} from "../store/call.js";
import type { WebhookIntakeStore } from "./webhook-intake.js";

/**
 * The engine's HTTP handlers, driven over a real socket with the database stubbed out.
 *
 * Two contracts are checked here, both against the real request handler rather than a parse
 * function, because both bugs they guard lived in the space between a sender and the handler:
 *
 * - `POST /calls` is called by the worker. The test sends the request through the worker's own
 *   engine client, so the two sides cannot pass their tests separately while disagreeing.
 * - `POST /webhook/:provider/*` is called by carriers. The test sends each provider's real wire
 *   format (Telnyx JSON, Twilio and Plivo form posts) and checks which lookup the body routed to.
 */

const workspaceId = "0b9d5a4e-2d0f-4b8e-9a51-6f1f0c3e8a11";
const agentId = "6a2f3e1c-8b4d-4c7a-9e2b-1d3f5a7c9e0b";
const campaignId = "c3d1b2a4-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const callId = "9e8d7c6b-5a49-4382-a716-f5e4d3c2b1a0";

type OutboundCallParams = Parameters<typeof createOutboundCall>[0];
type CallLookupParams = Parameters<typeof findCallWorkspace>[0];
type VersionParams = Parameters<typeof resolveCurrentVersion>[0];
type StatusParams = Parameters<typeof applyProviderStatus>[0];
type InboundCallParams = Parameters<typeof createInboundCall>[0];
type RecordingParams = Parameters<typeof attachRecording>[0];

/** What each stubbed store function was asked, in order. */
type SeenCalls = {
  readonly findInboundAgent: string[];
  readonly findCallWorkspace: CallLookupParams[];
  readonly resolveCurrentVersion: VersionParams[];
  readonly createOutboundCall: OutboundCallParams[];
  readonly applyProviderStatus: StatusParams[];
  readonly createInboundCall: InboundCallParams[];
  readonly attachRecording: RecordingParams[];
};

const seen: SeenCalls = {
  findInboundAgent: [],
  findCallWorkspace: [],
  resolveCurrentVersion: [],
  createOutboundCall: [],
  applyProviderStatus: [],
  createInboundCall: [],
  attachRecording: [],
};

/** Which dialled number resolves to the test workspace. Anything else is not ours. */
let ourNumber = "";
/** Which carrier call id resolves to the test workspace. Anything else is not ours. */
let ourCallId = "";

/**
 * A second tenant, the victim in the cross-tenant tests: its own number, call and secrets.
 * An attacker holding the first workspace's secrets must not be able to reach any of it.
 */
const otherWorkspaceId = "7f3e2d1c-0b9a-4876-9543-210fedcba987";
const otherAgentId = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
let theirNumber = "";
let theirCallId = "";

const telnyxKeys = generateKeyPairSync("ed25519");

/** Every workspace's provider credentials, every carrier's fields together. */
const credentials = {
  authToken: "twilio-auth-token-not-a-secret",
  apiKey: "KEY_test",
  connectionId: "1234567890",
  // The raw 32-byte public key, base64, the format the Telnyx portal shows.
  publicKey: telnyxKeys.publicKey
    .export({ format: "der", type: "spki" })
    .subarray(12)
    .toString("base64"),
  // Exotel.
  accountSid: "voxaitest1",
  apiToken: "exotel-api-token-not-a-secret",
  subdomain: "api.in.exotel.com",
  webhookSecret: "exotel-webhook-secret-not-a-secret",
  // Vonage. No private key: answering and verifying need only the signature secret.
  applicationId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  signatureSecret: "vonage-signature-secret-not-a-secret",
};

/** The other tenant's credentials: every secret differs from the first workspace's. */
const otherCredentials = {
  ...credentials,
  authToken: "other-twilio-auth-token-not-a-secret",
  webhookSecret: "other-exotel-webhook-secret-not-a-secret",
  signatureSecret: "other-vonage-signature-secret-not-a-secret",
};

const unexpected = (name: string) => () => {
  throw new Error(`${name} was not expected in this test.`);
};

/** Which agent a dialled number reaches. Both the webhook intake and call setup ask. */
async function findInboundAgent(dialled: string) {
  seen.findInboundAgent.push(dialled);
  if (dialled === ourNumber) return ok({ workspaceId, agentId });
  if (dialled === theirNumber) {
    return ok({ workspaceId: otherWorkspaceId, agentId: otherAgentId });
  }
  return err(appError("not_found", "Not our number.", { retryable: false }));
}

/** Every workspace's provider credentials, as the stubbed `@voxai/db` stores them. */
async function getCredential(params: { readonly workspaceId: string }) {
  return ok(params.workspaceId === otherWorkspaceId ? otherCredentials : credentials);
}

/** The webhook intake's store, recording what each webhook routed to. */
const webhookStore: WebhookIntakeStore = {
  workspaceForNumber: async (dialled) => {
    const routed = await findInboundAgent(dialled);
    return routed.ok ? ok(routed.value.workspaceId) : routed;
  },
  workspaceForCall: async (params: CallLookupParams) => {
    seen.findCallWorkspace.push(params);
    if (params.providerCallId === ourCallId) return ok(workspaceId);
    if (params.providerCallId === theirCallId) return ok(otherWorkspaceId);
    return err(appError("not_found", "No such call.", { retryable: false }));
  },
  credentialsFor: getCredential,
  applyProviderStatus: async (params: StatusParams) => {
    seen.applyProviderStatus.push(params);
    return err(appError("not_found", "Not in this test.", { retryable: false }));
  },
  attachRecording: async (params: RecordingParams) => {
    seen.attachRecording.push(params);
    return ok({ callId });
  },
};

mock.module("../store/call.js", {
  namedExports: {
    findInboundAgent,
    findCallWorkspace: unexpected("findCallWorkspace"),
    createOutboundCall: async (params: OutboundCallParams) => {
      seen.createOutboundCall.push(params);
      // Reused, so the handler answers without asking a carrier to dial.
      return ok({ callId, reused: true });
    },
    appendTurn: unexpected("appendTurn"),
    // Reached only by a media upgrade whose token verified; no call exists in these tests.
    loadCall: async () => err(appError("not_found", "No such call.", { retryable: false })),
    createInboundCall: async (params: InboundCallParams) => {
      seen.createInboundCall.push(params);
      return ok({ callId });
    },
    attachProviderCallId: unexpected("attachProviderCallId"),
    applyProviderStatus: unexpected("applyProviderStatus"),
    attachRecording: unexpected("attachRecording"),
    recordLiveProviderCallId: unexpected("recordLiveProviderCallId"),
    finaliseCall: unexpected("finaliseCall"),
    failCall: unexpected("failCall"),
    createWebCall: unexpected("createWebCall"),
    recordMediaConnected: unexpected("recordMediaConnected"),
  },
});

mock.module("../store/agent.js", {
  namedExports: {
    resolveCurrentVersion: async (params: VersionParams) => {
      seen.resolveCurrentVersion.push(params);
      return ok(3);
    },
    loadPinnedVersion: async () =>
      ok({ config: { telephonyProvider: "twilio", conversation: { maxDurationSec: 600 } } }),
  },
});

mock.module("@voxai/db", { namedExports: { getCredential } });

const { CallManager } = await import("../calls/manager.js");
const { createCallSetup } = await import("../calls/setup.js");
const { createEngineServer } = await import("./server.js");
const { createEngineClient } = await import("../../../worker/src/clients/engine-client.js");
const { issueMediaToken } = await import("../secrets.js");

const env = {
  NODE_ENV: "test",
  PORT: 0,
  LOG_LEVEL: "error",
  PUBLIC_ENGINE_URL: "https://engine.voxai.test",
  CREDENTIAL_ENCRYPTION_KEY: "test-master-key-material-not-a-secret",
  DRAIN_TIMEOUT_SEC: 1,
  MAX_CONCURRENT_CALLS: 10,
  MAX_WEB_CALLS_PER_WORKSPACE: 2,
  ENGINE_STUB_PROVIDERS: false,
  OUTBOUND_ALLOW_PRIVATE_NETWORKS: false,
} as const;

const calls = new CallManager(env);
const engine = createEngineServer({
  env,
  calls,
  setup: createCallSetup({ env, calls }),
  webhookStore,
});
let baseUrl = "";

before(async () => {
  await new Promise<void>((resolve) => engine.server.listen(0, "127.0.0.1", resolve));
  // SAFETY: a server listening on a TCP host and port reports an `AddressInfo`. The string
  // form is for pipes and the null for a server that is not listening, neither of which
  // applies after the `listen` callback above.
  const address = engine.server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(() => engine.close());

beforeEach(() => {
  seen.findInboundAgent.length = 0;
  seen.findCallWorkspace.length = 0;
  seen.resolveCurrentVersion.length = 0;
  seen.createOutboundCall.length = 0;
  seen.applyProviderStatus.length = 0;
  seen.createInboundCall.length = 0;
  seen.attachRecording.length = 0;
  ourNumber = "";
  ourCallId = "";
  theirNumber = "";
  theirCallId = "";
});

// ------------------------------------------------------------ worker -> engine

test("POST /calls accepts the request the worker's engine client sends", async () => {
  const client = createEngineClient({ baseUrl });

  const placed = await client.placeCall({
    workspaceId,
    agentId,
    toNumber: "+14155550123",
    fromNumber: "+14155550100",
    variables: { name: "Ada" },
    batchId: campaignId,
    idempotencyKey: "campaign-call-key-0001",
  });

  assert.ok(placed.ok, `the engine accepted the worker's request: ${JSON.stringify(placed)}`);
  assert.deepEqual(placed.value, { callId, reused: true });

  assert.deepEqual(seen.resolveCurrentVersion, [{ workspaceId, agentId }]);
  const created = seen.createOutboundCall[0];
  assert.ok(created !== undefined, "the engine created the call row");
  assert.equal(created.workspaceId, workspaceId);
  assert.equal(created.idempotencyKey, "campaign-call-key-0001");
  assert.equal(created.batchId, campaignId, "the campaign link reaches the call row");
});

// ----------------------------------------------------------- carrier webhooks

function postTelnyx(path: string, body: string): Promise<Response> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = sign(
    null,
    Buffer.from(`${timestamp}|${body}`, "utf8"),
    telnyxKeys.privateKey,
  ).toString("base64");
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "telnyx-signature-ed25519": signature,
      "telnyx-timestamp": timestamp,
    },
    body,
  });
}

function postForm(path: string, fields: Readonly<Record<string, string>>): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
}

/**
 * An inbound `call.initiated` event, field for field from Telnyx's example at
 * https://developers.telnyx.com/docs/voice/programmable-voice/receiving-webhooks
 */
const telnyxInboundCall = {
  data: {
    record_type: "event",
    event_type: "call.initiated",
    id: "0ccc7b54-4df3-4bca-a65a-3da1ecc777f0",
    occurred_at: "2018-02-02T22:25:27.521992Z",
    payload: {
      call_control_id: "d14dbcee-880b-11eb-8204-02420a0f7568",
      connection_id: "7267xxxxxxxxxxxxxx",
      call_leg_id: "d14dbcee-880b-11eb-8204-02420a0f7568",
      call_session_id: "428c31b6-abf3-3bc1-b7f4-5013ef9657c1",
      client_state: "aGF2ZSBhIG5pY2UgZGF5ID1d",
      from: "+1-202-555-0133",
      to: "+12025550131",
      direction: "incoming",
      state: "parked",
    },
  },
  meta: { attempt: 1, delivered_to: "http://example.com/webhooks" },
};

/**
 * Records every request to Telnyx's API and answers 200, passing everything else (the test's
 * own requests to the engine) through to the real `fetch`.
 */
function captureTelnyxCommands(t: TestContext): { url: string; body: unknown }[] {
  const realFetch = globalThis.fetch;
  const commands: { url: string; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("https://api.telnyx.com/")) return realFetch(input, init);
    commands.push({ url, body: JSON.parse(z.string().parse(init?.body)) });
    return Response.json({ data: { result: "ok" } });
  });
  return commands;
}

test("a Telnyx inbound call is answered and streamed to the engine by command", async (t) => {
  ourNumber = "+12025550131";
  const commands = captureTelnyxCommands(t);

  const response = await postTelnyx("/webhook/telnyx/incoming", JSON.stringify(telnyxInboundCall));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(seen.findInboundAgent.slice(0, 1), ["+12025550131"]);

  const base = "https://api.telnyx.com/v2/calls/d14dbcee-880b-11eb-8204-02420a0f7568/actions";
  assert.deepEqual(
    commands.map((command) => command.url),
    [`${base}/answer`, `${base}/streaming_start`],
    "the call is answered, then streamed",
  );

  const streamUrl = new URL(
    z.object({ stream_url: z.string() }).parse(commands[1]?.body).stream_url,
  );
  assert.equal(streamUrl.origin, "wss://engine.voxai.test");
  assert.equal(streamUrl.pathname, `/media/${callId}`);
  assert.ok(streamUrl.searchParams.get("token"), "the stream URL carries the media token");
});

test("a Telnyx outbound call.initiated is a status change, not a call to answer", async (t) => {
  ourCallId = "v3:outbound-call-control-id";
  const commands = captureTelnyxCommands(t);
  const initiated = {
    data: {
      ...telnyxInboundCall.data,
      payload: {
        ...telnyxInboundCall.data.payload,
        call_control_id: ourCallId,
        direction: "outgoing",
        state: "bridging",
      },
    },
  };

  const response = await postTelnyx("/webhook/telnyx/status", JSON.stringify(initiated));

  assert.equal(response.status, 200);
  await response.body?.cancel();
  assert.deepEqual(seen.applyProviderStatus, [
    {
      workspaceId,
      providerCallId: ourCallId,
      telephonyProvider: "telnyx",
      status: null,
    },
  ]);
  assert.deepEqual(commands, [], "nothing is answered");
});

test("a Twilio inbound call is answered with TwiML in the response body", async () => {
  ourNumber = "+12025550131";
  const fields = {
    CallSid: "CA0123456789abcdef0123456789abcdef",
    From: "+14155550123",
    To: "+12025550131",
    Direction: "inbound",
  };
  // Twilio's scheme: HMAC-SHA1 over the public URL followed by each field name and value,
  // sorted by name.
  const signed = Object.entries(fields)
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .reduce(
      (text, [name, value]) => text + name + value,
      "https://engine.voxai.test/webhook/twilio/incoming",
    );

  const response = await fetch(`${baseUrl}/webhook/twilio/incoming`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-twilio-signature": createHmac("sha1", credentials.authToken)
        .update(signed)
        .digest("base64"),
    },
    body: new URLSearchParams(fields).toString(),
  });

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /xml/);
  const twiml = await response.text();
  assert.ok(twiml.includes(`/media/${callId}?token=`), "the TwiML streams to this call");
});

test("a Telnyx status event routes by its call control id", async () => {
  const hangup = {
    data: {
      record_type: "event",
      event_type: "call.hangup",
      payload: {
        call_control_id: "v3:outbound-call-control-id",
        from: "+12025550131",
        to: "+14155550123",
        hangup_cause: "normal_clearing",
      },
    },
  };

  const response = await postTelnyx("/webhook/telnyx/status", JSON.stringify(hangup));
  await response.body?.cancel();

  assert.deepEqual(seen.findInboundAgent, [], "the recipient's number is not looked up");
  assert.deepEqual(seen.findCallWorkspace, [
    { providerCallId: "v3:outbound-call-control-id", telephonyProvider: "telnyx" },
  ]);
});

test("a Telnyx hangup reaches the store as the call's outcome", async () => {
  // The raw `call.hangup` matched nothing in the engine's status table, so an unanswered
  // Telnyx call stayed `initiated`. The hangup's cause is the outcome the store receives.
  ourCallId = "v3:outbound-call-control-id";
  const hangup = {
    data: {
      record_type: "event",
      event_type: "call.hangup",
      payload: {
        call_control_id: ourCallId,
        from: "+12025550131",
        to: "+14155550123",
        hangup_cause: "user_busy",
      },
    },
  };

  const response = await postTelnyx("/webhook/telnyx/status", JSON.stringify(hangup));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.deepEqual(seen.applyProviderStatus, [
    {
      workspaceId,
      providerCallId: ourCallId,
      telephonyProvider: "telnyx",
      status: "busy",
    },
  ]);
});

test("a Telnyx recording event stores the URL on the call for the worker to fetch", async () => {
  ourCallId = "v3:outbound-call-control-id";
  const saved = {
    data: {
      event_type: "call.recording.saved",
      payload: {
        call_control_id: ourCallId,
        recording_urls: { mp3: "https://recordings.telnyx.example/abc.mp3" },
        duration_millis: 42_500,
      },
    },
  };

  const response = await postTelnyx("/webhook/telnyx/status", JSON.stringify(saved));
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.deepEqual(seen.attachRecording, [
    {
      workspaceId,
      providerCallId: ourCallId,
      telephonyProvider: "telnyx",
      recordingUrl: "https://recordings.telnyx.example/abc.mp3",
    },
  ]);
});

test("the Plivo transfer endpoint answers with a dial to the requested number", async () => {
  const response = await fetch(`${baseUrl}/telephony/plivo/transfer?to=%2B14155550199&mode=warm`);
  const xml = await response.text();

  assert.equal(response.status, 200);
  assert.match(xml, /<Dial confirmSound="ring"><Number>\+14155550199<\/Number><\/Dial>/);
});

test("the Plivo transfer endpoint refuses a destination that is not a phone number", async () => {
  const response = await fetch(`${baseUrl}/telephony/plivo/transfer?to=sip:evil&mode=cold`);
  await response.body?.cancel();

  assert.equal(response.status, 400);
});

test("a Twilio inbound call still routes by its form-encoded To", async () => {
  const response = await postForm("/webhook/twilio/incoming", {
    CallSid: "CA0123456789abcdef0123456789abcdef",
    From: "+14155550123",
    To: "+12025550131",
    Direction: "inbound",
  });
  await response.body?.cancel();

  assert.deepEqual(seen.findInboundAgent, ["+12025550131"]);
});

test("a Twilio status callback for an outbound call routes by CallSid", async () => {
  // On an outbound call `To` is the person we dialled, not one of our numbers.
  const response = await postForm("/webhook/twilio/status", {
    CallSid: "CA0123456789abcdef0123456789abcdef",
    CallStatus: "completed",
    From: "+12025550131",
    To: "+14155550123",
    Direction: "outbound-api",
  });
  await response.body?.cancel();

  assert.deepEqual(seen.findInboundAgent, [], "the recipient's number is not looked up");
  assert.deepEqual(seen.findCallWorkspace, [
    { providerCallId: "CA0123456789abcdef0123456789abcdef", telephonyProvider: "twilio" },
  ]);
});

test("a Plivo inbound call with a bare To is looked up in E.164", async () => {
  const response = await postForm("/webhook/plivo/incoming", {
    CallUUID: "e4a1b2c3-d4e5-4f60-8a9b-0c1d2e3f4a5b",
    From: "14155550123",
    To: "12025550131",
    Direction: "inbound",
  });
  await response.body?.cancel();

  assert.deepEqual(seen.findInboundAgent, ["+12025550131"]);
});

// --------------------------------------------------------------------- Exotel

const exotelStreamSchema = z.object({ url: z.string() });

test("an Exotel applet lookup is answered with a stream URL carrying the token in its path", async () => {
  ourNumber = "+918030752400";
  // The Voicebot applet's GET, with the secret the user put in the applet URL. Exotel writes
  // numbers in Indian national format.
  const query = new URLSearchParams({
    secret: credentials.webhookSecret,
    CallSid: "b6cfaf1c2e3d4f5a6b7c8d9e0f1a2b3c",
    CallFrom: "09876543210",
    CallTo: "08030752400",
    From: "09876543210",
    To: "08030752400",
    Direction: "incoming",
  });

  const response = await fetch(`${baseUrl}/webhook/exotel/incoming?${query.toString()}`);

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  const stream = new URL(exotelStreamSchema.parse(await response.json()).url);
  assert.equal(stream.origin, "wss://engine.voxai.test");
  const [, media, id, token] = stream.pathname.split("/");
  assert.equal(media, "media");
  assert.equal(id, callId);
  assert.ok(token !== undefined && token.length > 0, "the token is in the path");
  assert.equal(stream.searchParams.get("token"), null, "and not in the query string");
  assert.deepEqual(seen.findInboundAgent.slice(0, 1), ["+918030752400"], "routed in E.164");
});

test("an Exotel request without the webhook secret is refused", async () => {
  ourNumber = "+918030752400";
  const query = new URLSearchParams({
    secret: "guess",
    CallSid: "b6cfaf1c2e3d4f5a6b7c8d9e0f1a2b3c",
    From: "09876543210",
    To: "08030752400",
  });

  const response = await fetch(`${baseUrl}/webhook/exotel/incoming?${query.toString()}`);
  await response.body?.cancel();

  assert.equal(response.status, 403);
});

test("an Exotel JSON status callback routes by CallSid and records the outcome", async () => {
  ourCallId = "b6cfaf1c2e3d4f5a6b7c8d9e0f1a2b3c";
  const response = await fetch(
    `${baseUrl}/webhook/exotel/status?secret=${credentials.webhookSecret}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        CallSid: ourCallId,
        EventType: "terminal",
        Status: "no-answer",
        DateUpdated: "2026-10-13 10:04:05",
        ConversationDuration: 0,
        Direction: "outbound-api",
        To: "+919876543210",
      }),
    },
  );
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.deepEqual(seen.findInboundAgent, [], "the recipient's number is not looked up");
  assert.deepEqual(seen.applyProviderStatus, [
    {
      workspaceId,
      providerCallId: ourCallId,
      telephonyProvider: "exotel",
      status: "no_answer",
      durationSec: 0,
    },
  ]);
});

// --------------------------------------------------------------------- Vonage

/** Signs a body the way Vonage signs its webhooks: HS256 over claims hashing the body. */
function vonageAuthorization(body: string): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const claims = Buffer.from(
    JSON.stringify({
      iat: Math.floor(Date.now() / 1000),
      jti: "c5ba8f24-1a14-4c10-bfdf-3fbe8ce511b5",
      iss: "Vonage",
      payload_hash: createHash("sha256").update(body).digest("hex"),
      api_key: "a1b2c3d4",
      application_id: credentials.applicationId,
    }),
  ).toString("base64url");
  const signature = createHmac("sha256", credentials.signatureSecret)
    .update(`${header}.${claims}`)
    .digest("base64url");
  return `Bearer ${header}.${claims}.${signature}`;
}

function postVonage(path: string, body: string, signed = true): Promise<Response> {
  const headers = signed
    ? { "content-type": "application/json", authorization: vonageAuthorization(body) }
    : { "content-type": "application/json" };
  return fetch(`${baseUrl}${path}`, { method: "POST", headers, body });
}

const vonageNccoSchema = z.array(
  z.object({
    action: z.literal("connect"),
    endpoint: z.array(
      z.object({
        type: z.literal("websocket"),
        uri: z.string(),
        "content-type": z.string(),
        headers: z.record(z.string(), z.string()),
      }),
    ),
  }),
);

test("a Vonage inbound call is answered with an NCCO connecting it to the engine", async () => {
  ourNumber = "+447700900000";
  const answer = JSON.stringify({
    to: "447700900000",
    from: "447700900001",
    uuid: "aaaaaaaa-0000-4000-8000-000000000001",
    conversation_uuid: "CON-aaaaaaaa",
  });

  const response = await postVonage("/webhook/vonage/incoming", answer);

  assert.equal(response.status, 200);
  const endpoint = vonageNccoSchema.parse(await response.json())[0]?.endpoint[0];
  assert.ok(endpoint !== undefined);
  assert.equal(endpoint["content-type"], "audio/l16;rate=16000");
  assert.equal(endpoint.headers["uuid"], "aaaaaaaa-0000-4000-8000-000000000001");
  const stream = new URL(endpoint.uri);
  assert.equal(stream.pathname, `/media/${callId}`);
  assert.ok(stream.searchParams.get("token"), "the stream URL carries the media token");
  assert.deepEqual(seen.findInboundAgent.slice(0, 1), ["+447700900000"], "routed in E.164");
});

test("a Vonage event routes by uuid and records the status", async () => {
  ourCallId = "63f61863-4a51-4f6b-86e1-46edebcf9356";
  const event = JSON.stringify({
    from: "447700900001",
    to: "447700900000",
    uuid: ourCallId,
    conversation_uuid: "CON-f972836a",
    status: "completed",
    direction: "outbound",
    duration: "42",
    timestamp: "2026-10-13T10:00:42.000Z",
  });

  const response = await postVonage("/webhook/vonage/status", event);
  await response.body?.cancel();

  assert.equal(response.status, 200);
  assert.deepEqual(seen.findCallWorkspace, [
    { providerCallId: ourCallId, telephonyProvider: "vonage" },
  ]);
  assert.deepEqual(seen.applyProviderStatus, [
    {
      workspaceId,
      providerCallId: ourCallId,
      telephonyProvider: "vonage",
      status: "completed",
      durationSec: 42,
    },
  ]);
});

test("an unsigned Vonage event is refused before it changes anything", async () => {
  ourCallId = "63f61863-4a51-4f6b-86e1-46edebcf9356";
  const event = JSON.stringify({ uuid: ourCallId, status: "completed" });

  const response = await postVonage("/webhook/vonage/status", event, false);
  await response.body?.cancel();

  assert.equal(response.status, 403);
  assert.deepEqual(seen.applyProviderStatus, []);
});

// ------------------------------------------------------------ cross-tenant
//
// Each test holds the first workspace's secrets and tries to act on the second workspace by
// making the pre-verification routing and the adapter's verified parse read different fields.

test("cross-tenant: an Exotel lookup routed by `to` cannot answer for a different `CallTo`", async () => {
  ourNumber = "+918030752400";
  theirNumber = "+918030752499";
  const query = new URLSearchParams({
    secret: credentials.webhookSecret,
    to: ourNumber,
    CallTo: theirNumber,
    CallSid: "x",
    From: "+919876543210",
  });

  const response = await fetch(`${baseUrl}/webhook/exotel/incoming?${query.toString()}`);
  await response.body?.cancel();

  assert.equal(response.status, 403);
  assert.deepEqual(seen.createInboundCall, [], "no call is created in either workspace");
});

test("cross-tenant: a Vonage answer cannot route by `To` and answer for `to`", async () => {
  ourNumber = "+447700900000";
  theirNumber = "+447700900099";
  const answer = JSON.stringify({
    To: "447700900000",
    to: "447700900099",
    from: "447700900001",
    uuid: "aaaaaaaa-0000-4000-8000-000000000002",
  });

  const response = await postVonage("/webhook/vonage/incoming", answer);
  await response.body?.cancel();

  assert.equal(response.status, 403);
  assert.deepEqual(seen.createInboundCall, []);
});

test("cross-tenant: Vonage JSON sent as text/plain cannot smuggle a form-encoded `to`", async () => {
  ourNumber = "+447700900000";
  theirNumber = "+447700900099";
  // Read as a form by the routing, this has a `to` of the first workspace's number; read as
  // JSON by the adapter, its `to` is the second workspace's.
  const body = '{"to":"447700900099","x":"&to=447700900000&","from":"447700900001","uuid":"u-3"}';

  const response = await fetch(`${baseUrl}/webhook/vonage/incoming`, {
    method: "POST",
    headers: { "content-type": "text/plain", authorization: vonageAuthorization(body) },
    body,
  });
  await response.body?.cancel();

  assert.equal(response.status, 403);
  assert.deepEqual(seen.createInboundCall, []);
});

test("cross-tenant: a Vonage status routed by CallSid cannot update another call's uuid", async () => {
  ourCallId = "CA-our-call";
  theirCallId = "their-call-uuid";
  const event = JSON.stringify({
    CallSid: ourCallId,
    uuid: theirCallId,
    status: "completed",
    duration: "999",
    recording_url: "https://attacker.example/recording.mp3",
  });

  const response = await postVonage("/webhook/vonage/status", event);
  await response.body?.cancel();

  assert.equal(response.status, 403);
  assert.deepEqual(seen.applyProviderStatus, [], "the other workspace's call is untouched");
});

test("cross-tenant: another workspace's Exotel secret does not verify for this workspace's number", async () => {
  ourNumber = "+918030752400";
  const query = new URLSearchParams({
    secret: otherCredentials.webhookSecret,
    To: ourNumber,
    CallSid: "x",
    From: "+919876543210",
  });

  const response = await fetch(`${baseUrl}/webhook/exotel/incoming?${query.toString()}`);
  await response.body?.cancel();

  assert.equal(response.status, 403, "the other workspace's secret does not verify here");
  assert.deepEqual(seen.createInboundCall, []);
});

// ---------------------------------------------------------------- media token

/** The status an upgrade request is refused with. */
function upgradeStatus(path: string): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const upgrade = httpRequest(`${baseUrl}${path}`, {
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
      },
    });
    upgrade.on("response", (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    upgrade.on("error", reject);
    upgrade.end();
  });
}

test("a media token in the last path segment is verified like one in the query string", async () => {
  const token = issueMediaToken({ masterKey: env.CREDENTIAL_ENCRYPTION_KEY, callId });

  // Past the token check to the call lookup, which finds nothing in this test.
  assert.equal(await upgradeStatus(`/media/${callId}/${token}`), 404);
  assert.equal(await upgradeStatus(`/media/${callId}?token=${token}`), 404);
  // A forged token stops at the check.
  assert.equal(await upgradeStatus(`/media/${callId}/forged-token`), 403);
});
