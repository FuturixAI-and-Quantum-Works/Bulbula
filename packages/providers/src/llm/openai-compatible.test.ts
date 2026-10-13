import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import type { LlmConfig } from "@voxai/core";
import { z } from "zod";
import type { Credentials, LlmEvent, LlmToolDefinition } from "../types";
import { verifyCredentials } from "../verify";
import { llmFor } from "./registry";

/**
 * The OpenAI-compatible providers, end to end through the registry and a faked
 * network.
 *
 * Each stream below follows the vendor's documented chunk shape, including the parts
 * that differ from OpenAI: Groq's `x_groq` envelope, OpenRouter's SSE comment
 * keepalives, Azure's leading content-filter chunk, Ollama's whole tool calls, and
 * Mistral's index-0 calls with usage on the last chunk.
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

/** Replaces `fetch` with one that answers every request with `respond`, and records it. */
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

/** An SSE response made of these lines, one network read per line. */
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
  provider: "groq",
  model: "llama-3.3-70b-versatile",
  maxTokens: 250,
  temperature: 0.2,
  topP: 0.9,
  presencePenalty: 0,
  frequencyPenalty: 0,
} satisfies LlmConfig;

const lookupTool: LlmToolDefinition = {
  name: "lookup_order",
  description: "Find an order by number.",
  parameters: { type: "object", properties: { order: { type: "string" } } },
};

async function run(params: {
  readonly provider: string;
  readonly model: string;
  readonly credentials: Credentials;
}): Promise<readonly LlmEvent[]> {
  const adapter = llmFor(params.provider);
  assert.ok(adapter, `${params.provider} has an adapter`);
  const events: LlmEvent[] = [];
  for await (const event of adapter.generate({
    config: { ...config, provider: params.provider, model: params.model },
    credentials: params.credentials,
    messages: [{ role: "user", content: "Where is order 42?" }],
    tools: [lookupTool],
    signal: new AbortController().signal,
  })) {
    events.push(event);
  }
  return events;
}

const bodySchema = z.object({
  model: z.string(),
  stream: z.literal(true),
  stream_options: z.object({ include_usage: z.boolean() }).optional(),
  tools: z.array(z.object({ type: z.literal("function") })).optional(),
});

