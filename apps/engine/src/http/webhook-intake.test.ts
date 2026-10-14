import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { appError, audioProfileFor, err, ok, type CallStatus, type Result } from "@voxai/core";
import type {
  Credentials,
  TelephonyAdapter,
  TelephonyWebhook,
  WebhookRouting,
} from "@voxai/providers";
import type { applyProviderStatus, attachRecording } from "../store/call.js";
import { receiveWebhook, type WebhookIntakeStore } from "./webhook-intake.js";

/**
 * The webhook intake against a fake adapter and a fake store.
 *
 * Every carrier-specific decision is the adapter's, so a fake one whose routing, parse and
 * status mapping each test sets is enough to drive every branch: which lookup runs, what is
 * refused and with which code, and what reaches the store. The per-carrier reading of real
 * wire formats is tested beside each adapter.
 */

type StatusParams = Parameters<typeof applyProviderStatus>[0];
type RecordingParams = Parameters<typeof attachRecording>[0];

const workspaceId = "0b9d5a4e-2d0f-4b8e-9a51-6f1f0c3e8a11";
const otherWorkspaceId = "7f3e2d1c-0b9a-4876-9543-210fedcba987";
const ourNumber = "+12025550131";
const ourCallId = "CA-our-call";
const credentials: Credentials = { authToken: "fake-auth-token-not-a-secret" };

// ------------------------------------------------------------------ the fakes

/** What the fake adapter answers, set per test. */
let routing: WebhookRouting | null = null;
let parsed: Result<TelephonyWebhook> = err(
  appError("internal", "No parse result was set.", { retryable: false }),
);
let mapped: CallStatus | null = null;
let parseCalls = 0;

const notExpected = () => {
  throw new Error("not expected");
};

const adapter: TelephonyAdapter = {
  providerId: "fake",
  audio: audioProfileFor("twilio"),
  placeCall: notExpected,
  endCall: notExpected,
  transferCall: notExpected,
  parseWebhook: () => {
    parseCalls += 1;
    return parsed;
  },
  routeWebhook: () => routing,
  callStatus: () => mapped,
  authorizeRecording: notExpected,
  answerIncoming: notExpected,
  attachMediaSocket: notExpected,
};

/** What the fake store answers and was asked. */
let credentialsResult: Result<Credentials> = ok(credentials);
let statusResult: Awaited<ReturnType<typeof applyProviderStatus>> = ok({
  callId: "call-1",
  status: "completed",
});
type SeenCalls = {
  readonly workspaceForNumber: string[];
  readonly workspaceForCall: { providerCallId: string; telephonyProvider: string }[];
  readonly credentialsFor: { workspaceId: string; provider: string }[];
  readonly applyProviderStatus: StatusParams[];
  readonly attachRecording: RecordingParams[];
};
const seen: SeenCalls = {
  workspaceForNumber: [],
  workspaceForCall: [],
  credentialsFor: [],
  applyProviderStatus: [],
  attachRecording: [],
};

const notFound = <Value>(): Result<Value> =>
  err(appError("not_found", "Not ours.", { retryable: false }));

const store: WebhookIntakeStore = {
  workspaceForNumber: async (dialled) => {
    seen.workspaceForNumber.push(dialled);
    return dialled === ourNumber ? ok(workspaceId) : notFound();
  },
  workspaceForCall: async (params) => {
    seen.workspaceForCall.push(params);
    return params.providerCallId === ourCallId ? ok(workspaceId) : notFound();
  },
  credentialsFor: async (params) => {
    seen.credentialsFor.push(params);
    return credentialsResult;
  },
  applyProviderStatus: async (params) => {
    seen.applyProviderStatus.push(params);
    return statusResult;
  },
  attachRecording: async (params) => {
    seen.attachRecording.push(params);
    return ok({ callId: "call-1" });
  },
};

