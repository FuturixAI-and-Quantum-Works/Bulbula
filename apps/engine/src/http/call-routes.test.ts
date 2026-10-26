import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import {
  appError,
  engineErrorBodySchema,
  err,
  ok,
  type CallStatus,
  type EngineCallResponse,
  type EngineWebCallRequest,
  type EngineWebCallResponse,
  type Result,
} from "@voxai/core";
import type { MediaSession } from "@voxai/providers";
import { z } from "zod";
import { createEngineWebCall } from "../../../web/lib/test-call/engine-web-call.js";
import { createEngineClient } from "../../../worker/src/clients/engine-client.js";
import type {
  CallSetup,
  MediaAdmission,
  MediaRefusal,
  MediaRequest,
  ParsedCallRequest,
} from "../calls/setup.js";
import { readEnv } from "../env.js";
import type { CallRow } from "../store/call.js";
import { createEngineServer, type EngineCalls, type EngineServer } from "./server.js";
import type { WebhookIntakeStore } from "./webhook-intake.js";

/**
 * The call routes over a real socket, against a fake call setup and a fake call manager.
 *
 * No module is mocked: what these routes do is parse a request, hand it to `CallSetup`, and
 * turn its answer into HTTP. Setup's own decisions are tested in `calls/setup.test.ts`.
 */

const workspaceId = "0b9d5a4e-2d0f-4b8e-9a51-6f1f0c3e8a11";
const agentId = "6a2f3e1c-8b4d-4c7a-9e2b-1d3f5a7c9e0b";
const campaignId = "c3d1b2a4-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const callId = "9e8d7c6b-5a49-4382-a716-f5e4d3c2b1a0";
const internalToken = "test-internal-token-0123456789";
const webAppOrigin = "https://app.voxai.test";

type StartParams = Parameters<EngineCalls["start"]>[0];

/** What the fakes were asked, in order. */
type SeenCalls = {
  readonly webCalls: EngineWebCallRequest[];
  readonly placed: ParsedCallRequest[];
  readonly media: MediaRequest[];
  readonly started: StartParams[];
};

const seen: SeenCalls = { webCalls: [], placed: [], media: [], started: [] };

const webCallBody: EngineWebCallResponse = {
  callId,
  mediaUrl: `wss://engine.voxai.test/media/${callId}?token=t`,
  expiresAt: 1_800_000_000_000,
};

let webCallResult: Result<EngineWebCallResponse>;
let placeResult: Result<EngineCallResponse>;
let admission: MediaAdmission;

const unexpected = (name: string) => () => {
  throw new Error(`${name} was not expected in this test.`);
};

/** Every refusal, with the status line it must be answered with. */
const expectedStatus = {
  no_token: 403,
  bad_token: 403,
  wrong_origin: 403,
  unavailable: 503,
  already_live: 409,
  already_connected: 409,
  no_adapter: 409,
  no_such_call: 404,
  ended: 410,
} satisfies Record<MediaRefusal, number>;
const refusalReasons: readonly MediaRefusal[] = [
  "no_token",
  "bad_token",
  "wrong_origin",
  "unavailable",
  "already_live",
  "already_connected",
  "no_adapter",
  "no_such_call",
  "ended",
];

const setup: CallSetup = {
  answerInbound: unexpected("answerInbound"),
  createWebCall: async (request) => {
    seen.webCalls.push(request);
    return webCallResult;
  },
  placeOutbound: async (request) => {
    seen.placed.push(request);
    return placeResult;
  },
  admitMedia: async (request) => {
    seen.media.push(request);
    // A token that names a refusal is refused for that reason, so each one can be checked.
    const reason = refusalReasons.find((candidate) => candidate === request.token);
    return reason === undefined ? admission : { kind: "refused", reason };
  },
};

const calls: EngineCalls = {
  isDraining: false,
  activeCount: 0,
  start: (params) => {
    seen.started.push(params);
    return ok(undefined);
  },
};

