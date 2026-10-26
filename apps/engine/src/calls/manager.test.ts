import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import {
  agentConfigSchema,
  appError,
  defaultAgentConfig,
  err,
  ok,
  type CallStatus,
  type LiveCallEvent,
  type Result,
} from "@voxai/core";
import type { MediaSession } from "@voxai/providers";
import type { SessionOutcome } from "../conversation/session.js";
import type { CallRow, failCall, finaliseCall } from "../store/call.js";

/**
 * `CallManager` with everything it calls replaced: the call and agent stores, provider
 * resolution, and the conversation itself. The fake session runs until the test ends it or
 * the manager aborts it, which is what lets these tests watch draining and admission.
 */

const workspaceId = "0b9d5a4e-2d0f-4b8e-9a51-6f1f0c3e8a11";
const agentId = "6a2f3e1c-8b4d-4c7a-9e2b-1d3f5a7c9e0b";

type FailParams = Parameters<typeof failCall>[0];
type FinaliseParams = Parameters<typeof finaliseCall>[0];

/** A conversation in progress, which the test ends with `finish` or `fail`. */
type FakeSession = {
  readonly callId: string;
  readonly signal: AbortSignal;
  readonly finish: (outcome: SessionOutcome) => void;
  readonly fail: (cause: Error) => void;
};

const sessions: FakeSession[] = [];
const failed: FailParams[] = [];
const finalised: FinaliseParams[] = [];
let agentResult: Result<unknown>;
let providersResult: Result<unknown>;
let connectedStatus: CallStatus;

const outcome: SessionOutcome = {
  status: "completed",
  hangupReason: "caller_hangup",
  durationSec: 42,
  turnCount: 6,
  userInterruptedAgent: 1,
  agentInterruptedUser: 0,
  medianResponseMs: 800,
  p95ResponseMs: 1200,
  talkToListenRatio: 0.9,
  answeredByVoicemail: false,
  usage: {
    sttSeconds: 42,
    llmInputTokens: 1_200,
    llmOutputTokens: 80,
    ttsCharacters: 300,
    telephonySeconds: 42,
    providers: { stt: "deepgram", llm: "openai", tts: "elevenlabs", telephony: "twilio" },
  },
};

/** The outcome a session aborted by the manager reports. */
const abortedOutcome: SessionOutcome = { ...outcome, hangupReason: "stopped_by_user" };

mock.module("../store/call.js", {
  namedExports: {
    failCall: async (params: FailParams) => {
      failed.push(params);
    },
    finaliseCall: async (params: FinaliseParams) => {
      finalised.push(params);
    },
    recordLiveProviderCallId: async () => ok(undefined),
    recordMediaConnected: async () => ok({ status: connectedStatus }),
  },
});

mock.module("../store/agent.js", {
  namedExports: {
    loadPinnedVersion: async () => agentResult,
  },
});

mock.module("../store/campaign.js", {
  namedExports: {
    loadCampaignBrief: async () => null,
  },
});

mock.module("../conversation/providers.js", {
  namedExports: {
    providersForCall: async () => providersResult,
  },
});

mock.module("../conversation/tool-sources.js", {
  namedExports: {
    loadToolSources: async () => ({ webSearch: null, mcpServers: [], calendar: null }),
  },
});

mock.module("../conversation/session.js", {
  namedExports: {
    runSession: (params: { readonly callId: string; readonly signal: AbortSignal }) =>
      new Promise<SessionOutcome>((resolve, reject) => {
        if (params.signal.aborted) resolve(abortedOutcome);
        params.signal.addEventListener("abort", () => resolve(abortedOutcome), { once: true });
        sessions.push({
          callId: params.callId,
          signal: params.signal,
          finish: resolve,
          fail: reject,
        });
      }),
  },
});

mock.module("@voxai/db", {
  namedExports: {
    getCredential: async () => ok({ authToken: "not-a-real-token" }),
  },
});