beforeEach(() => {
  routing = null;
  parsed = err(appError("internal", "No parse result was set.", { retryable: false }));
  mapped = null;
  parseCalls = 0;
  credentialsResult = ok(credentials);
  statusResult = ok({ callId: "call-1", status: "completed" });
  seen.workspaceForNumber.length = 0;
  seen.workspaceForCall.length = 0;
  seen.credentialsFor.length = 0;
  seen.applyProviderStatus.length = 0;
  seen.attachRecording.length = 0;
});

function receive(endpoint: "incoming" | "status") {
  return receiveWebhook({
    adapter,
    endpoint,
    rawBody: "body",
    headers: {},
    url: `https://engine.voxai.test/webhook/fake/${endpoint}`,
    store,
  });
}

const incomingCall = {
  type: "incoming_call",
  providerCallId: "CA-inbound",
  from: "+14155550123",
  to: ourNumber,
} as const;

// ------------------------------------------------------------------ the tests

test("intake: a webhook with no routing key is invalid input, and nothing is looked up", async () => {
  const result = await receive("status");

  assert.ok(!result.ok);
  assert.equal(result.error.code, "invalid_input");
  assert.equal(result.error.message, "This webhook does not identify a call or a number.");
  assert.deepEqual(seen.workspaceForNumber, []);
  assert.deepEqual(seen.workspaceForCall, []);
  assert.deepEqual(seen.credentialsFor, []);
});

test("intake: an unknown number, an unknown call and a failed credential read look the same", async () => {
  const cases: { readonly name: string; readonly setUp: () => void }[] = [
    { name: "unknown number", setUp: () => (routing = { kind: "number", dialled: "+1999" }) },
    {
      name: "unknown call id",
      setUp: () => (routing = { kind: "call", providerCallId: "CA-not-ours" }),
    },
    {
      name: "credential read fails",
      setUp: () => {
        routing = { kind: "call", providerCallId: ourCallId };
        credentialsResult = err(
          appError("credential_missing", "No key stored.", { retryable: false }),
        );
      },
    },
  ];

  for (const { name, setUp } of cases) {
    setUp();
    const result = await receive("status");
    assert.ok(!result.ok, name);
    assert.equal(result.error.code, "forbidden", name);
    assert.equal(result.error.message, "This webhook could not be verified.", name);
  }
  assert.equal(parseCalls, 0, "nothing is parsed without credentials");
  assert.deepEqual(seen.workspaceForCall[0], {
    providerCallId: "CA-not-ours",
    telephonyProvider: "fake",
  });
});

test("intake: a parse error is returned unchanged", async () => {
  routing = { kind: "call", providerCallId: ourCallId };
  parsed = err(appError("forbidden", "The fake signature does not match.", { retryable: false }));

  const result = await receive("status");

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
  assert.equal(result.error.message, "The fake signature does not match.");
  assert.deepEqual(seen.credentialsFor, [{ workspaceId, provider: "fake" }]);
});

test("intake: a verified incoming call for a different number than routed is refused", async () => {
  routing = { kind: "number", dialled: ourNumber };
  parsed = ok({ ...incomingCall, to: "+12025550199" });

  const result = await receive("incoming");

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
  assert.equal(result.error.message, "This webhook could not be verified.");
});

test("intake: a verified status for a different call than routed changes nothing", async () => {
  routing = { kind: "call", providerCallId: ourCallId };
  parsed = ok({ type: "status", providerCallId: "their-call", providerStatus: "completed" });
  mapped = "completed";

  const result = await receive("status");

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
  assert.equal(result.error.message, "This webhook could not be verified.");
  assert.deepEqual(seen.applyProviderStatus, []);
});

test("intake: an incoming call on the status endpoint is invalid input", async () => {
  routing = { kind: "number", dialled: ourNumber };
  parsed = ok(incomingCall);

  const result = await receive("status");

  assert.ok(!result.ok);
  assert.equal(result.error.code, "invalid_input");
  assert.equal(result.error.message, "This looks like an incoming call on the status endpoint.");
});

