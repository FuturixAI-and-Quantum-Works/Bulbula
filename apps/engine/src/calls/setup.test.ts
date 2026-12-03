import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import {
  agentConfigSchema,
  appError,
  defaultAgentConfig,
  err,
  ok,
  type AppError,
  type CallStatus,
  type Result,
} from "@voxai/core";
import {
  matchMediaStreamPath,
  telephonyFor,
  type MediaSession,
  type TelephonyAdapter,
} from "@voxai/providers";
import type {
  attachProviderCallId,
  CallRow,
  createInboundCall,
  createOutboundCall,
  createWebCall,
} from "../store/call.js";

/**
 * Call setup against fakes of its own adapters: the call and agent stores and the credential
 * store are module mocks, the telephony adapter and the call manager are injected. Each test
 * checks what setup decided and which writes it made, or did not make.
 */

const workspaceId = "0b9d5a4e-2d0f-4b8e-9a51-6f1f0c3e8a11";
const otherWorkspaceId = "7f3e2d1c-0b9a-4876-9543-210fedcba987";
const agentId = "6a2f3e1c-8b4d-4c7a-9e2b-1d3f5a7c9e0b";
const callId = "9e8d7c6b-5a49-4382-a716-f5e4d3c2b1a0";
const webAppOrigin = "https://app.voxai.test";

type WebCallParams = Parameters<typeof createWebCall>[0];
type OutboundCallParams = Parameters<typeof createOutboundCall>[0];
type InboundCallParams = Parameters<typeof createInboundCall>[0];
type ProviderCallIdParams = Parameters<typeof attachProviderCallId>[0];
type PlaceCallParams = Parameters<TelephonyAdapter["placeCall"]>[0];
type AnswerParams = Parameters<TelephonyAdapter["answerIncoming"]>[0];
type AttachParams = Parameters<TelephonyAdapter["attachMediaSocket"]>[0];

/** What each fake was asked, in order. */
type SeenCalls = {
  resolveCurrentVersion: number;
  readonly webCalls: WebCallParams[];
  readonly outboundCalls: OutboundCallParams[];
  readonly inboundCalls: InboundCallParams[];
  readonly providerCallIds: ProviderCallIdParams[];
  readonly loadCall: string[];
  readonly placed: PlaceCallParams[];
  readonly answered: AnswerParams[];
  readonly attached: AttachParams[];
};

const seen: SeenCalls = {
  resolveCurrentVersion: 0,
  webCalls: [],
  outboundCalls: [],
  inboundCalls: [],
  providerCallIds: [],
  loadCall: [],
  placed: [],
  answered: [],
  attached: [],
};

let admission: Result<void>;
const liveIds = new Set<string>();
let adapterAvailable: boolean;
let hasCredentials: boolean;
let webCallResult: Result<{ readonly callId: string }>;
let outboundReused: boolean;
/** The workspace's number on the agent's carrier, or null when it has none. */
let defaultFromNumber: string | null;
let placeResult: Result<{ readonly providerCallId: string }>;
let numberWorkspace: string;
let callRow: Result<CallRow>;

function row(
  status: CallStatus,
  direction: CallRow["direction"],
  telephonyProvider = "twilio",
): CallRow {
  return {
    id: callId,
    workspaceId,
    agentId,
    agentVersion: 3,
    status,
    direction,
    telephonyProvider,
    providerCallId: null,
    fromNumber: null,
    toNumber: null,
    variables: {},
    startedAt: null,
    batchId: null,
  };
}

mock.module("../store/call.js", {
  namedExports: {
    createWebCall: async (params: WebCallParams) => {
      seen.webCalls.push(params);
      return webCallResult;
    },
    createOutboundCall: async (params: OutboundCallParams) => {
      seen.outboundCalls.push(params);
      return ok({ callId, reused: outboundReused });
    },
    createInboundCall: async (params: InboundCallParams) => {
      seen.inboundCalls.push(params);
      return ok({ callId });
    },
    attachProviderCallId: async (params: ProviderCallIdParams) => {
      seen.providerCallIds.push(params);
      return ok(undefined);
    },
    findInboundAgent: async () => ok({ workspaceId: numberWorkspace, agentId }),
    findDefaultFromNumber: async () => defaultFromNumber,
    loadCall: async (id: string) => {
      seen.loadCall.push(id);
      return callRow;
    },
  },
});