test("groq: bearer key, Groq's base URL, and fragmented parallel tool calls", async () => {
  const requests = fakeFetch(() =>
    sse([
      'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","model":"llama-3.3-70b-versatile","choices":[{"index":0,"delta":{"role":"assistant","content":null},"finish_reason":null}],"x_groq":{"id":"req_1"}}',
      'data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{"content":"Checking."},"finish_reason":null}]}',
      'data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_a","type":"function","function":{"name":"lookup_order","arguments":""}}]},"finish_reason":null}]}',
      'data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"id":"call_b","type":"function","function":{"name":"lookup_order","arguments":"{\\"order\\":\\"43\\"}"}}]},"finish_reason":null}]}',
      'data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"order\\":\\"42\\"}"}}]},"finish_reason":null}]}',
      'data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"x_groq":{"id":"req_1","usage":{"prompt_tokens":80,"completion_tokens":30}}}',
      'data: {"id":"chatcmpl-1","choices":[],"usage":{"prompt_tokens":80,"completion_tokens":30,"total_tokens":110}}',
      "data: [DONE]",
    ]),
  );

  const events = await run({
    provider: "groq",
    model: "llama-3.3-70b-versatile",
    credentials: { apiKey: "gsk_test" },
  });

  const [request] = requests;
  assert.equal(request?.url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(request?.headers["authorization"], "Bearer gsk_test");
  const body = bodySchema.parse(request?.body);
  assert.equal(body.model, "llama-3.3-70b-versatile");
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.equal(body.tools?.length, 1);

  assert.deepEqual(events, [
    { type: "text_delta", text: "Checking." },
    {
      type: "tool_call",
      call: { id: "call_a", name: "lookup_order", argumentsJson: '{"order":"42"}' },
    },
    {
      type: "tool_call",
      call: { id: "call_b", name: "lookup_order", argumentsJson: '{"order":"43"}' },
    },
    { type: "done", reason: "tool_calls", usage: { promptTokens: 80, completionTokens: 30 } },
  ]);
});

test("openrouter: OpenRouter's base URL, and its comment keepalives are skipped", async () => {
  const requests = fakeFetch(() =>
    sse([
      ": OPENROUTER PROCESSING",
      ": OPENROUTER PROCESSING",
      'data: {"id":"gen-1","provider":"Anthropic","model":"anthropic/claude-sonnet-5","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null,"native_finish_reason":null}]}',
      'data: {"id":"gen-1","choices":[{"index":0,"delta":{"role":"assistant","content":null,"tool_calls":[{"index":0,"id":"toolu_01","type":"function","function":{"name":"lookup_order","arguments":""}}]},"finish_reason":null}]}',
      'data: {"id":"gen-1","choices":[{"index":0,"delta":{"role":"assistant","content":null,"tool_calls":[{"index":0,"type":"function","function":{"arguments":"{\\"order\\": \\"42\\"}"}}]},"finish_reason":null}]}',
      'data: {"id":"gen-1","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":"tool_calls","native_finish_reason":"tool_use"}]}',
      'data: {"id":"gen-1","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}],"usage":{"prompt_tokens":120,"completion_tokens":18,"total_tokens":138,"prompt_tokens_details":{"cached_tokens":64}}}',
      "data: [DONE]",
    ]),
  );

  const events = await run({
    provider: "openrouter",
    model: "anthropic/claude-sonnet-5",
    credentials: { apiKey: "sk-or-test" },
  });

  assert.equal(requests[0]?.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(requests[0]?.headers["authorization"], "Bearer sk-or-test");
  assert.deepEqual(events, [
    {
      type: "tool_call",
      call: { id: "toolu_01", name: "lookup_order", argumentsJson: '{"order": "42"}' },
    },
    {
      type: "done",
      reason: "tool_calls",
      usage: { promptTokens: 120, completionTokens: 18, cachedPromptTokens: 64 },
    },
  ]);
});

test("custom without a key: the stored base URL, and no authorization header", async () => {
  const requests = fakeFetch(() =>
    sse([
      'data: {"id":"chatcmpl-7","object":"chat.completion.chunk","model":"llama3.2","system_fingerprint":"fp_ollama","choices":[{"index":0,"delta":{"role":"assistant","content":"","tool_calls":[{"id":"call_x1","index":0,"type":"function","function":{"name":"lookup_order","arguments":"{\\"order\\":\\"42\\"}"}}]},"finish_reason":null}]}',
      'data: {"id":"chatcmpl-7","object":"chat.completion.chunk","model":"llama3.2","system_fingerprint":"fp_ollama","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":"tool_calls"}]}',
      'data: {"id":"chatcmpl-7","object":"chat.completion.chunk","model":"llama3.2","system_fingerprint":"fp_ollama","choices":[],"usage":{"prompt_tokens":61,"completion_tokens":19,"total_tokens":80}}',
      "data: [DONE]",
    ]),
  );

  const events = await run({
    provider: "custom",
    model: "llama3.2",
    credentials: { baseUrl: "http://localhost:11434/v1/" },
  });

  assert.equal(requests[0]?.url, "http://localhost:11434/v1/chat/completions");
  assert.equal("authorization" in (requests[0]?.headers ?? {}), false);
  assert.equal(bodySchema.parse(requests[0]?.body).model, "llama3.2");
  assert.deepEqual(events, [
    {
      type: "tool_call",
      call: { id: "call_x1", name: "lookup_order", argumentsJson: '{"order":"42"}' },
    },
    { type: "done", reason: "tool_calls", usage: { promptTokens: 61, completionTokens: 19 } },
  ]);
});

test("custom with a key: sends it as a bearer token", async () => {
  const requests = fakeFetch(() => sse(["data: [DONE]"]));
  await run({
    provider: "custom",
    model: "meta-llama/Llama-3.1-8B-Instruct",
    credentials: { baseUrl: "https://vllm.internal:8000/v1", apiKey: "token-abc" },
  });
  assert.equal(requests[0]?.headers["authorization"], "Bearer token-abc");
});

test("custom: a base URL that is not http is refused before any request", async () => {
  const requests = fakeFetch(() => sse(["data: [DONE]"]));
  const events = await run({
    provider: "custom",
    model: "llama3.2",
    credentials: { baseUrl: "localhost:11434" },
  });
  assert.equal(requests.length, 0);
  assert.equal(events[0]?.type, "error");
});

test("azure-openai: v1 path, api-key header, and the deployment as the model", async () => {
  const requests = fakeFetch(() =>
    sse([
      'data: {"choices":[],"created":0,"id":"","model":"","object":"","prompt_filter_results":[{"prompt_index":0,"content_filter_results":{"hate":{"filtered":false,"severity":"safe"}}}]}',
      'data: {"choices":[{"content_filter_results":{},"delta":{"content":"","refusal":null,"role":"assistant"},"finish_reason":null,"index":0,"logprobs":null}],"created":1760000000,"id":"chatcmpl-az","model":"gpt-4.1-mini-2025-04-14","object":"chat.completion.chunk"}',
      'data: {"choices":[{"content_filter_results":{},"delta":{"tool_calls":[{"function":{"arguments":"","name":"lookup_order"},"id":"call_az","index":0,"type":"function"}]},"finish_reason":null,"index":0,"logprobs":null}],"created":1760000000,"id":"chatcmpl-az","model":"gpt-4.1-mini-2025-04-14","object":"chat.completion.chunk"}',
      'data: {"choices":[{"content_filter_results":{},"delta":{"tool_calls":[{"function":{"arguments":"{\\"order\\":\\"42\\"}"},"index":0}]},"finish_reason":null,"index":0,"logprobs":null}],"created":1760000000,"id":"chatcmpl-az","model":"gpt-4.1-mini-2025-04-14","object":"chat.completion.chunk"}',
      'data: {"choices":[{"content_filter_results":{},"delta":{},"finish_reason":"tool_calls","index":0,"logprobs":null}],"created":1760000000,"id":"chatcmpl-az","model":"gpt-4.1-mini-2025-04-14","object":"chat.completion.chunk","usage":null}',
      'data: {"choices":[],"created":1760000000,"id":"chatcmpl-az","model":"gpt-4.1-mini-2025-04-14","object":"chat.completion.chunk","usage":{"completion_tokens":17,"prompt_tokens":90,"total_tokens":107}}',
      "data: [DONE]",
    ]),
  );

  const events = await run({
    provider: "azure-openai",
    model: "support-mini",
    // Pasted with the v1 suffix and a trailing slash, as the Azure portal shows it.
    credentials: {
      apiKey: "azure-key",
      endpoint: "https://contoso.openai.azure.com/openai/v1/",
    },
  });

  const [request] = requests;
  assert.equal(request?.url, "https://contoso.openai.azure.com/openai/v1/chat/completions");
  assert.equal(request?.headers["api-key"], "azure-key");
  assert.equal("authorization" in (request?.headers ?? {}), false);
  assert.equal(bodySchema.parse(request?.body).model, "support-mini");
  assert.deepEqual(events, [
    {
      type: "tool_call",
      call: { id: "call_az", name: "lookup_order", argumentsJson: '{"order":"42"}' },
    },
    { type: "done", reason: "tool_calls", usage: { promptTokens: 90, completionTokens: 17 } },
  ]);
});

test("azure-openai: a dated api-version left on an old credential is not sent to v1", async () => {
  const requests = fakeFetch(() => sse(["data: [DONE]"]));
  await run({
    provider: "azure-openai",
    model: "support-mini",
    credentials: {
      apiKey: "azure-key",
      endpoint: "https://contoso.openai.azure.com",
      apiVersion: "2024-10-21",
    },
  });
  assert.equal(requests[0]?.url, "https://contoso.openai.azure.com/openai/v1/chat/completions");
});

test("mistral: no stream_options, and two whole calls at index 0 stay two calls", async () => {
  const requests = fakeFetch(() =>
    sse([
      'data: {"id":"cmpl-m","object":"chat.completion.chunk","created":1760000000,"model":"mistral-small-latest","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}',
      'data: {"id":"cmpl-m","object":"chat.completion.chunk","created":1760000000,"model":"mistral-small-latest","choices":[{"index":0,"delta":{"tool_calls":[{"id":"D681PevKs","function":{"name":"lookup_order","arguments":"{\\"order\\": \\"42\\"}"},"index":0}]},"finish_reason":null}]}',
      'data: {"id":"cmpl-m","object":"chat.completion.chunk","created":1760000000,"model":"mistral-small-latest","choices":[{"index":0,"delta":{"tool_calls":[{"id":"Q2xd9aBnm","function":{"name":"lookup_order","arguments":"{\\"order\\": \\"43\\"}"},"index":0}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":95,"total_tokens":131,"completion_tokens":36}}',
      "data: [DONE]",
    ]),
  );

  const events = await run({
    provider: "mistral",
    model: "mistral-small-latest",
    credentials: { apiKey: "mistral-key" },
  });

  assert.equal(requests[0]?.url, "https://api.mistral.ai/v1/chat/completions");
  assert.equal(bodySchema.parse(requests[0]?.body).stream_options, undefined);
  assert.deepEqual(events, [
    {
      type: "tool_call",
      call: { id: "D681PevKs", name: "lookup_order", argumentsJson: '{"order": "42"}' },
    },
    {
      type: "tool_call",
      call: { id: "Q2xd9aBnm", name: "lookup_order", argumentsJson: '{"order": "43"}' },
    },
    { type: "done", reason: "tool_calls", usage: { promptTokens: 95, completionTokens: 36 } },
  ]);
});

test("a hosted provider with no key fails as a missing credential, without a request", async () => {
  const requests = fakeFetch(() => sse(["data: [DONE]"]));
  const events = await run({ provider: "groq", model: "llama-3.1-8b-instant", credentials: {} });
  assert.equal(requests.length, 0);
  const [event] = events;
  assert.equal(event?.type === "error" ? event.error.code : undefined, "credential_missing");
});

test("a rejected key surfaces as a credential error, not a crash", async () => {
  fakeFetch(() => new Response('{"error":{"message":"Invalid API Key"}}', { status: 401 }));
  const events = await run({
    provider: "cerebras",
    model: "gpt-oss-120b",
    credentials: { apiKey: "bad" },
  });
  const [event] = events;
  assert.equal(event?.type === "error" ? event.error.code : undefined, "credential_missing");
});

// ------------------------------------------------------------ verification

const ok = () => new Response('{"data":[]}', { status: 200 });

const probes = [
  {
    provider: "groq",
    credentials: { apiKey: "k" },
    url: "https://api.groq.com/openai/v1/models",
    header: ["authorization", "Bearer k"],
  },
  {
    // OpenRouter serves /models to anyone, so it would pass any string.
    provider: "openrouter",
    credentials: { apiKey: "k" },
    url: "https://openrouter.ai/api/v1/key",
    header: ["authorization", "Bearer k"],
  },
  {
    provider: "deepseek",
    credentials: { apiKey: "k" },
    url: "https://api.deepseek.com/models",
    header: ["authorization", "Bearer k"],
  },
  {
    provider: "together",
    credentials: { apiKey: "k" },
    url: "https://api.together.ai/v1/models",
    header: ["authorization", "Bearer k"],
  },
  {
    provider: "fireworks",
    credentials: { apiKey: "k" },
    url: "https://api.fireworks.ai/inference/v1/models",
    header: ["authorization", "Bearer k"],
  },
  {
    provider: "cerebras",
    credentials: { apiKey: "k" },
    url: "https://api.cerebras.ai/v1/models",
    header: ["authorization", "Bearer k"],
  },
  {
    provider: "xai",
    credentials: { apiKey: "k" },
    url: "https://api.x.ai/v1/models",
    header: ["authorization", "Bearer k"],
  },
  {
    provider: "mistral",
    credentials: { apiKey: "k" },
    url: "https://api.mistral.ai/v1/models",
    header: ["authorization", "Bearer k"],
  },
  {
    provider: "azure-openai",
    credentials: { apiKey: "k", endpoint: "https://contoso.openai.azure.com/" },
    url: "https://contoso.openai.azure.com/openai/v1/models",
    header: ["api-key", "k"],
  },
] as const;

for (const probe of probes) {
  test(`verify ${probe.provider}: a GET to ${probe.url} with the key`, async () => {
    const requests = fakeFetch(ok);
    const result = await verifyCredentials({
      kind: "llm",
      providerId: probe.provider,
      credentials: probe.credentials,
    });
    assert.deepEqual(result, { ok: true, value: { status: "verified" } });
    assert.equal(requests[0]?.method, "GET");
    assert.equal(requests[0]?.url, probe.url);
    assert.equal(requests[0]?.headers[probe.header[0]], probe.header[1]);
  });
}

test("verify custom without a key: an unauthenticated reachability check", async () => {
  const requests = fakeFetch(ok);
  const result = await verifyCredentials({
    kind: "llm",
    providerId: "custom",
    credentials: { baseUrl: "http://localhost:11434/v1" },
  });
  assert.deepEqual(result, { ok: true, value: { status: "verified" } });
  assert.equal(requests[0]?.url, "http://localhost:11434/v1/models");
  assert.deepEqual(requests[0]?.headers, {});
});

test("verify custom: a server that is not running fails the check", async () => {
  mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed");
  });
  const result = await verifyCredentials({
    kind: "llm",
    providerId: "custom",
    credentials: { baseUrl: "http://localhost:11434/v1" },
  });
  assert.equal(result.ok, false);
});

test("verify custom: a server that wants a key fails the check", async () => {
  fakeFetch(() => new Response("Unauthorized", { status: 401 }));
  const result = await verifyCredentials({
    kind: "llm",
    providerId: "custom",
    credentials: { baseUrl: "https://vllm.internal/v1" },
  });
  assert.equal(result.ok, false);
});