test("intake: an incoming call is handed back with the verifying workspace and its credentials", async () => {
  routing = { kind: "number", dialled: ourNumber };
  parsed = ok(incomingCall);

  const result = await receive("incoming");

  assert.ok(result.ok);
  assert.deepEqual(result.value, {
    kind: "answer_incoming",
    workspaceId,
    credentials,
    event: incomingCall,
  });
  assert.deepEqual(seen.workspaceForNumber, [ourNumber]);
});

test("intake: a status reaches the store mapped by the adapter, without absent fields", async () => {
  routing = { kind: "call", providerCallId: ourCallId };
  parsed = ok({ type: "status", providerCallId: ourCallId, providerStatus: "no-answer" });
  mapped = "no_answer";

  const result = await receive("status");

  assert.ok(result.ok);
  assert.deepEqual(result.value, { kind: "acknowledged" });
  assert.deepEqual(seen.applyProviderStatus, [
    { workspaceId, providerCallId: ourCallId, telephonyProvider: "fake", status: "no_answer" },
  ]);
  const [update] = seen.applyProviderStatus;
  assert.ok(update !== undefined);
  assert.equal("durationSec" in update, false, "no duration key, not an undefined one");
  assert.equal("recordingUrl" in update, false, "no recording key, not an undefined one");
});

test("intake: a status's duration and recording reach the store when present", async () => {
  routing = { kind: "call", providerCallId: ourCallId };
  parsed = ok({
    type: "status",
    providerCallId: ourCallId,
    providerStatus: "completed",
    durationSec: 42,
    recordingUrl: "https://carrier.example/recording.mp3",
  });
  mapped = "completed";

  await receive("status");

  assert.deepEqual(seen.applyProviderStatus, [
    {
      workspaceId,
      providerCallId: ourCallId,
      telephonyProvider: "fake",
      status: "completed",
      durationSec: 42,
      recordingUrl: "https://carrier.example/recording.mp3",
    },
  ]);
});

test("intake: a status the store does not match is still acknowledged", async () => {
  routing = { kind: "call", providerCallId: ourCallId };
  parsed = ok({ type: "status", providerCallId: ourCallId, providerStatus: "machine" });
  statusResult = err(appError("not_found", "No such call.", { retryable: false }));

  const result = await receive("status");

  assert.ok(result.ok);
  assert.deepEqual(result.value, { kind: "acknowledged" });
  assert.equal(seen.applyProviderStatus[0]?.status, null);
});

test("intake: a recording is attached to the call and acknowledged", async () => {
  routing = { kind: "call", providerCallId: ourCallId };
  parsed = ok({
    type: "recording_ready",
    providerCallId: ourCallId,
    recordingUrl: "https://carrier.example/recording.mp3",
  });

  const result = await receive("status");

  assert.ok(result.ok);
  assert.deepEqual(result.value, { kind: "acknowledged" });
  assert.deepEqual(seen.attachRecording, [
    {
      workspaceId,
      providerCallId: ourCallId,
      telephonyProvider: "fake",
      recordingUrl: "https://carrier.example/recording.mp3",
    },
  ]);
});

test("intake: a status on the incoming endpoint is scoped to the workspace its number routed to", async () => {
  routing = { kind: "number", dialled: ourNumber };
  parsed = ok({ type: "status", providerCallId: "CA-any", providerStatus: "ringing" });
  mapped = "ringing";

  const result = await receive("incoming");

  assert.ok(result.ok);
  assert.deepEqual(result.value, { kind: "acknowledged" });
  assert.deepEqual(seen.applyProviderStatus, [
    { workspaceId, providerCallId: "CA-any", telephonyProvider: "fake", status: "ringing" },
  ]);
  assert.notEqual(seen.applyProviderStatus[0]?.workspaceId, otherWorkspaceId);
});
