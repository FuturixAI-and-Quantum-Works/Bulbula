import assert from "node:assert/strict";
import { test } from "node:test";
import {
  accumulateToolCalls,
  buildRequestBody,
  createToolCallAccumulator,
  drainToolCalls,
  isReasoningModel,
  mapFinishReason,
  parseChunk,
  toOpenAiMessages,
  type ParsedDelta,
} from "./openai";
import type { LlmConfig } from "@voxai/core";
import { z } from "zod";

/**
 * Tests for the OpenAI wire parsing.
 *
 * Everything here is a pure function over a payload OpenAI actually sends, so the
 * whole streaming path is covered without a network or a key. The payloads are
 * copied from real streams rather than invented, which is the point: a schema that
 * only ever sees hand-written fixtures passes while rejecting production traffic.
 */

/** Narrows a parse result to a delta, failing the test rather than the type system. */
function expectDelta(payload: string): ParsedDelta {
  const parsed = parseChunk(payload);
  assert.equal(parsed.kind, "delta", `expected a delta, got ${parsed.kind}`);
  // SAFETY: the assertion above already established the variant; TypeScript cannot
  // narrow through `assert.equal`.
  return parsed as ParsedDelta;
}

test("parseChunk: the [DONE] sentinel ends the stream", () => {
  assert.equal(parseChunk("[DONE]").kind, "end");
});

test("parseChunk: a blank keepalive line is skipped, not treated as an error", () => {
  assert.equal(parseChunk("").kind, "skip");
});

test("parseChunk: the opening chunk carries a role and no content", () => {
  // OpenAI's first chunk has an empty delta. It must not be reported as text, or
  // every reply starts with a spurious empty token.
  const delta = expectDelta(
    '{"id":"chatcmpl-1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}',
  );
  assert.equal(delta.text, "");
  assert.equal(delta.finishReason, null);
});

test("parseChunk: a text delta yields its content", () => {
  const delta = expectDelta(
    '{"choices":[{"index":0,"delta":{"content":"Hello"},"finish_reason":null}]}',
  );
  assert.equal(delta.text, "Hello");
  assert.equal(delta.toolCalls, undefined);
});

test("parseChunk: a null content field is absent rather than the string 'null'", () => {
  // Several OpenAI-compatible endpoints send `content: null` on a tool-call chunk.
  // Reading it through unguarded appends "null" to the spoken reply.
  const delta = expectDelta('{"choices":[{"index":0,"delta":{"content":null}}]}');
  assert.equal(delta.text, undefined);
});

test("parseChunk: the final chunk carries a finish reason and an empty delta", () => {
  const delta = expectDelta('{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}');
  assert.equal(delta.finishReason, "stop");
  assert.equal(delta.text, undefined);
});

test("parseChunk: the usage chunk has no choices at all", () => {
  // This arrives after the finish reason, with `choices: []`. A schema requiring a
  // choice rejects it, and the call is then costed at zero.
  const delta = expectDelta(
    '{"choices":[],"usage":{"prompt_tokens":42,"completion_tokens":7,"total_tokens":49}}',
  );
  assert.deepEqual(delta.usage, { promptTokens: 42, completionTokens: 7 });
});

test("parseChunk: cached prompt tokens are reported when present", () => {
  const delta = expectDelta(
    '{"choices":[],"usage":{"prompt_tokens":900,"completion_tokens":12,"prompt_tokens_details":{"cached_tokens":768}}}',
  );
  assert.deepEqual(delta.usage, {
    promptTokens: 900,
    completionTokens: 12,
    cachedPromptTokens: 768,
  });
});

test("parseChunk: cachedPromptTokens is absent, not undefined, when unreported", () => {
  const delta = expectDelta('{"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2}}');
  // `exactOptionalPropertyTypes` distinguishes these, and so does the cost
  // calculation downstream.
  assert.equal(delta.usage !== undefined && "cachedPromptTokens" in delta.usage, false);
});

test("parseChunk: a mid-stream error payload is surfaced as an error", () => {
  const parsed = parseChunk('{"error":{"message":"model overloaded","type":"server_error"}}');
  assert.equal(parsed.kind, "error");
});

test("parseChunk: unparseable JSON is malformed rather than a throw", () => {
  assert.equal(parseChunk("{not json").kind, "malformed");
});