const webhookStore: WebhookIntakeStore = {
  workspaceForNumber: unexpected("workspaceForNumber"),
  workspaceForCall: unexpected("workspaceForCall"),
  credentialsFor: unexpected("credentialsFor"),
  applyProviderStatus: unexpected("applyProviderStatus"),
  attachRecording: unexpected("attachRecording"),
};

const media: MediaSession = {
  events: (async function* () {})(),
  writeAudio: async () => {},
  clear: async () => {},
  mark: async () => {},
  hangup: async () => {},
  close: async () => {},
};

function row(status: CallStatus): CallRow {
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
    batchId: null,
  };
}

const env = readEnv({
  NODE_ENV: "test",
  LOG_LEVEL: "error",
  PUBLIC_ENGINE_URL: "https://engine.voxai.test",
  CREDENTIAL_ENCRYPTION_KEY: "test-master-key-material-not-a-secret",
  ENGINE_INTERNAL_TOKEN: internalToken,
  WEB_APP_ORIGIN: webAppOrigin,
});

let engine: EngineServer;
let origin = "";

before(async () => {
  engine = createEngineServer({ env, calls, setup, webhookStore });
  await new Promise<void>((resolve) => engine.server.listen(0, "127.0.0.1", resolve));
  const { port } = z.object({ port: z.number() }).parse(engine.server.address());
  origin = `http://127.0.0.1:${port}`;
});

after(() => engine.close());

beforeEach(() => {
  seen.webCalls.length = 0;
  seen.placed.length = 0;
  seen.media.length = 0;
  seen.started.length = 0;
  webCallResult = ok(webCallBody);
  placeResult = ok({ callId, reused: false });
  admission = { kind: "refused", reason: "bad_token" };
});

function createCall(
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
  const response = await createCall({ workspaceId, agentId }, "Bearer wrong");
  assert.equal(response.status, 401);
  assert.equal((await errorOf(response)).code, "unauthenticated");
  assert.deepEqual(seen.webCalls, []);
});

test("POST /calls/web refuses a body without a workspace and agent, before setup", async () => {
  const response = await createCall({ workspaceId });
  assert.equal(response.status, 400);
  assert.equal((await errorOf(response)).code, "invalid_input");
  assert.deepEqual(seen.webCalls, []);
});

test("POST /calls/web answers each setup refusal with its own status", async () => {
  const cases = [
    ["invalid_state", 409],
    ["credential_missing", 422],
    ["rate_limited", 429],
  ] as const;
  for (const [code, status] of cases) {
    webCallResult = err(appError(code, `Refused: ${code}.`, { retryable: false }));
    // oxlint-disable-next-line no-await-in-loop -- one shared fake answers each in turn.
    const response = await createCall({ workspaceId, agentId });
    assert.equal(response.status, status, code);
    // oxlint-disable-next-line no-await-in-loop -- as above.
    assert.deepEqual(await errorOf(response), { code, message: `Refused: ${code}.` });
  }
});

test("POST /calls/web answers 201 with setup's call and media URL", async () => {
  const response = await createCall({ workspaceId, agentId });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), webCallBody);
  assert.deepEqual(seen.webCalls, [{ workspaceId, agentId }]);
});

// ------------------------------------------------------- the dashboard's client

/** The web app's real client, sending its request to the real handler. */
function dashboardCall(token = internalToken) {
  return createEngineWebCall({ baseUrl: origin, token, request: { workspaceId, agentId } });
}

test("POST /calls/web accepts the request the dashboard's engine client sends", async () => {
  const result = await dashboardCall();

  assert.ok(result.ok, `the engine accepted the dashboard's request: ${JSON.stringify(result)}`);
  assert.equal(result.callId, callId);
  assert.equal(result.mediaUrl, webCallBody.mediaUrl);
  assert.deepEqual(seen.webCalls, [{ workspaceId, agentId }]);
});