mock.module("../store/agent.js", {
  namedExports: {
    resolveCurrentVersion: async () => {
      seen.resolveCurrentVersion += 1;
      return ok(3);
    },
    loadPinnedVersion: async () =>
      ok({
        config: agentConfigSchema.parse({
          ...defaultAgentConfig,
          synthesizer: { ...defaultAgentConfig.synthesizer, voiceId: "voice-1" },
        }),
        systemPrompt: "You are a test agent.",
        localizedPrompts: {},
        tools: [],
      }),
  },
});

mock.module("@voxai/db", {
  namedExports: {
    getCredential: async (params: { readonly provider: string }) =>
      hasCredentials
        ? ok({ apiKey: "not-a-real-key", authToken: "not-a-real-token" })
        : err(
            appError(
              "credential_missing",
              `This workspace has no ${params.provider} credentials. Add them on the Connections page.`,
              { retryable: false },
            ),
          ),
  },
});

const { createCallSetup } = await import("./setup.js");
const { readEnv } = await import("../env.js");
const { issueMediaToken, verifyMediaToken } = await import("../secrets.js");

const media: MediaSession = {
  events: (async function* () {})(),
  writeAudio: async () => {},
  clear: async () => {},
  mark: async () => {},
  hangup: async () => {},
  close: async () => {},
};

const twilio = telephonyFor("twilio");
assert.ok(twilio !== undefined);

/** Twilio's adapter with every operation setup performs recorded instead of sent. */
const fakeAdapter: TelephonyAdapter = {
  ...twilio,
  placeCall: async (params) => {
    seen.placed.push(params);
    return placeResult;
  },
  answerIncoming: async (params) => {
    seen.answered.push(params);
    return ok({ kind: "acknowledge" });
  },
  attachMediaSocket: (params) => {
    seen.attached.push(params);
    return media;
  },
};

const baseEnv = {
  NODE_ENV: "test",
  LOG_LEVEL: "error",
  PUBLIC_ENGINE_URL: "https://engine.voxai.test",
  CREDENTIAL_ENCRYPTION_KEY: "test-master-key-material-not-a-secret",
};
const env = readEnv({ ...baseEnv, WEB_APP_ORIGIN: webAppOrigin });

function setupFor(source: typeof env) {
  return createCallSetup({
    env: source,
    calls: { admits: () => admission, has: (id) => liveIds.has(id) },
    telephony: () => (adapterAvailable ? fakeAdapter : undefined),
  });
}

const setup = setupFor(env);
const setupWithoutOrigin = setupFor(readEnv(baseEnv));

beforeEach(() => {
  seen.resolveCurrentVersion = 0;
  for (const list of [
    seen.webCalls,
    seen.outboundCalls,
    seen.inboundCalls,
    seen.providerCallIds,
    seen.loadCall,
    seen.placed,
    seen.answered,
    seen.attached,
  ]) {
    list.length = 0;
  }
  admission = ok(undefined);
  liveIds.clear();
  adapterAvailable = true;
  hasCredentials = true;
  webCallResult = ok({ callId });
  outboundReused = false;
  defaultFromNumber = null;
  placeResult = ok({ providerCallId: "CA-live-call" });
  numberWorkspace = workspaceId;
  callRow = ok(row("queued", "outbound"));
});

function errorOf<T>(result: Result<T>): AppError {
  assert.ok(!result.ok, `expected an error, got ${JSON.stringify(result)}`);
  return result.error;
}

const draining = err(
  appError("invalid_state", "This engine instance is shutting down.", { retryable: true }),
);

// ------------------------------------------------------------- createWebCall