test("parseChunk: a payload failing the schema is malformed", () => {
  // `choices` as an object rather than an array is the shape a proxy sometimes
  // mangles a stream into.
  assert.equal(parseChunk('{"choices":{"delta":{"content":"hi"}}}').kind, "malformed");
});

// -------------------------------------------------- tool calls across chunks

test("accumulateToolCalls: assembles one call whose arguments span several chunks", () => {
  // The real streaming shape: the id and name arrive once, then the arguments come
  // as fragments that are not individually valid JSON.
  const chunks = [
    '{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_abc","type":"function","function":{"name":"lookup_order","arguments":""}}]}}]}',
    '{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"order"}}]}}]}',
    '{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"_id\\":\\"A"}}]}}]}',
    '{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"-123\\"}"}}]}}]}',
  ];

  const accumulator = createToolCallAccumulator();
  for (const chunk of chunks) {
    const delta = expectDelta(chunk);
    assert.notEqual(delta.toolCalls, undefined);
    accumulateToolCalls(accumulator, delta.toolCalls ?? []);
  }

  const calls = drainToolCalls(accumulator);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.id, "call_abc");
  assert.equal(calls[0]?.name, "lookup_order");
  assert.equal(calls[0]?.argumentsJson, '{"order_id":"A-123"}');
  // The assembled arguments must be valid JSON, which is the whole point of
  // buffering across chunks rather than parsing each one.
  assert.deepEqual(JSON.parse(calls[0]?.argumentsJson ?? ""), { order_id: "A-123" });
});

test("accumulateToolCalls: a later fragment does not blank out the name", () => {
  const accumulator = createToolCallAccumulator();
  accumulateToolCalls(accumulator, [
    { index: 0, id: "call_1", function: { name: "end_call", arguments: "" } },
  ]);
  // A fragment carrying only arguments, with no `function.name` key at all.
  accumulateToolCalls(accumulator, [{ index: 0, function: { arguments: "{}" } }]);

  const calls = drainToolCalls(accumulator);
  assert.equal(calls[0]?.name, "end_call");
  assert.equal(calls[0]?.id, "call_1");
});

test("drainToolCalls: two parallel calls are kept separate and ordered by index", () => {
  const accumulator = createToolCallAccumulator();
  // Interleaved, and index 1 seen before index 0 completes — which is what a model
  // requesting two tools in one turn actually produces.
  accumulateToolCalls(accumulator, [
    { index: 0, id: "call_a", function: { name: "check_stock", arguments: '{"sku"' } },
  ]);
  accumulateToolCalls(accumulator, [
    { index: 1, id: "call_b", function: { name: "get_price", arguments: '{"sku"' } },
  ]);
  accumulateToolCalls(accumulator, [{ index: 1, function: { arguments: ':"B"}' } }]);
  accumulateToolCalls(accumulator, [{ index: 0, function: { arguments: ':"A"}' } }]);

  const calls = drainToolCalls(accumulator);
  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls.map((call) => call.name),
    ["check_stock", "get_price"],
  );
  assert.equal(calls[0]?.argumentsJson, '{"sku":"A"}');
  assert.equal(calls[1]?.argumentsJson, '{"sku":"B"}');
});

test("drainToolCalls: a call with no arguments becomes an empty object", () => {
  // A no-parameter tool such as end_call streams a name and never any arguments.
  // Sending "" downstream makes `JSON.parse` throw in the engine.
  const accumulator = createToolCallAccumulator();
  accumulateToolCalls(accumulator, [{ index: 0, id: "call_x", function: { name: "end_call" } }]);
  assert.equal(drainToolCalls(accumulator)[0]?.argumentsJson, "{}");
});

test("drainToolCalls: a nameless fragment from a truncated stream is dropped", () => {
  const accumulator = createToolCallAccumulator();
  accumulateToolCalls(accumulator, [{ index: 0, function: { arguments: '{"a":' } }]);
  assert.deepEqual(drainToolCalls(accumulator), []);
});

test("drainToolCalls: a call with no id still gets one the engine can correlate", () => {
  const accumulator = createToolCallAccumulator();
  accumulateToolCalls(accumulator, [{ index: 0, function: { name: "transfer", arguments: "{}" } }]);
  assert.equal(drainToolCalls(accumulator)[0]?.id, "call_transfer");
});

