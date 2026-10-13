import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEngineWebCall } from "./engine-web-call";

const request = {
  workspaceId: "11111111-1111-4111-8111-111111111111",
  agentId: "22222222-2222-4222-8222-222222222222",
};
const callId = "33333333-3333-4333-8333-333333333333";

type ReplyBody = Readonly<Record<string, string | number | { code: string; message: string }>>;

function reply(status: number, body: ReplyBody): typeof fetch {
  return async () => new Response(JSON.stringify(body), { status });
}

function call(fetchImpl: typeof fetch, token: string | null = "t".repeat(16)) {
  return createEngineWebCall({
    baseUrl: "http://engine:3001/",
    token: token ?? undefined,
    request,
    fetchImpl,
  });
}

describe("createEngineWebCall", () => {
  it("returns the call id and media URL on success", async () => {
    const result = await call(
      reply(201, { callId, mediaUrl: "wss://engine.example/media/x?token=y", expiresAt: 1 }),
    );
    assert.deepEqual(result, {
      ok: true,
      callId,
      mediaUrl: "wss://engine.example/media/x?token=y",
    });
  });

  it("posts to /calls/web with the bearer token and the ids", async () => {
    let seen: { url: string; init: RequestInit | undefined } | undefined;
    await call(async (url, init) => {
      seen = { url: String(url), init };
      return new Response("{}", { status: 500 });
    });
    assert.equal(seen?.url, "http://engine:3001/calls/web");
    assert.equal(
      new Headers(seen?.init?.headers).get("authorization"),
      `Bearer ${"t".repeat(16)}`,
    );
    assert.deepEqual(JSON.parse(String(seen?.init?.body)), request);
  });

  it("sends no authorization header when no token is configured", async () => {
    let headers: Headers | undefined;
    await call(async (_url, init) => {
      headers = new Headers(init?.headers);
      return new Response("{}", { status: 500 });
    }, null);
    assert.equal(headers?.has("authorization"), false);
  });

  it("maps credential_missing to provider_not_connected with the engine's message", async () => {
    const result = await call(
      reply(409, { error: { code: "credential_missing", message: "Connect ElevenLabs." } }),
    );
    assert.deepEqual(result, {
      ok: false,
      failure: { kind: "provider_not_connected", message: "Connect ElevenLabs." },
    });
  });

  it("maps rate_limited to busy", async () => {
    const result = await call(
      reply(429, { error: { code: "rate_limited", message: "Too many test calls." } }),
    );
    assert.deepEqual(result, {
      ok: false,
      failure: { kind: "busy", message: "Too many test calls." },
    });
  });

  it("shows the message for invalid_state and any other code", async () => {
    const results = await Promise.all(
      ["invalid_state", "internal"].map((code) =>
        call(reply(400, { error: { code, message: "Save the agent first." } })),
      ),
    );
    for (const result of results) {
      assert.deepEqual(result, {
        ok: false,
        failure: { kind: "engine_error", message: "Save the agent first." },
      });
    }
  });

  it("reports an unreachable engine when the request throws", async () => {
    const result = await call(async () => {
      throw new TypeError("fetch failed");
    });
    assert.deepEqual(result, { ok: false, failure: { kind: "engine_unreachable" } });
  });

  it("does not trust a reply that is not the contract", async () => {
    const missingMediaUrl = await call(reply(201, { callId: "nope" }));
    const notJson = await call(async () => new Response("<html>", { status: 502 }));
    for (const result of [missingMediaUrl, notJson]) {
      assert.equal(result.ok, false);
      assert.equal(result.ok === false && result.failure.kind, "engine_error");
    }
  });
});
