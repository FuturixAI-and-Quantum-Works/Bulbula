import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import type { LlmConfig } from "@voxai/core";
import { z } from "zod";
import type { LlmEvent } from "../types";
import { canVerify, verifyCredentials } from "../verify";
import { sarvamReasoningEffort } from "./openai-compatible";
import { llmFor } from "./registry";

/**
 * Sarvam's chat completions, through the registry and a faked network.
 *
 * Sarvam documents only the non-streaming response, so the stream below is OpenAI's
 * chunk shape, which is what the adapter assumes until a live call confirms it.
 */

type CapturedRequest = {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
};

const headersSchema = z.record(z.string(), z.string());

afterEach(() => {
  mock.restoreAll();
});

function fakeFetch(respond: () => Response): CapturedRequest[] {
  const requests: CapturedRequest[] = [];
  mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const body = z.string().optional().parse(init?.body);
    requests.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers: headersSchema.parse(init?.headers ?? {}),
      body: body === undefined ? undefined : JSON.parse(body),
    });
    return respond();
  });
  return requests;
}

function sse(lines: readonly string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(`${line}\n\n`));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const config = {
  provider: "sarvam",
  model: "sarvam-105b-conversations",
  maxTokens: 250,
  temperature: 0.2,
  topP: 0.9,
  presencePenalty: 0,
  frequencyPenalty: 0,
} satisfies LlmConfig;

async function generate(): Promise<readonly LlmEvent[]> {
  const adapter = llmFor("sarvam");
  assert.ok(adapter, "sarvam has an adapter");
  const events: LlmEvent[] = [];
  for await (const event of adapter.generate({
    config,
    credentials: { apiKey: "sarvam-key" },
    messages: [{ role: "user", content: "Mera order kahan hai?" }],
    tools: [
      {
        name: "lookup_order",
        description: "Find an order by number.",
        parameters: { type: "object", properties: { order: { type: "string" } } },
      },
    ],
    signal: new AbortController().signal,
  })) {
    events.push(event);
  }
  return events;
}

const bodySchema = z.object({
  model: z.string(),
  stream: z.literal(true),
  stream_options: z.unknown().optional(),
  tools: z.array(z.object({ type: z.literal("function") })),
});

test("generate: Bearer key, Sarvam's URL, streamed text then a fragmented tool call", async () => {
  const requests = fakeFetch(() =>
    sse([
      'data: {"id":"c1","object":"chat.completion.chunk","model":"sarvam-105b-conversations","choices":[{"index":0,"delta":{"role":"assistant","content":"Ek "},"finish_reason":null}]}',
      'data: {"id":"c1","choices":[{"index":0,"delta":{"content":"minute."},"finish_reason":null}]}',
      'data: {"id":"c1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_s1","type":"function","function":{"name":"lookup_order","arguments":"{\\"order\\":"}}]},"finish_reason":null}]}',
      'data: {"id":"c1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"42\\"}"}}]},"finish_reason":null}]}',
      'data: {"id":"c1","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":70,"completion_tokens":12,"total_tokens":82}}',
      "data: [DONE]",
    ]),
  );

  const events = await generate();

  const [request] = requests;
  assert.equal(request?.url, "https://api.sarvam.ai/v1/chat/completions");
  assert.equal(request?.headers["authorization"], "Bearer sarvam-key");
  const body = bodySchema.parse(request?.body);
  assert.equal(body.model, "sarvam-105b-conversations");
  assert.equal(body.stream_options, undefined, "a field Sarvam does not document is not sent");
  assert.equal(body.tools.length, 1);
  assert.equal(
    z.object({ reasoning_effort: z.null() }).parse(request?.body).reasoning_effort,
    null,
    "reasoning is switched off when the agent does not ask for it",
  );

  assert.deepEqual(events, [
    { type: "text_delta", text: "Ek " },
    { type: "text_delta", text: "minute." },
    {
      type: "tool_call",
      call: { id: "call_s1", name: "lookup_order", argumentsJson: '{"order":"42"}' },
    },
    { type: "done", reason: "tool_calls", usage: { promptTokens: 70, completionTokens: 12 } },
  ]);
});

