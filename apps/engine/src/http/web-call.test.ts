import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { after, beforeEach, mock, test } from "node:test";
import {
  agentConfigSchema,
  appError,
  defaultAgentConfig,
  engineErrorBodySchema,
  engineWebCallResponseSchema,
  err,
  ok,
  webServerFrameSchema,
  type CallStatus,
  type EngineWebCallRequest,
  type Result,
  type WebServerFrame,
} from "@voxai/core";
import { WebSocket } from "ws";
import { z } from "zod";
import type { CallRow, createWebCall } from "../store/call.js";

/**
 * `POST /calls/web` and the browser's media upgrade, over a real socket with the database
 * replaced. The provider credentials come from a stubbed `@voxai/db`, so the real provider
 * resolution runs and a missing key is reported by the code that reports it in production.
 */

const workspaceId = "0b9d5a4e-2d0f-4b8e-9a51-6f1f0c3e8a11";
const agentId = "6a2f3e1c-8b4d-4c7a-9e2b-1d3f5a7c9e0b";
const callId = "9e8d7c6b-5a49-4382-a716-f5e4d3c2b1a0";
const internalToken = "test-internal-token-0123456789";
const webAppOrigin = "https://app.voxai.test";

type WebCallParams = Parameters<typeof createWebCall>[0];

const createdWebCalls: WebCallParams[] = [];
const failedCallMessages: string[] = [];
let webCallResult: Result<{ readonly callId: string }> = ok({ callId });
let hasCredentials = true;
let callRow: CallRow;

function webCallRow(status: CallStatus): CallRow {
  return {
    id: callId,
    workspaceId,
    agentId,
    agentVersion: 3,
    status,
    direction: "web",
    telephonyProvider: "web",
    providerCallId: null,
    fromNumber: null,
    toNumber: null,
    variables: {},
    startedAt: null,
  };
}

const unexpected = (name: string) => () => {
  throw new Error(`${name} was not expected in this test.`);
};

mock.module("../store/call.js", {
  namedExports: {
    createWebCall: async (params: WebCallParams) => {
      createdWebCalls.push(params);
      return webCallResult;
    },
    loadCall: async () => ok(callRow),
    recordMediaConnected: unexpected("recordMediaConnected"),
    failCall: async (params: { readonly message: string }) => {
      failedCallMessages.push(params.message);
    },
    finaliseCall: unexpected("finaliseCall"),
    appendTurn: unexpected("appendTurn"),
    applyProviderStatus: unexpected("applyProviderStatus"),
    attachProviderCallId: unexpected("attachProviderCallId"),
    recordLiveProviderCallId: unexpected("recordLiveProviderCallId"),
    attachRecording: unexpected("attachRecording"),
    createInboundCall: unexpected("createInboundCall"),
    createOutboundCall: unexpected("createOutboundCall"),
    findCallWorkspace: unexpected("findCallWorkspace"),
    findInboundAgent: unexpected("findInboundAgent"),
  },
});

mock.module("../store/agent.js", {
  namedExports: {
    resolveCurrentVersion: async () => ok(3),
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
        ? ok({ apiKey: "not-a-real-key" })
        : err(
            appError(
              "credential_missing",
              `This workspace has no ${params.provider} credentials. Add them on the Connections page.`,
              { retryable: false },
            ),
          ),
  },
});

const { CallManager } = await import("../calls/manager.js");
const { createCallSetup } = await import("../calls/setup.js");
const { readEnv } = await import("../env.js");
const { createEngineServer } = await import("./server.js");
const { verifyMediaToken } = await import("../secrets.js");
const { createEngineWebCall } = await import("../../../web/lib/test-call/engine-web-call.js");

const baseEnv = {
  NODE_ENV: "test",
  LOG_LEVEL: "error",
  PUBLIC_ENGINE_URL: "https://engine.voxai.test",
  CREDENTIAL_ENCRYPTION_KEY: "test-master-key-material-not-a-secret",
  ENGINE_INTERNAL_TOKEN: internalToken,
};