test("createWebCall refuses while WEB_APP_ORIGIN is unset, before creating a call", async () => {
  const result = await setupWithoutOrigin.createWebCall({ workspaceId, agentId });

  assert.deepEqual(
    { code: errorOf(result).code, message: errorOf(result).message },
    {
      code: "invalid_state",
      message: "Browser test calls need WEB_APP_ORIGIN set on the engine.",
    },
  );
  assert.deepEqual(seen.webCalls, [], "no call is created");
});

test("createWebCall refuses while the instance is not admitting calls", async () => {
  admission = draining;
  const result = await setup.createWebCall({ workspaceId, agentId });

  assert.equal(errorOf(result).code, "invalid_state");
  assert.equal(seen.resolveCurrentVersion, 0);
  assert.deepEqual(seen.webCalls, []);
});

test("createWebCall names the provider whose key is missing, before creating a call", async () => {
  hasCredentials = false;
  const result = await setup.createWebCall({ workspaceId, agentId });

  const error = errorOf(result);
  assert.equal(error.code, "credential_missing");
  assert.match(error.message, /deepgram/);
  assert.deepEqual(seen.webCalls, []);
});

test("createWebCall passes the store's test call limit through unchanged", async () => {
  const limited = appError("rate_limited", "2 test calls are already running in this workspace.", {
    retryable: true,
  });
  webCallResult = err(limited);

  const result = await setup.createWebCall({ workspaceId, agentId });

  assert.equal(errorOf(result), limited);
});

test("createWebCall answers with a media URL that works for one minute", async () => {
  const sentAt = Date.now();
  const result = await setup.createWebCall({ workspaceId, agentId });
  const answeredAt = Date.now();

  assert.ok(result.ok);
  assert.equal(result.value.callId, callId);
  assert.ok(
    result.value.expiresAt >= sentAt + 60_000 && result.value.expiresAt <= answeredAt + 60_000,
  );

  const mediaUrl = new URL(result.value.mediaUrl);
  assert.equal(mediaUrl.origin, "wss://engine.voxai.test");
  const route = matchMediaStreamPath(mediaUrl.pathname);
  assert.equal(route?.callId, callId);
  const token = route?.pathToken ?? "";
  const masterKey = env.CREDENTIAL_ENCRYPTION_KEY;
  assert.ok(verifyMediaToken({ masterKey, callId, token, now: result.value.expiresAt }).ok);
  assert.equal(
    verifyMediaToken({ masterKey, callId, token, now: result.value.expiresAt + 1 }).ok,
    false,
  );

  const [created] = seen.webCalls;
  assert.equal(created?.workspaceId, workspaceId);
  assert.equal(created?.agentId, agentId);
  assert.equal(created?.limit, 2);
  assert.equal(created?.agentVersion, 3, "the agent's current version is pinned");
  assert.ok(
    created !== undefined && created.staleBefore.getTime() <= answeredAt - 60_000,
    "only calls whose URL has expired count as abandoned",
  );
});

// ------------------------------------------------------------- placeOutbound

const outboundRequest = {
  workspaceId,
  agentId,
  toNumber: "+14155550123",
  fromNumber: "+14155550100",
  variables: { name: "Ada" },
};

test("placeOutbound refuses while the instance is not admitting calls, touching nothing", async () => {
  admission = draining;
  const result = await setup.placeOutbound(outboundRequest);

  assert.equal(errorOf(result), draining.error);
  assert.equal(seen.resolveCurrentVersion, 0);
  assert.deepEqual(seen.outboundCalls, []);
  assert.deepEqual(seen.placed, []);
});

test("placeOutbound with no fromNumber and no number on the agent's carrier refuses, before creating a call", async () => {
  const result = await setup.placeOutbound({
    workspaceId,
    agentId,
    toNumber: outboundRequest.toNumber,
    variables: {},
  });

  assert.equal(errorOf(result).code, "invalid_input");
  assert.match(errorOf(result).message, /Import one on the Phone numbers page/);
  assert.deepEqual(seen.outboundCalls, []);
});