test("sarvamReasoningEffort: off by default, and only values Sarvam accepts otherwise", () => {
  assert.equal(sarvamReasoningEffort(undefined), null);
  assert.equal(sarvamReasoningEffort("none"), null);
  assert.equal(sarvamReasoningEffort("minimal"), "low");
  assert.equal(sarvamReasoningEffort("low"), "low");
  assert.equal(sarvamReasoningEffort("medium"), undefined, "medium is Sarvam's default");
  assert.equal(sarvamReasoningEffort("high"), "high");
});

test("generate: nulls Sarvam documents as nullable end the reply instead of failing it", async () => {
  // Sarvam's usage sends `prompt_tokens_details: null` on a cache miss. Read as a schema
  // mismatch, it hung up the first live call right after the agent's opening line.
  fakeFetch(() =>
    sse([
      'data: {"id":"c2","choices":[{"index":0,"delta":{"role":"assistant","content":"Namaste.","tool_calls":null,"reasoning_content":null},"finish_reason":null}]}',
      'data: {"id":"c2","choices":[{"index":0,"delta":{"content":null},"finish_reason":"stop"}],"usage":{"prompt_tokens":40,"completion_tokens":3,"total_tokens":43,"prompt_tokens_details":null,"completion_tokens_details":null}}',
      "data: [DONE]",
    ]),
  );

  assert.deepEqual(await generate(), [
    { type: "text_delta", text: "Namaste." },
    { type: "done", reason: "stop", usage: { promptTokens: 40, completionTokens: 3 } },
  ]);
});

test("generate: a tool call whose fragments spell missing fields as null", async () => {
  fakeFetch(() =>
    sse([
      'data: {"id":"c3","choices":[{"index":0,"delta":{"content":null,"tool_calls":[{"index":0,"id":"call_s3","type":"function","function":{"name":"lookup_order","arguments":null}}]},"finish_reason":null}]}',
      'data: {"id":"c3","choices":[{"index":0,"delta":{"content":null,"tool_calls":[{"index":0,"id":null,"type":null,"function":{"name":null,"arguments":"{\\"order\\":\\"7\\"}"}}]},"finish_reason":null}]}',
      'data: {"id":"c3","choices":[{"index":0,"delta":{"content":null,"tool_calls":null},"finish_reason":"tool_calls"}]}',
      "data: [DONE]",
    ]),
  );

  assert.deepEqual(await generate(), [
    {
      type: "tool_call",
      call: { id: "call_s3", name: "lookup_order", argumentsJson: '{"order":"7"}' },
    },
    { type: "done", reason: "tool_calls" },
  ]);
});

test("generate: an unrecognised chunk names the offending field in the error's details", async () => {
  fakeFetch(() => sse(['data: {"id":"c4","choices":[{"index":0,"delta":{"content":42}}]}']));
  const [event] = await generate();
  const details = event?.type === "error" ? event.error.details : undefined;
  assert.match(String(details?.["issues"]), /^choices\.0\.delta\.content: /);
});

test("generate: a rejected key is a credential error event", async () => {
  fakeFetch(() => new Response('{"error":{"message":"Invalid API key"}}', { status: 403 }));
  const [event] = await generate();
  assert.equal(event?.type === "error" ? event.error.code : undefined, "credential_missing");
});

test("verify: one-token completion with the key, since Sarvam has no models list", async () => {
  const requests = fakeFetch(() => Response.json({ choices: [] }));
  const result = await verifyCredentials({
    kind: "llm",
    providerId: "sarvam",
    credentials: { apiKey: "sarvam-key" },
  });
  assert.deepEqual(result, { ok: true, value: { status: "verified" } });
  assert.equal(requests[0]?.method, "POST");
  assert.equal(requests[0]?.url, "https://api.sarvam.ai/v1/chat/completions");
  assert.equal(requests[0]?.headers["authorization"], "Bearer sarvam-key");
  assert.deepEqual(z.object({ max_tokens: z.number() }).parse(requests[0]?.body).max_tokens, 1);
});

test("verify: a bad key fails the probe", async () => {
  fakeFetch(() => new Response("Unauthorized", { status: 401 }));
  const result = await verifyCredentials({
    kind: "llm",
    providerId: "sarvam",
    credentials: { apiKey: "bad" },
  });
  assert.equal(result.ok, false);
});

test("verify: the one Sarvam key can be tested from every kind it serves", () => {
  assert.equal(canVerify("llm", "sarvam"), true);
  assert.equal(canVerify("stt", "sarvam"), true);
  assert.equal(canVerify("tts", "sarvam"), true);
});