async function listen(source: NodeJS.ProcessEnv) {
  const env = readEnv(source);
  const calls = new CallManager(env);
  const engine = createEngineServer({
    env,
    calls,
    setup: createCallSetup({ env, calls }),
    webhookStore: {
      workspaceForNumber: unexpected("workspaceForNumber"),
      workspaceForCall: unexpected("workspaceForCall"),
      credentialsFor: unexpected("credentialsFor"),
      applyProviderStatus: unexpected("applyProviderStatus"),
      attachRecording: unexpected("attachRecording"),
    },
  });
  await new Promise<void>((resolve) => engine.server.listen(0, "127.0.0.1", resolve));
  const { port } = z.object({ port: z.number() }).parse(engine.server.address());
  return { engine, env, origin: `http://127.0.0.1:${port}` };
}

const configured = await listen({ ...baseEnv, WEB_APP_ORIGIN: webAppOrigin });
const withoutOrigin = await listen(baseEnv);

after(async () => {
  await configured.engine.close();
  await withoutOrigin.engine.close();
});

beforeEach(() => {
  createdWebCalls.length = 0;
  failedCallMessages.length = 0;
  webCallResult = ok({ callId });
  hasCredentials = true;
  callRow = webCallRow("queued");
});

function createCall(
  origin: string,
  body: Partial<EngineWebCallRequest>,
  authorization = `Bearer ${internalToken}`,
): Promise<Response> {
  return fetch(`${origin}/calls/web`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization },
    body: JSON.stringify(body),
  });
}

async function errorOf(response: Response) {
  return engineErrorBodySchema.parse(await response.json()).error;
}

// ------------------------------------------------------------- POST /calls/web

test("POST /calls/web refuses a caller without the internal token", async () => {
  const response = await createCall(configured.origin, { workspaceId, agentId }, "Bearer wrong");
  assert.equal(response.status, 401);
  assert.equal((await errorOf(response)).code, "unauthenticated");
});

test("POST /calls/web refuses a body without a workspace and agent", async () => {
  const response = await createCall(configured.origin, { workspaceId });
  assert.equal(response.status, 400);
  assert.equal((await errorOf(response)).code, "invalid_input");
});

test("POST /calls/web refuses while WEB_APP_ORIGIN is unset", async () => {
  const response = await createCall(withoutOrigin.origin, { workspaceId, agentId });
  assert.equal(response.status, 409);
  assert.deepEqual(await errorOf(response), {
    code: "invalid_state",
    message: "Browser test calls need WEB_APP_ORIGIN set on the engine.",
  });
  assert.deepEqual(createdWebCalls, [], "no call is created");
});

test("POST /calls/web names the provider whose key is missing, before creating a call", async () => {
  hasCredentials = false;
  const response = await createCall(configured.origin, { workspaceId, agentId });
  assert.equal(response.status, 422);
  const error = await errorOf(response);
  assert.equal(error.code, "credential_missing");
  assert.match(error.message, /deepgram/);
  assert.deepEqual(createdWebCalls, []);
});

test("POST /calls/web reports the workspace's test call limit as 429", async () => {
  webCallResult = err(
    appError("rate_limited", "2 test calls are already running in this workspace.", {
      retryable: true,
    }),
  );
  const response = await createCall(configured.origin, { workspaceId, agentId });
  assert.equal(response.status, 429);
  assert.equal((await errorOf(response)).code, "rate_limited");
});

test("POST /calls/web answers with a media URL that works for one minute", async () => {
  const sentAt = Date.now();
  const response = await createCall(configured.origin, { workspaceId, agentId });
  const answeredAt = Date.now();

  assert.equal(response.status, 201);
  const body = engineWebCallResponseSchema.parse(await response.json());
  assert.equal(body.callId, callId);
  assert.ok(body.expiresAt >= sentAt + 60_000 && body.expiresAt <= answeredAt + 60_000);

  const mediaUrl = new URL(body.mediaUrl);
  assert.equal(mediaUrl.origin, "wss://engine.voxai.test");
  assert.equal(mediaUrl.pathname, `/media/${callId}`);
  const token = mediaUrl.searchParams.get("token") ?? "";
  const masterKey = configured.env.CREDENTIAL_ENCRYPTION_KEY;
  assert.ok(verifyMediaToken({ masterKey, callId, token, now: body.expiresAt }).ok);
  assert.equal(verifyMediaToken({ masterKey, callId, token, now: body.expiresAt + 1 }).ok, false);

  const [created] = createdWebCalls;
  assert.equal(created?.limit, 2);
  assert.equal(created?.agentVersion, 3);
  assert.ok(
    created !== undefined && created.staleBefore.getTime() <= answeredAt - 60_000,
    "only calls whose URL has expired count as abandoned",
  );
});

