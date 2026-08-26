import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import type { LlmConfig } from "@voxai/core";
import {
  buildRequestBody,
  createToolBlockAccumulator,
  finishToolBlock,
  mapStopReason,
  parseEvent,
  supportsAdaptiveThinking,
  toAnthropicMessages,
  type AnthropicEvent,
} from "./anthropic";

/**
 * Tests for the Anthropic wire parsing.
 *
 * The payloads are the SSE events the Messages API actually emits, in the order it
 * emits them. The two behaviours worth protecting are that a tool call assembled
 * from `input_json_delta` fragments comes out as valid JSON, and that an event type
 * this adapter does not model is ignored rather than failing the call.
 */

/** Narrows a parse result to a known event, failing the test rather than the types. */
function expectEvent(payload: string): AnthropicEvent {
  const parsed = parseEvent(payload);
  assert.equal(parsed.kind, "event", `expected an event, got ${parsed.kind}`);
  // SAFETY: the assertion above established the variant; TypeScript cannot narrow
  // through `assert.equal`.
  return (parsed as { readonly event: AnthropicEvent }).event;
}

test("parseEvent: message_start carries the prompt tokens", () => {
  const event = expectEvent(
    '{"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"model":"claude-opus-5","usage":{"input_tokens":312,"output_tokens":1}}}',
  );
  assert.equal(event.type, "message_start");
  assert.equal(event.type === "message_start" ? event.message.usage?.input_tokens : 0, 312);
});

test("parseEvent: cache reads are picked up from message_start", () => {
  // A voice agent resends a long system prompt every turn, so this field is most
  // of the difference between a cheap agent and an expensive one.
  const event = expectEvent(
    '{"type":"message_start","message":{"usage":{"input_tokens":42,"cache_read_input_tokens":1180}}}',
  );
  assert.equal(
    event.type === "message_start" ? event.message.usage?.cache_read_input_tokens : 0,
    1180,
  );
});

test("parseEvent: a text delta yields its text", () => {
  const event = expectEvent(
    '{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Sure"}}',
  );
  assert.equal(event.type, "content_block_delta");
  assert.equal(
    event.type === "content_block_delta" && event.delta.type === "text_delta"
      ? event.delta.text
      : "",
    "Sure",
  );
});

test("parseEvent: message_delta carries the stop reason and output tokens", () => {
  const event = expectEvent(
    '{"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":27}}',
  );
  assert.equal(event.type === "message_delta" ? event.delta.stop_reason : "", "end_turn");
  assert.equal(event.type === "message_delta" ? event.usage?.output_tokens : 0, 27);
});

test("parseEvent: ping is a recognised event, not a failure", () => {
  assert.equal(expectEvent('{"type":"ping"}').type, "ping");
});

test("parseEvent: a thinking delta parses and is recognised", () => {
  // Adaptive-thinking models emit these by default. Treating one as an unknown
  // shape would fail every reply on a reasoning model.
  const event = expectEvent(
    '{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Let me"}}',
  );
  assert.equal(
    event.type === "content_block_delta" ? event.delta.type : "",
    "thinking_delta",
  );
});

test("parseEvent: an event type this adapter does not model is ignored", () => {
  // Anthropic adds event types over time. Failing on a new one breaks every call
  // the day it ships, so the discriminant is checked before the full schema.
  assert.equal(parseEvent('{"type":"some_future_event","payload":{"a":1}}').kind, "ignore");
});

test("parseEvent: a known event type with the wrong shape is malformed", () => {
  // The other half of the rule above: an event we *do* model, carrying a shape we
  // do not expect, is a real contract break and has to surface.
  assert.equal(
    parseEvent('{"type":"content_block_delta","index":"zero","delta":{}}').kind,
    "malformed",
  );
});

test("parseEvent: unparseable JSON is malformed rather than a throw", () => {
  assert.equal(parseEvent("{oops").kind, "malformed");
});

test("parseEvent: an error event parses with its type and message", () => {
  const event = expectEvent(
    '{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}',
  );
  assert.equal(event.type === "error" ? event.error.type : "", "overloaded_error");
});

// ------------------------------------------------ tool calls across fragments

test("tool blocks: a call is assembled from input_json_delta fragments", () => {
  // The real sequence: the id and name arrive up front in content_block_start,
  // then the arguments come as fragments that are not individually valid JSON.
  const accumulator = createToolBlockAccumulator();

  const start = expectEvent(
    '{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_01","name":"lookup_order","input":{}}}',
  );
  assert.equal(start.type, "content_block_start");
  if (start.type === "content_block_start" && start.content_block.type === "tool_use") {
    accumulator.set(start.index, {
      id: start.content_block.id,
      name: start.content_block.name,
      argumentsJson: "",
    });
  }

  for (const fragment of ['{"order', '_id":"A-', '123"}']) {
    const draft = accumulator.get(1);
    assert.notEqual(draft, undefined);
    if (draft !== undefined) draft.argumentsJson += fragment;
  }

  const call = finishToolBlock(accumulator, 1);
  assert.equal(call?.id, "toolu_01");
  assert.equal(call?.name, "lookup_order");
  assert.equal(call?.argumentsJson, '{"order_id":"A-123"}');
  assert.deepEqual(JSON.parse(call?.argumentsJson ?? ""), { order_id: "A-123" });
});

