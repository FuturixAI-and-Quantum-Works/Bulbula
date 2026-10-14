import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { implementedTelephonyAdapters, telephonyWebhookUrl } from "@voxai/providers";
import { z } from "zod";
import { CallManager } from "../calls/manager.js";
import { createCallSetup } from "../calls/setup.js";
import type { Env } from "../env.js";
import { createEngineServer, type EngineServer } from "./server.js";
import type { WebhookIntakeStore } from "./webhook-intake.js";

const errorBodySchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

const unexpected = (name: string) => () => {
  throw new Error(`${name} was not expected in this test.`);
};

/** Every webhook here is refused before any lookup, so the store is never reached. */
const unreachedWebhookStore: WebhookIntakeStore = {
  workspaceForNumber: unexpected("workspaceForNumber"),
  workspaceForCall: unexpected("workspaceForCall"),
  credentialsFor: unexpected("credentialsFor"),
  applyProviderStatus: unexpected("applyProviderStatus"),
  attachRecording: unexpected("attachRecording"),
};

let engine: EngineServer;
let origin: string;

before(async () => {
  const env: Env = {
    NODE_ENV: "test",
    PORT: 0,
    LOG_LEVEL: "error",
    PUBLIC_ENGINE_URL: "https://engine.example.com",
    CREDENTIAL_ENCRYPTION_KEY: "dGVzdC1tYXN0ZXIta2V5LWZvci11bml0LXRlc3RzLW9ubHk=",
    DRAIN_TIMEOUT_SEC: 210,
    MAX_CONCURRENT_CALLS: 200,
    MAX_WEB_CALLS_PER_WORKSPACE: 2,
    ENGINE_STUB_PROVIDERS: false,
    OUTBOUND_ALLOW_PRIVATE_NETWORKS: false,
  };
  const calls = new CallManager(env);
  engine = createEngineServer({
    env,
    calls,
    setup: createCallSetup({ env, calls }),
    webhookStore: unreachedWebhookStore,
  });
  await new Promise<void>((resolve) => engine.server.listen(0, "127.0.0.1", resolve));
  const { port } = z.object({ port: z.number() }).parse(engine.server.address());
  origin = `http://127.0.0.1:${port}`;
});
after(() => engine.close());

/**
 * Posts an empty body to the path a URL names. A routed webhook rejects it with
 * `invalid_input` before any database read, because the body names no number or call; an
 * unrouted path gets `not_found`.
 */
async function postEmpty(url: string): Promise<z.infer<typeof errorBodySchema>> {
  const response = await fetch(`${origin}${new URL(url).pathname}`, { method: "POST", body: "" });
  return errorBodySchema.parse(await response.json());
}

test("the inbound URL the web app registers reaches the engine's webhook handler", async () => {
  for (const { providerId } of implementedTelephonyAdapters) {
    const registered = telephonyWebhookUrl("https://engine.example.com", providerId, "incoming");
    const body = await postEmpty(registered);
    assert.deepEqual(
      body.error,
      {
        code: "invalid_input",
        message: "This webhook does not identify a call or a number.",
      },
      `${registered} did not reach the webhook handler`,
    );
  }
});

test("the status callback URL reaches the engine's webhook handler", async () => {
  for (const { providerId } of implementedTelephonyAdapters) {
    const body = await postEmpty(
      telephonyWebhookUrl("https://engine.example.com", providerId, "status"),
    );
    assert.equal(body.error.code, "invalid_input");
  }
});

test("the old /telephony/inbound path is not routed", async () => {
  const body = await postEmpty("https://engine.example.com/telephony/inbound");
  assert.equal(body.error.code, "not_found");
});