test("accumulateToolCalls: whole calls that both claim index 0 stay two calls", () => {
  // Mistral sends each call whole and its schema defaults `index` to 0.
  const accumulator = createToolCallAccumulator();
  accumulateToolCalls(accumulator, [
    { index: 0, id: "aaaaaaaaa", function: { name: "lookup", arguments: '{"sku":"A"}' } },
  ]);
  accumulateToolCalls(accumulator, [
    { index: 0, id: "bbbbbbbbb", function: { name: "lookup", arguments: '{"sku":"B"}' } },
  ]);
  assert.deepEqual(
    drainToolCalls(accumulator).map((call) => [call.id, call.argumentsJson]),
    [
      ["aaaaaaaaa", '{"sku":"A"}'],
      ["bbbbbbbbb", '{"sku":"B"}'],
    ],
  );
});

test("accumulateToolCalls: fragments with no index continue the latest call", () => {
  const accumulator = createToolCallAccumulator();
  accumulateToolCalls(accumulator, [{ id: "call_1", function: { name: "lookup", arguments: "" } }]);
  accumulateToolCalls(accumulator, [{ function: { arguments: '{"sku":' } }]);
  accumulateToolCalls(accumulator, [{ function: { arguments: '"A"}' } }]);
  accumulateToolCalls(accumulator, [{ id: "call_2", function: { name: "end_call" } }]);
  assert.deepEqual(
    drainToolCalls(accumulator).map((call) => [call.name, call.argumentsJson]),
    [
      ["lookup", '{"sku":"A"}'],
      ["end_call", "{}"],
    ],
  );
});

test("parseChunk: typed content chunks yield only their text", () => {
  // Mistral's reasoning models stream content as typed chunks. Deliberation must not
  // be read aloud.
  const delta = expectDelta(
    '{"choices":[{"index":0,"delta":{"content":[{"type":"thinking","thinking":[]},{"type":"text","text":"Hi"}]},"finish_reason":null}]}',
  );
  assert.equal(delta.text, "Hi");
});

// ------------------------------------------------------------ finish reasons

test("mapFinishReason: maps every reason OpenAI sends", () => {
  assert.equal(mapFinishReason("stop").reason, "stop");
  assert.equal(mapFinishReason("length").reason, "length");
  assert.equal(mapFinishReason("tool_calls").reason, "tool_calls");
  assert.equal(mapFinishReason("content_filter").reason, "content_filter");
  // The legacy spelling, still sent by some OpenAI-compatible endpoints.
  assert.equal(mapFinishReason("function_call").reason, "tool_calls");
});

test("mapFinishReason: an unknown or absent reason is normal completion", () => {
  // A reply that finished is not a failure just because the provider invented a
  // new terminal state.
  assert.equal(mapFinishReason("something_new").reason, "stop");
  assert.equal(mapFinishReason(null).reason, "stop");
  assert.equal(mapFinishReason(undefined).reason, "stop");
});

// --------------------------------------------------------- request assembly

const baseConfig = {
  provider: "openai",
  model: "gpt-4.1-mini",
  maxTokens: 250,
  temperature: 0.2,
  topP: 0.9,
  presencePenalty: 0,
  frequencyPenalty: 0,
} satisfies LlmConfig;

/**
 * The request fields these tests assert on.
 *
 * Every field optional, because the point of most of these tests is that a field
 * is *absent* — sending `temperature` to a reasoning model is a 400, so "not
 * present" is the assertion rather than a value.
 */
const requestSchema = z.object({
  model: z.string(),
  stream_options: z.object({ include_usage: z.boolean() }).optional(),
  max_tokens: z.number().optional(),
  max_completion_tokens: z.number().optional(),
  temperature: z.number().optional(),
  top_p: z.number().optional(),
  presence_penalty: z.number().optional(),
  frequency_penalty: z.number().optional(),
  reasoning_effort: z.string().optional(),
  verbosity: z.string().optional(),
});