const { CallManager } = await import("./manager.js");
const { readEnv } = await import("../env.js");

const env = readEnv({
  NODE_ENV: "test",
  LOG_LEVEL: "error",
  PUBLIC_ENGINE_URL: "https://engine.voxai.test",
  CREDENTIAL_ENCRYPTION_KEY: "test-master-key-material-not-a-secret",
  MAX_CONCURRENT_CALLS: "2",
  DRAIN_TIMEOUT_SEC: "1",
});

/** A media session that records what the manager did with it. */
function fakeMedia() {
  const published: LiveCallEvent[] = [];
  let markClosed: (() => void) | undefined;
  const closed = new Promise<void>((resolve) => {
    markClosed = resolve;
  });
  let closeCount = 0;
  const media: MediaSession = {
    events: (async function* () {})(),
    writeAudio: async () => {},
    clear: async () => {},
    mark: async () => {},
    hangup: async () => {},
    close: async () => {
      closeCount += 1;
      markClosed?.();
    },
    publish: async (event) => {
      published.push(event);
    },
  };
  return { media, published, closed, closeCount: () => closeCount };
}

function callRow(id: string): CallRow {
  return {
    id,
    workspaceId,
    agentId,
    agentVersion: 3,
    status: "initiated",
    direction: "outbound",
    telephonyProvider: "twilio",
    providerCallId: "CA-live-call",
    fromNumber: "+14155550100",
    toNumber: "+14155550123",
    variables: {},
    startedAt: null,
    batchId: null,
  };
}

const callA = "9e8d7c6b-5a49-4382-a716-f5e4d3c2b1a0";
const callB = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const callC = "c3d1b2a4-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

/** Waits until a condition holds, a turn of the event loop at a time. */
async function until(condition: () => boolean): Promise<void> {
  for (let turn = 0; turn < 1_000 && !condition(); turn += 1) {
    // oxlint-disable-next-line no-await-in-loop -- polling one turn at a time is the point.
    await nextTurn();
  }
  assert.ok(condition(), "the condition never held");
}

/** Rejections that escaped every handler while a test ran. */
let unhandledCount = 0;
const onUnhandled = () => {
  unhandledCount += 1;
};

beforeEach(() => {
  sessions.length = 0;
  failed.length = 0;
  finalised.length = 0;
  unhandledCount = 0;
  agentResult = ok({
    config: agentConfigSchema.parse({
      ...defaultAgentConfig,
      synthesizer: { ...defaultAgentConfig.synthesizer, voiceId: "voice-1" },
    }),
    systemPrompt: "You are a test agent.",
    localizedPrompts: {},
    tools: [],
  });
  providersResult = ok({});
  connectedStatus = "in_progress";
  process.on("unhandledRejection", onUnhandled);
});

afterEach(() => {
  process.off("unhandledRejection", onUnhandled);
});

test("at its concurrent call limit the manager admits no more calls", async () => {
  const manager = new CallManager(env);
  assert.ok(manager.start({ call: callRow(callA), media: fakeMedia().media }).ok);
  assert.ok(manager.start({ call: callRow(callB), media: fakeMedia().media }).ok);

  const admitted = manager.admits();
  assert.ok(!admitted.ok);
  assert.equal(admitted.error.code, "rate_limited");
  const third = manager.start({ call: callRow(callC), media: fakeMedia().media });
  assert.ok(!third.ok);
  assert.equal(third.error.code, "rate_limited");
  assert.equal(manager.activeCount, 2);

  manager.stop(callA);
  manager.stop(callB);
  await until(() => manager.activeCount === 0);
});

test("drain refuses new calls before it awaits anything", async () => {
  const manager = new CallManager(env);

  const drained = manager.drain();

  assert.equal(manager.isDraining, true);
  const admitted = manager.admits();
  assert.ok(!admitted.ok);
  assert.equal(admitted.error.code, "invalid_state");
  await drained;
});