test("placeOutbound with no fromNumber dials from the agent's own number", async () => {
  // The live call that needed this: a test call placed by hand was refused for want of a
  // number the workspace plainly had.
  defaultFromNumber = "+918011112222";
  const result = await setup.placeOutbound({
    workspaceId,
    agentId,
    toNumber: outboundRequest.toNumber,
    variables: {},
  });

  assert.equal(result.ok, true);
  assert.equal(seen.outboundCalls[0]?.fromNumber, "+918011112222");
  assert.equal(seen.placed[0]?.from, "+918011112222");
});

test("placeOutbound refuses an agent whose carrier has no adapter, before creating a call", async () => {
  adapterAvailable = false;
  const result = await setup.placeOutbound(outboundRequest);

  assert.equal(errorOf(result).code, "invalid_state");
  assert.deepEqual(seen.outboundCalls, []);
});

test("placeOutbound answers a reused idempotency key with the original call, dialling no one", async () => {
  outboundReused = true;
  const result = await setup.placeOutbound({
    ...outboundRequest,
    idempotencyKey: "campaign-call-key-0001",
  });

  assert.deepEqual(result, ok({ callId, reused: true }));
  assert.deepEqual(seen.placed, []);
  assert.deepEqual(seen.providerCallIds, []);
});

test("placeOutbound creates the call, dials it, and stores the carrier's call id", async () => {
  const batchId = "c3d1b2a4-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
  const result = await setup.placeOutbound({
    ...outboundRequest,
    idempotencyKey: "campaign-call-key-0001",
    batchId,
  });

  assert.deepEqual(result, ok({ callId, reused: false }));
  const [created] = seen.outboundCalls;
  assert.equal(created?.idempotencyKey, "campaign-call-key-0001");
  assert.equal(created?.batchId, batchId, "the campaign link reaches the call row");
  assert.equal(created?.agentVersion, 3);

  const [placed] = seen.placed;
  assert.equal(placed?.to, outboundRequest.toNumber);
  assert.equal(placed?.from, outboundRequest.fromNumber);
  const route = matchMediaStreamPath(new URL(placed?.streamUrl ?? "").pathname);
  assert.equal(route?.callId, callId);
  // In the path: Twilio drops a stream URL's query string, so a token there never arrives.
  const token = route?.pathToken ?? "";
  assert.ok(verifyMediaToken({ masterKey: env.CREDENTIAL_ENCRYPTION_KEY, callId, token }).ok);

  assert.deepEqual(seen.providerCallIds, [{ callId, workspaceId, providerCallId: "CA-live-call" }]);
});

test("placeOutbound reports a carrier's refusal and stores no carrier call id", async () => {
  const refused = appError("telephony_error", "The carrier refused the call.", {
    retryable: true,
  });
  placeResult = err(refused);

  const result = await setup.placeOutbound(outboundRequest);

  assert.equal(errorOf(result), refused);
  assert.deepEqual(seen.providerCallIds, []);
});

// ------------------------------------------------------------- answerInbound

const inbound = {
  provider: "twilio",
  providerCallId: "CA0123456789abcdef0123456789abcdef",
  from: "+14155550123",
  to: "+12025550131",
  workspaceId,
  credentials: { authToken: "not-a-real-token" },
};

test("answerInbound refuses a number in another workspace than the one that verified", async () => {
  numberWorkspace = otherWorkspaceId;
  const result = await setup.answerInbound(inbound);

  const error = errorOf(result);
  assert.equal(error.code, "forbidden");
  assert.equal(error.message, "This webhook could not be verified.");
  assert.deepEqual(seen.inboundCalls, [], "no call is created in either workspace");
});

test("answerInbound refuses a carrier with no adapter, before creating a call", async () => {
  adapterAvailable = false;
  const result = await setup.answerInbound(inbound);

  assert.equal(errorOf(result).code, "not_found");
  assert.deepEqual(seen.inboundCalls, []);
});