test("finishToolBlock: a no-parameter tool gets an empty object, not an empty string", () => {
  // A tool like end_call streams no argument deltas at all. "" would make the
  // engine's JSON.parse throw on a perfectly valid call.
  const accumulator = createToolBlockAccumulator();
  accumulator.set(0, { id: "toolu_2", name: "end_call", argumentsJson: "" });
  assert.equal(finishToolBlock(accumulator, 0)?.argumentsJson, "{}");
});

test("finishToolBlock: a text block's index yields nothing", () => {
  // content_block_stop fires for text blocks too, and must not invent a tool call.
  const accumulator = createToolBlockAccumulator();
  assert.equal(finishToolBlock(accumulator, 0), undefined);
});

test("finishToolBlock: a drained block is not emitted twice", () => {
  const accumulator = createToolBlockAccumulator();
  accumulator.set(0, { id: "toolu_3", name: "check", argumentsJson: "{}" });
  assert.notEqual(finishToolBlock(accumulator, 0), undefined);
  assert.equal(finishToolBlock(accumulator, 0), undefined);
});

// ------------------------------------------------------------- stop reasons

test("mapStopReason: maps the reasons Anthropic sends", () => {
  assert.equal(mapStopReason("end_turn").reason, "stop");
  assert.equal(mapStopReason("max_tokens").reason, "length");
  assert.equal(mapStopReason("tool_use").reason, "tool_calls");
  assert.equal(mapStopReason("refusal").reason, "content_filter");
  assert.equal(mapStopReason("stop_sequence").reason, "stop");
});

test("mapStopReason: pause_turn is treated as pending tool work", () => {
  // Treating it as completion would drop a reply mid-sentence.
  assert.equal(mapStopReason("pause_turn").reason, "tool_calls");
});

test("mapStopReason: an unknown or absent reason is normal completion", () => {
  assert.equal(mapStopReason("brand_new_reason").reason, "stop");
  assert.equal(mapStopReason(null).reason, "stop");
});

// --------------------------------------------------------- message mapping

test("toAnthropicMessages: the system prompt is hoisted out of the message list", () => {
  // Anthropic rejects a `system` role inside `messages`.
  const mapped = toAnthropicMessages([
    { role: "system", content: "You are a support agent." },
    { role: "user", content: "Hello" },
  ]);
  assert.equal(mapped.system, "You are a support agent.");
  assert.equal(mapped.messages.length, 1);
  assert.equal(mapped.messages[0]?.role, "user");
});

test("toAnthropicMessages: two system turns are joined, not dropped", () => {
  // The engine passes a per-call suffix as a second system turn.
  const mapped = toAnthropicMessages([
    { role: "system", content: "Base prompt." },
    { role: "system", content: "Caller is a returning customer." },
    { role: "user", content: "Hi" },
  ]);
  assert.equal(mapped.system, "Base prompt.\n\nCaller is a returning customer.");
});

test("toAnthropicMessages: consecutive tool results merge into one user message", () => {
  // Splitting them degrades parallel tool calling on later turns, which on a call
  // means two sequential round trips where there was one.
  const mapped = toAnthropicMessages([
    { role: "user", content: "Check stock and price" },
    {
      role: "assistant",
      content: "",
      toolCalls: [
        { id: "toolu_1", name: "stock", argumentsJson: '{"sku":"A"}' },
        { id: "toolu_2", name: "price", argumentsJson: '{"sku":"A"}' },
      ],
    },
    { role: "tool", toolCallId: "toolu_1", toolName: "stock", content: "12" },
    { role: "tool", toolCallId: "toolu_2", toolName: "price", content: "9.99" },
  ]);

  const last = mapped.messages.at(-1);
  assert.equal(last?.role, "user");
  assert.equal(last?.content.length, 2);
  assert.deepEqual(
    last?.content.map((block) => block.type),
    ["tool_result", "tool_result"],
  );
});

test("toAnthropicMessages: a tool result never merges into a real user utterance", () => {
  const mapped = toAnthropicMessages([
    { role: "user", content: "What is my balance?" },
    { role: "tool", toolCallId: "toolu_1", toolName: "balance", content: "42" },
  ]);
  assert.equal(mapped.messages.length, 2);
  assert.equal(mapped.messages[0]?.content[0]?.type, "text");
  assert.equal(mapped.messages[1]?.content[0]?.type, "tool_result");
});

test("toAnthropicMessages: an empty assistant turn sends no empty text block", () => {
  // Anthropic rejects an empty text block outright.
  const mapped = toAnthropicMessages([
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "toolu_1", name: "lookup", argumentsJson: "{}" }],
    },
  ]);
  assert.deepEqual(
    mapped.messages[0]?.content.map((block) => block.type),
    ["tool_use"],
  );
});