/** Parses a built body back, so assertions read against the wire shape. */
function bodyOf(config: LlmConfig, requestsStreamUsage = true): z.infer<typeof requestSchema> {
  const body = buildRequestBody({
    config,
    messages: [{ role: "user", content: "hi" }],
    requestsStreamUsage,
  });
  return requestSchema.parse(JSON.parse(body));
}

test("buildRequestBody: asks for usage when the provider takes stream_options", () => {
  assert.deepEqual(bodyOf(baseConfig).stream_options, { include_usage: true });
});

test("buildRequestBody: leaves stream_options out for a provider that does not take it", () => {
  // Mistral's API reference documents no stream_options field.
  assert.equal(
    "stream_options" in
      JSON.parse(
        buildRequestBody({
          config: baseConfig,
          messages: [{ role: "user", content: "hi" }],
          requestsStreamUsage: false,
        }),
      ),
    false,
  );
});

test("buildRequestBody: penalties are sent only when set", () => {
  const unset = bodyOf(baseConfig);
  assert.equal(unset.presence_penalty, undefined);
  assert.equal(unset.frequency_penalty, undefined);

  const set = bodyOf({ ...baseConfig, presencePenalty: 0.5, frequencyPenalty: -0.5 });
  assert.equal(set.presence_penalty, 0.5);
  assert.equal(set.frequency_penalty, -0.5);
});

test("buildRequestBody: a standard model gets max_tokens and the sampling knobs", () => {
  const body = bodyOf(baseConfig);
  assert.equal(body.max_tokens, 250);
  assert.equal(body.temperature, 0.2);
  assert.equal(body.top_p, 0.9);
  assert.equal(body.max_completion_tokens, undefined);
});

test("buildRequestBody: a reasoning model gets max_completion_tokens and no sampling", () => {
  // Sending `temperature` to a gpt-5 is a 400, which fails the whole turn.
  const body = bodyOf({ ...baseConfig, model: "gpt-5.6-sol" });
  assert.equal(body.max_completion_tokens, 250);
  assert.equal(body.max_tokens, undefined);
  assert.equal(body.temperature, undefined);
  assert.equal(body.top_p, undefined);
});

test("buildRequestBody: reasoningEffort and verbosity only reach models that accept them", () => {
  const reasoning = bodyOf({
    ...baseConfig,
    model: "gpt-5.6-sol",
    reasoningEffort: "low",
    verbosity: "low",
  });
  assert.equal(reasoning.reasoning_effort, "low");
  assert.equal(reasoning.verbosity, "low");

  // The same config on a non-reasoning model must not carry them, or the request
  // is rejected outright.
  const standard = bodyOf({ ...baseConfig, reasoningEffort: "low", verbosity: "low" });
  assert.equal(standard.reasoning_effort, undefined);
  assert.equal(standard.verbosity, undefined);
});

test("isReasoningModel: recognises the reasoning families and nothing else", () => {
  for (const model of ["gpt-5.6-sol", "gpt-5.5", "o1-mini", "o3", "o4-mini"]) {
    assert.equal(isReasoningModel(model), true, model);
  }
  for (const model of ["gpt-4.1", "gpt-4.1-mini", "gpt-4o-mini"]) {
    assert.equal(isReasoningModel(model), false, model);
  }
});

test("toOpenAiMessages: a tool result carries its call id, not its name", () => {
  const [message] = toOpenAiMessages([
    { role: "tool", toolCallId: "call_1", toolName: "lookup", content: '{"ok":true}' },
  ]);
  assert.deepEqual(message, {
    role: "tool",
    tool_call_id: "call_1",
    content: '{"ok":true}',
  });
});

test("toOpenAiMessages: a tool-call-only assistant turn sends null content", () => {
  // OpenAI rejects an assistant message with both "" content and tool calls.
  const [message] = toOpenAiMessages([
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "call_1", name: "lookup", argumentsJson: "{}" }],
    },
  ]);
  assert.deepEqual(message, {
    role: "assistant",
    content: null,
    tool_calls: [{ id: "call_1", type: "function", function: { name: "lookup", arguments: "{}" } }],
  });
});

test("toOpenAiMessages: a plain assistant turn has no tool_calls key", () => {
  const [message] = toOpenAiMessages([{ role: "assistant", content: "Sure." }]);
  assert.deepEqual(message, { role: "assistant", content: "Sure." });
});