test("the dashboard's client shows the engine's message for a missing provider key", async () => {
  const message = "This workspace has no deepgram credentials. Add them on the Connections page.";
  webCallResult = err(appError("credential_missing", message, { retryable: false }));

  const result = await dashboardCall();

  assert.deepEqual(result, { ok: false, failure: { kind: "provider_not_connected", message } });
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

// ------------------------------------------------------------ worker -> engine

const workerClient = () => createEngineClient({ baseUrl: origin, token: internalToken });

const workerRequest = {
  workspaceId,
  agentId,
  toNumber: "+14155550123",
  fromNumber: "+14155550100",
  variables: { name: "Ada" },
  batchId: campaignId,
  idempotencyKey: "campaign-call-key-0001",
};

test("POST /calls hands setup the request the worker's engine client sends", async () => {
  placeResult = ok({ callId, reused: true });

  const placed = await workerClient().placeCall(workerRequest);

  assert.ok(placed.ok, `the engine accepted the worker's request: ${JSON.stringify(placed)}`);
  assert.deepEqual(placed.value, { callId, reused: true });
  assert.deepEqual(seen.placed, [workerRequest], "idempotency key and campaign reach setup");
});

test("POST /calls answers 200 for a reused call and 201 for a new one", async () => {
  const post = () =>
    fetch(`${origin}/calls`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${internalToken}` },
      body: JSON.stringify(workerRequest),
    });

  placeResult = ok({ callId, reused: true });
  const reused = await post();
  assert.equal(reused.status, 200);
  assert.deepEqual(await reused.json(), { callId, reused: true });

  placeResult = ok({ callId, reused: false });
  const created = await post();
  assert.equal(created.status, 201);
  assert.deepEqual(await created.json(), { callId, reused: false });
});

// ------------------------------------------------------------ media upgrades

/** The status a media upgrade is answered with. 101 means the socket was accepted. */
function upgradeStatus(path: string, upgradeOrigin?: string): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const upgrade = httpRequest(`${origin}${path}`, {
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
      },
    });
    if (upgradeOrigin !== undefined) upgrade.setHeader("Origin", upgradeOrigin);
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

test("a media token in the last path segment reaches setup like one in the query string", async () => {
  await upgradeStatus(`/media/${callId}/path-token`, webAppOrigin);
  await upgradeStatus(`/media/${callId}?token=query-token`);
  await upgradeStatus(`/media/${callId}`);

  assert.deepEqual(seen.media, [
    { callId, token: "path-token", origin: webAppOrigin },
    { callId, token: "query-token", origin: undefined },
    { callId, token: null, origin: undefined },
  ]);
});

test("each media refusal is answered with its own status, before the socket is accepted", async () => {
  const answered = await Promise.all(
    refusalReasons.map(
      async (reason) => [reason, await upgradeStatus(`/media/${callId}?token=${reason}`)] as const,
    ),
  );

  assert.deepEqual(Object.fromEntries(answered), expectedStatus);
  assert.deepEqual(seen.started, [], "no call starts on a refused socket");
});

test("an admitted media socket is accepted and its call started on the row setup loaded", async () => {
  const call = row("queued");
  const attached: AbortSignal[] = [];
  admission = {
    kind: "admitted",
    call,
    attach: (_socket, signal) => {
      attached.push(signal);
      return media;
    },
  };

  assert.equal(await upgradeStatus(`/media/${callId}?token=valid`, webAppOrigin), 101);
  for (let turn = 0; turn < 100 && seen.started.length === 0; turn += 1) {
    // oxlint-disable-next-line no-await-in-loop -- waiting a turn at a time for the upgrade callback.
    await nextTurn();
  }

  assert.equal(seen.started.length, 1);
  assert.equal(seen.started[0]?.call, call);
  assert.equal(seen.started[0]?.media, media);
  assert.equal(attached.length, 1, "the socket was bound to the call's adapter");
});
