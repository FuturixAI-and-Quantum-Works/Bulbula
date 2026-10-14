import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { z } from "zod";
import { CallManager } from "../calls/manager.js";
import { createCallSetup } from "../calls/setup.js";
import { readEnv } from "../env.js";
import { createEngineServer, type EngineServer } from "./server.js";
import type { WebhookIntakeStore } from "./webhook-intake.js";

const token = "test-internal-token-0123456789";

const errorBodySchema = z.object({ error: z.object({ code: z.string() }) });

const baseEnv = {
  PUBLIC_ENGINE_URL: "https://engine.example.com",
  CREDENTIAL_ENCRYPTION_KEY: "dGVzdC1tYXN0ZXIta2V5LWZvci11bml0LXRlc3RzLW9ubHk=",
};

const unexpected = (name: string) => () => {
  throw new Error(`${name} was not expected in this test.`);
};

/** No test here reaches a webhook. */
const unusedWebhookStore: WebhookIntakeStore = {
  workspaceForNumber: unexpected("workspaceForNumber"),
  workspaceForCall: unexpected("workspaceForCall"),
  credentialsFor: unexpected("credentialsFor"),
  applyProviderStatus: unexpected("applyProviderStatus"),
  attachRecording: unexpected("attachRecording"),
};

async function startEngine(source: NodeJS.ProcessEnv): Promise<{
  readonly engine: EngineServer;
  readonly origin: string;
}> {
  const env = readEnv(source);
  const calls = new CallManager(env);
  const engine = createEngineServer({
    env,
    calls,
    setup: createCallSetup({ env, calls }),
    webhookStore: unusedWebhookStore,
  });
  await new Promise<void>((resolve) => engine.server.listen(0, "127.0.0.1", resolve));
  const { port } = z.object({ port: z.number() }).parse(engine.server.address());
  return { engine, origin: `http://127.0.0.1:${port}` };
}

/** A body that fails JSON parsing, so an admitted request stops before any database read. */
function postCalls(origin: string, headers: Record<string, string>): Promise<Response> {
  return fetch(`${origin}/calls`, { method: "POST", headers, body: "not json" });
}

describe("POST /calls with ENGINE_INTERNAL_TOKEN set", () => {
  let engine: EngineServer;
  let origin: string;

  before(async () => {
    ({ engine, origin } = await startEngine({
      ...baseEnv,
      NODE_ENV: "production",
      ENGINE_INTERNAL_TOKEN: token,
    }));
  });
  after(() => engine.close());

  test("rejects a request with no authorization header", async () => {
    const response = await postCalls(origin, {});
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: {
        code: "unauthenticated",
        message: "This endpoint needs the engine's internal token.",
      },
    });
  });

  test("rejects a wrong token", async () => {
    const response = await postCalls(origin, { authorization: `Bearer ${token}x` });
    assert.equal(response.status, 401);
  });

  test("rejects the right token without the Bearer scheme", async () => {
    const response = await postCalls(origin, { authorization: token });
    assert.equal(response.status, 401);
  });

  test("admits the right token, which then reaches body parsing", async () => {
    const response = await postCalls(origin, { authorization: `Bearer ${token}` });
    assert.equal(response.status, 400);
    const body = errorBodySchema.parse(await response.json());
    assert.equal(body.error.code, "invalid_input");
  });

  test("leaves the health check public", async () => {
    const response = await fetch(`${origin}/health`);
    assert.equal(response.status, 200);
  });
});

describe("POST /calls with no token configured outside production", () => {
  let engine: EngineServer;
  let origin: string;

  before(async () => {
    ({ engine, origin } = await startEngine({ ...baseEnv, NODE_ENV: "development" }));
  });
  after(() => engine.close());

  test("admits an unauthenticated request", async () => {
    const response = await postCalls(origin, {});
    assert.equal(response.status, 400);
  });
});

describe("readEnv", () => {
  test("refuses to start in production without ENGINE_INTERNAL_TOKEN", () => {
    assert.throws(() => readEnv({ ...baseEnv, NODE_ENV: "production" }), /ENGINE_INTERNAL_TOKEN/);
  });

  test("refuses stub providers in production", () => {
    assert.throws(
      () =>
        readEnv({
          ...baseEnv,
          NODE_ENV: "production",
          ENGINE_INTERNAL_TOKEN: token,
          ENGINE_STUB_PROVIDERS: "1",
        }),
      /ENGINE_STUB_PROVIDERS/,
    );
  });

  test("allows stub providers outside production", () => {
    const env = readEnv({ ...baseEnv, NODE_ENV: "development", ENGINE_STUB_PROVIDERS: "true" });
    assert.equal(env.ENGINE_STUB_PROVIDERS, true);
  });

  test("reduces WEB_APP_ORIGIN to an origin, accepting Render's bare host", () => {
    const fromHost = readEnv({ ...baseEnv, WEB_APP_ORIGIN: "voxai-web.onrender.com" });
    assert.equal(fromHost.WEB_APP_ORIGIN, "https://voxai-web.onrender.com");

    const fromUrl = readEnv({ ...baseEnv, WEB_APP_ORIGIN: "http://localhost:3000/" });
    assert.equal(fromUrl.WEB_APP_ORIGIN, "http://localhost:3000");

    assert.equal(readEnv(baseEnv).WEB_APP_ORIGIN, undefined);
  });

  test("refuses a token shorter than 16 characters", () => {
    assert.throws(
      () => readEnv({ ...baseEnv, NODE_ENV: "development", ENGINE_INTERNAL_TOKEN: "short" }),
      /ENGINE_INTERNAL_TOKEN/,
    );
  });
});