// ------------------------------------------------------- the dashboard's client

/** The web app's real client, sending its request to the real handler. */
function dashboardCall(token = internalToken) {
  return createEngineWebCall({
    baseUrl: configured.origin,
    token,
    request: { workspaceId, agentId },
  });
}

test("POST /calls/web accepts the request the dashboard's engine client sends", async () => {
  const result = await dashboardCall();

  assert.ok(result.ok, `the engine accepted the dashboard's request: ${JSON.stringify(result)}`);
  assert.equal(result.callId, callId);
  assert.equal(new URL(result.mediaUrl).pathname, `/media/${callId}`);
  const [created] = createdWebCalls;
  assert.equal(created?.workspaceId, workspaceId);
  assert.equal(created?.agentId, agentId);
});

test("the dashboard's client shows the engine's message for a missing provider key", async () => {
  hasCredentials = false;
  const result = await dashboardCall();

  assert.ok(!result.ok);
  assert.equal(result.failure.kind, "provider_not_connected");
  assert.ok("message" in result.failure);
  assert.match(result.failure.message, /deepgram/);
});

test("the dashboard's client reports the workspace's test call limit as busy", async () => {
  const message = "2 test calls are already running in this workspace.";
  webCallResult = err(appError("rate_limited", message, { retryable: true }));
  const result = await dashboardCall();

  assert.deepEqual(result, { ok: false, failure: { kind: "busy", message } });
});

test("the dashboard's client reports a wrong internal token as an engine error", async () => {
  const result = await dashboardCall("wrong-token-0123456789");

  assert.deepEqual(result, {
    ok: false,
    failure: { kind: "engine_error", message: "This endpoint needs the engine's internal token." },
  });
});

// ------------------------------------------------------------ media upgrades

async function mediaPath(): Promise<string> {
  const response = await createCall(configured.origin, { workspaceId, agentId });
  const { mediaUrl } = engineWebCallResponseSchema.parse(await response.json());
  const url = new URL(mediaUrl);
  return `${url.pathname}${url.search}`;
}

/** The status a media upgrade is answered with. 101 means the socket was accepted. */
function upgradeStatus(path: string, origin: string | undefined): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const upgrade = httpRequest(`${configured.origin}${path}`, {
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
      },
    });
    if (origin !== undefined) upgrade.setHeader("Origin", origin);
    upgrade.on("response", (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    upgrade.on("upgrade", (_response, socket) => {
      socket.destroy();
      resolve(101);
    });
    upgrade.on("error", reject);
    upgrade.end();
  });
}

test("a browser call's media socket from another origin is refused", async () => {
  const path = await mediaPath();
  assert.equal(await upgradeStatus(path, "https://evil.example"), 403);
  assert.equal(await upgradeStatus(path, undefined), 403, "and so is one with no origin");
});

test("a browser call that already connected cannot connect again", async () => {
  const path = await mediaPath();
  callRow = webCallRow("in_progress");
  assert.equal(await upgradeStatus(path, webAppOrigin), 409);
});

test("a call that has ended refuses its media socket, whatever its token", async () => {
  const path = await mediaPath();
  callRow = { ...webCallRow("completed"), direction: "inbound", telephonyProvider: "twilio" };
  assert.equal(await upgradeStatus(path, undefined), 410);
});

test("a queued browser call from the dashboard connects, and hears why it cannot start", async () => {
  const path = await mediaPath();
  hasCredentials = false;

  const socket = new WebSocket(`${configured.origin.replace("http", "ws")}${path}`, {
    origin: webAppOrigin,
  });
  const frames: WebServerFrame[] = [];
  socket.on("message", (data: Buffer) => {
    frames.push(webServerFrameSchema.parse(JSON.parse(data.toString("utf8"))));
  });
  await new Promise<void>((resolve, reject) => {
    socket.on("close", () => resolve());
    socket.on("error", reject);
  });

  const message = "This workspace has no deepgram credentials. Add them on the Connections page.";
  assert.deepEqual(frames, [
    { event: "ended", ended: { status: "failed", hangupReason: "provider_failure", message } },
  ]);
  assert.deepEqual(failedCallMessages, [message], "the call record says the same");
});