test("answerInbound creates the call and points the carrier's stream at it", async () => {
  const result = await setup.answerInbound(inbound);

  assert.deepEqual(result, ok({ kind: "acknowledge" }));
  const [created] = seen.inboundCalls;
  assert.equal(created?.workspaceId, workspaceId);
  assert.equal(created?.agentVersion, 3);
  assert.equal(created?.providerCallId, inbound.providerCallId);

  const [answer] = seen.answered;
  assert.ok(answer !== undefined);
  assert.equal(answer.providerCallId, inbound.providerCallId);
  assert.deepEqual(answer.customParameters, { callId });
  assert.deepEqual(answer.credentials, inbound.credentials);
  const route = matchMediaStreamPath(new URL(answer.streamUrl).pathname);
  assert.equal(route?.callId, callId);
  const token = route?.pathToken ?? "";
  assert.ok(verifyMediaToken({ masterKey: env.CREDENTIAL_ENCRYPTION_KEY, callId, token }).ok);
});

// ---------------------------------------------------------------- admitMedia

const validToken = () => issueMediaToken({ masterKey: env.CREDENTIAL_ENCRYPTION_KEY, callId });

function admit(token: string | null, origin?: string) {
  return setup.admitMedia({ callId, token, origin });
}

test("admitMedia refuses a stream with no token", async () => {
  assert.deepEqual(await admit(null), { kind: "refused", reason: "no_token" });
});

test("admitMedia refuses a forged token without loading the call", async () => {
  assert.deepEqual(await admit("forged-token"), { kind: "refused", reason: "bad_token" });
  assert.deepEqual(seen.loadCall, [], "the call is not looked up for an unverified token");
});

test("admitMedia refuses while the instance is not admitting calls", async () => {
  admission = draining;
  assert.deepEqual(await admit(validToken()), { kind: "refused", reason: "unavailable" });
});

test("admitMedia refuses a second stream for a live call", async () => {
  liveIds.add(callId);
  assert.deepEqual(await admit(validToken()), { kind: "refused", reason: "already_live" });
  assert.deepEqual(seen.loadCall, []);
});

test("admitMedia refuses a call that does not exist", async () => {
  callRow = err(appError("not_found", "No such call.", { retryable: false }));
  assert.deepEqual(await admit(validToken()), { kind: "refused", reason: "no_such_call" });
});

test("admitMedia refuses a call that has ended, whatever its token", async () => {
  callRow = ok(row("completed", "inbound"));
  assert.deepEqual(await admit(validToken()), { kind: "refused", reason: "ended" });
});

test("admitMedia refuses a browser call's stream from another origin or none", async () => {
  callRow = ok(row("queued", "web", "web"));
  assert.deepEqual(await admit(validToken(), "https://evil.example"), {
    kind: "refused",
    reason: "wrong_origin",
  });
  assert.deepEqual(await admit(validToken()), { kind: "refused", reason: "wrong_origin" });
});

test("admitMedia refuses a browser call that already connected", async () => {
  callRow = ok(row("in_progress", "web", "web"));
  assert.deepEqual(await admit(validToken(), webAppOrigin), {
    kind: "refused",
    reason: "already_connected",
  });
});

test("admitMedia refuses a call whose provider has no adapter", async () => {
  adapterAvailable = false;
  assert.deepEqual(await admit(validToken()), { kind: "refused", reason: "no_adapter" });
});

test("admitMedia admits a carrier call with the loaded row, bound to its adapter", async () => {
  const loaded = row("initiated", "outbound");
  callRow = ok(loaded);

  const admitted = await admit(validToken());

  assert.ok(admitted.kind === "admitted", `expected an admission, got ${JSON.stringify(admitted)}`);
  assert.equal(admitted.call, loaded, "the row it loaded, for the manager to run");

  const controller = new AbortController();
  // SAFETY: the fake adapter only records the socket it is handed and never touches it, so
  // an empty object stands in for the bridged `ws` socket the route would pass.
  const socket = {} as WebSocket;
  assert.equal(admitted.attach(socket, controller.signal), media);
  assert.equal(seen.attached[0]?.socket, socket);
  assert.equal(seen.attached[0]?.signal, controller.signal);
});

test("admitMedia admits a queued browser call from the dashboard's origin", async () => {
  callRow = ok(row("queued", "web", "web"));
  const admitted = await admit(validToken(), webAppOrigin);
  assert.equal(admitted.kind, "admitted");
});