test("toAnthropicMessages: tool_use blocks come after text in an assistant turn", () => {
  const mapped = toAnthropicMessages([
    {
      role: "assistant",
      content: "Let me check.",
      toolCalls: [{ id: "toolu_1", name: "lookup", argumentsJson: "{}" }],
    },
  ]);
  assert.deepEqual(
    mapped.messages[0]?.content.map((block) => block.type),
    ["text", "tool_use"],
  );
});

test("toAnthropicMessages: tool arguments are sent as an object, not a string", () => {
  // Anthropic takes parsed JSON in `input`; a string is rejected.
  const mapped = toAnthropicMessages([
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "toolu_1", name: "lookup", argumentsJson: '{"id":7}' }],
    },
  ]);
  const block = mapped.messages[0]?.content[0];
  assert.equal(block?.type, "tool_use");
  assert.deepEqual(block?.type === "tool_use" ? block.input : null, { id: 7 });
});

test("toAnthropicMessages: malformed replayed arguments become an empty object", () => {
  // This is a replay of a call the engine already executed, so failing the turn
  // here would lose a completed exchange over a value nothing will read again.
  const mapped = toAnthropicMessages([
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "toolu_1", name: "lookup", argumentsJson: "{broken" }],
    },
  ]);
  const block = mapped.messages[0]?.content[0];
  assert.deepEqual(block?.type === "tool_use" ? block.input : null, {});
});

// --------------------------------------------------------- request assembly

const baseConfig = {
  provider: "anthropic",
  model: "claude-sonnet-5",
  maxTokens: 250,
  temperature: 0.2,
  topP: 0.9,
  presencePenalty: 0,
  frequencyPenalty: 0,
} satisfies LlmConfig;

const requestSchema = z.object({
  model: z.string(),
  max_tokens: z.number(),
  stream: z.boolean(),
  system: z.string().optional(),
  temperature: z.number().optional(),
  top_p: z.number().optional(),
  top_k: z.number().optional(),
  thinking: z.object({ type: z.string() }).optional(),
  tools: z.array(z.object({ name: z.string(), input_schema: z.unknown() })).optional(),
});

function bodyOf(config: LlmConfig): z.infer<typeof requestSchema> {
  const body = buildRequestBody({ config, messages: [{ role: "user", content: "hi" }] });
  return requestSchema.parse(JSON.parse(body));
}

test("buildRequestBody: sampling parameters are sent when thinking is off", () => {
  const body = bodyOf(baseConfig);
  assert.equal(body.temperature, 0.2);
  assert.equal(body.top_p, 0.9);
  assert.equal(body.thinking, undefined);
  assert.equal(body.max_tokens, 250);
});

test("buildRequestBody: adaptive thinking replaces the sampling parameters", () => {
  // Anthropic rejects temperature and top_p outright once thinking is on.
  const body = bodyOf({ ...baseConfig, reasoningEffort: "low" });
  assert.deepEqual(body.thinking, { type: "adaptive" });
  assert.equal(body.temperature, undefined);
  assert.equal(body.top_p, undefined);
});

test("buildRequestBody: reasoningEffort 'none' leaves thinking off", () => {
  const body = bodyOf({ ...baseConfig, reasoningEffort: "none" });
  assert.equal(body.thinking, undefined);
  assert.equal(body.temperature, 0.2);
});

test("buildRequestBody: thinking is not sent to a model that rejects it", () => {
  // budget_tokens-era models 400 on `{type: "adaptive"}`.
  const body = bodyOf({
    ...baseConfig,
    model: "claude-haiku-4-5-20251001",
    reasoningEffort: "low",
  });
  assert.equal(body.thinking, undefined);
  assert.equal(body.temperature, 0.2);
});

test("buildRequestBody: topK is omitted when zero rather than sent as a floor", () => {
  assert.equal(bodyOf({ ...baseConfig, topK: 0 }).top_k, undefined);
  assert.equal(bodyOf({ ...baseConfig, topK: 40 }).top_k, 40);
});

test("buildRequestBody: tools use input_schema, not parameters", () => {
  const body = buildRequestBody({
    config: baseConfig,
    messages: [{ role: "user", content: "hi" }],
    tools: [
      {
        name: "end_call",
        description: "Ends the call.",
        parameters: { type: "object", properties: {} },
      },
    ],
  });
  const parsed = requestSchema.parse(JSON.parse(body));
  assert.equal(parsed.tools?.length, 1);
  assert.equal(parsed.tools?.[0]?.name, "end_call");
  assert.deepEqual(parsed.tools?.[0]?.input_schema, { type: "object", properties: {} });
});

test("supportsAdaptiveThinking: recognises the 4.6-and-later families", () => {
  for (const model of ["claude-opus-5", "claude-sonnet-5", "claude-opus-4-8"]) {
    assert.equal(supportsAdaptiveThinking(model), true, model);
  }
  assert.equal(supportsAdaptiveThinking("claude-haiku-4-5-20251001"), false);
});