test("drain waits for a call in flight to finish and record its outcome", async () => {
  const manager = new CallManager(env);
  manager.start({ call: callRow(callA), media: fakeMedia().media });
  await until(() => sessions.length === 1);

  let isDrained = false;
  const drained = manager.drain().then(() => {
    isDrained = true;
  });
  await nextTurn();
  assert.equal(isDrained, false, "the drain waits for the call");

  sessions[0]?.finish(outcome);
  await drained;

  assert.equal(finalised.length, 1);
  assert.equal(finalised[0]?.callId, callA);
  assert.equal(finalised[0]?.workspaceId, workspaceId);
  assert.equal(finalised[0]?.status, "completed");
  assert.equal(finalised[0]?.durationSec, 42);
  assert.equal(manager.activeCount, 0);
});

test("drain aborts a call still running at its deadline", async () => {
  const manager = new CallManager(env);
  manager.start({ call: callRow(callA), media: fakeMedia().media });
  await until(() => sessions.length === 1);

  await manager.drain();

  assert.equal(sessions[0]?.signal.aborted, true, "the session was told to stop");
  assert.equal(finalised[0]?.hangupReason, "stopped_by_user", "and its outcome was still recorded");
  assert.equal(manager.activeCount, 0);
});

test("a call whose agent version cannot load fails, tells the client why, and never starts", async () => {
  const message = "This agent version no longer exists.";
  agentResult = err(appError("not_found", message, { retryable: false }));
  const manager = new CallManager(env);
  const fake = fakeMedia();

  manager.start({ call: callRow(callA), media: fake.media });
  await fake.closed;

  assert.deepEqual(failed, [{ callId: callA, workspaceId, message }]);
  assert.deepEqual(fake.published, [
    { event: "ended", ended: { status: "failed", hangupReason: "provider_failure", message } },
  ]);
  assert.equal(sessions.length, 0, "no conversation ran");
});

test("a call whose providers cannot be resolved fails, tells the client why, and never starts", async () => {
  const message = "This workspace has no deepgram credentials. Add them on the Connections page.";
  providersResult = err(appError("credential_missing", message, { retryable: false }));
  const manager = new CallManager(env);
  const fake = fakeMedia();

  manager.start({ call: callRow(callA), media: fake.media });
  await fake.closed;

  assert.deepEqual(failed, [{ callId: callA, workspaceId, message }]);
  assert.deepEqual(fake.published, [
    { event: "ended", ended: { status: "failed", hangupReason: "provider_failure", message } },
  ]);
  assert.equal(sessions.length, 0);
});

test("a call the record already calls finished closes its media and never starts", async () => {
  connectedStatus = "canceled";
  const manager = new CallManager(env);
  const fake = fakeMedia();

  manager.start({ call: callRow(callA), media: fake.media });
  await fake.closed;

  assert.equal(sessions.length, 0);
  assert.deepEqual(failed, [], "nothing is written over the finished call");
  await until(() => manager.activeCount === 0);
});

test("a second start for a live call is refused as a conflict", async () => {
  const manager = new CallManager(env);
  assert.ok(manager.start({ call: callRow(callA), media: fakeMedia().media }).ok);

  const second = manager.start({ call: callRow(callA), media: fakeMedia().media });

  assert.ok(!second.ok);
  assert.equal(second.error.code, "conflict");
  manager.stop(callA);
  await until(() => manager.activeCount === 0);
});

test("a session that throws ends only its own call, closing its media", async () => {
  const manager = new CallManager(env);
  const fake = fakeMedia();
  manager.start({ call: callRow(callA), media: fake.media });
  await until(() => sessions.length === 1);

  sessions[0]?.fail(new Error("a bug in the session"));
  await fake.closed;
  await until(() => manager.activeCount === 0);
  await nextTurn();

  assert.equal(fake.closeCount(), 1);
  assert.equal(unhandledCount, 0, "no rejection escaped the call's error boundary");
  assert.deepEqual(finalised, []);
});
