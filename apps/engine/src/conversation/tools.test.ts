import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultAgentConfig,
  type AgentConfig,
  type BuiltinToolKind,
  type HttpBinding,
  type JsonValue,
  type Tool,
} from "@voxai/core";
import { fillTemplate, placeholdersIn, resolveRequest, templateValues } from "./tool-template.js";
import { executeTool, parseToolArguments, toolDefinition, type ToolFetch } from "./tools.js";

// ------------------------------------------------------------------ templating

test("fills placeholders from the model's arguments", () => {
  const values = templateValues({
    variables: {},
    toolArguments: { orderId: "A-1234" },
  });
  const filled = fillTemplate("https://api.example.com/orders/{orderId}", values, "url");

  assert.equal(filled.ok, true);
  assert.equal(filled.ok && filled.value, "https://api.example.com/orders/A-1234");
});

test("model arguments win over campaign variables of the same name", () => {
  // A campaign variable should not shadow the order id the model just extracted from the
  // conversation.
  const values = templateValues({
    variables: { orderId: "from-csv" },
    toolArguments: { orderId: "from-model" },
  });

  assert.equal(values["orderId"], "from-model");
});

test("context variables fill placeholders the model never saw", () => {
  const values = templateValues({
    variables: { customerName: "Priya" },
    toolArguments: {},
  });
  const filled = fillTemplate("Hello {customerName}", values, "raw");

  assert.equal(filled.ok && filled.value, "Hello Priya");
});

test("a missing placeholder fails rather than sending an empty value", () => {
  // An empty order id in a URL path silently requests a different endpoint; in a query
  // parameter it usually returns the whole collection.
  const filled = fillTemplate(
    "/orders/{orderId}",
    templateValues({ variables: {}, toolArguments: {} }),
    "url",
  );

  assert.equal(filled.ok, false);
  assert.equal(filled.ok === false && filled.error.code, "invalid_input");
  // The name is named so the message is actionable.
  assert.match(filled.ok === false ? filled.error.message : "", /orderId/);
});

test("the error names the missing placeholders and never a filled value", () => {
  const filled = fillTemplate(
    "/{a}/{b}",
    templateValues({ variables: {}, toolArguments: { secretToken: "sk-live-1234" } }),
    "url",
  );

  assert.equal(filled.ok, false);
  const error = filled.ok === false ? filled.error : null;
  assert.equal(error?.details?.["missing"], "a,b");
  // `details` is logged and returned over the API, so a substituted value must never
  // reach it.
  assert.equal(JSON.stringify(error?.details).includes("sk-live"), false);
});

test("a value containing & is percent-encoded in a URL", () => {
  // Unencoded, a company name of `A&B Ltd` turns one query parameter into two and
  // silently corrupts the request.
  const values = templateValues({ variables: {}, toolArguments: { company: "A&B Ltd?x=1" } });
  const filled = fillTemplate("https://api.example.com/{company}", values, "url");

  assert.equal(filled.ok && filled.value, "https://api.example.com/A%26B%20Ltd%3Fx%3D1");
});

test("a value containing braces cannot introduce a new placeholder", () => {
  // Single-pass substitution is what makes this inert. An iterative implementation would
  // fill `{apiKey}` on a second pass, letting a model reach a variable it was never given.
  const values = templateValues({
    variables: { apiKey: "sk-live-secret" },
    toolArguments: { note: "{apiKey}" },
  });
  const filled = fillTemplate("/log/{note}", values, "raw");

  assert.equal(filled.ok && filled.value, "/log/{apiKey}");
  assert.equal(filled.ok && filled.value.includes("sk-live-secret"), false);
});

test("non-string arguments are stringified rather than dropped", () => {
  const values = templateValues({
    variables: {},
    toolArguments: { count: 3, urgent: true, missing: null, tags: ["a", "b"] },
  });

  assert.equal(values["count"], "3");
  assert.equal(values["urgent"], "true");
  assert.equal(values["missing"], "");
  assert.equal(values["tags"], '["a","b"]');
});

test("placeholder names are reported once, in first-appearance order", () => {
  assert.deepEqual(placeholdersIn("/{b}/{a}/{b}"), ["b", "a"]);
  assert.deepEqual(placeholdersIn("/static/path"), []);
});

// ------------------------------------------------------- resolving a request

/** A GET binding with the schema's own defaults. */
function binding(overrides: Partial<HttpBinding> = {}): HttpBinding {
  return {
    method: "GET",
    url: "https://api.example.com/orders/{orderId}",
    headers: {},
    query: {},
    timeoutMs: 5_000,
    argumentsIn: "none",
    ...overrides,
  };
}

test("query values are encoded exactly once", () => {
  const resolved = resolveRequest(
    binding({ url: "https://api.example.com/search", query: { name: "{company}" } }),
    templateValues({ variables: {}, toolArguments: { company: "A&B Ltd" } }),
  );

  assert.equal(resolved.ok, true);
  // `URLSearchParams` encodes on serialisation, so the template is filled raw. Filling it
  // with "url" first would produce `A%2526B`.
  assert.equal(resolved.ok && resolved.value.url, "https://api.example.com/search?name=A%26B+Ltd");
});

test("query parameters append to a URL that already has one", () => {
  const resolved = resolveRequest(
    binding({ url: "https://api.example.com/search?tenant=acme", query: { q: "{term}" } }),
    templateValues({ variables: {}, toolArguments: { term: "boots" } }),
  );

  const url = resolved.ok ? new URL(resolved.value.url) : null;
  assert.equal(url?.searchParams.get("tenant"), "acme");
  assert.equal(url?.searchParams.get("q"), "boots");
});

test("a JSON body keeps its types and fills only its strings", () => {
  const resolved = resolveRequest(
    binding({
      method: "POST",
      url: "https://api.example.com/bookings",
      body: {
        name: "{customerName}",
        partySize: 4,
        confirmed: false,
        nested: { ref: "{orderId}" },
      },
    }),
    templateValues({
      variables: { customerName: "Priya" },
      toolArguments: { orderId: "A-1234" },
    }),
  );

  assert.equal(resolved.ok, true);
  const parsed: JsonValue = JSON.parse(resolved.ok ? (resolved.value.body ?? "") : "null");
  // Numbers and booleans stay typed rather than being stringified.
  assert.deepEqual(parsed, {
    name: "Priya",
    partySize: 4,
    confirmed: false,
    nested: { ref: "A-1234" },
  });
});

test("a body value is JSON-escaped rather than percent-encoded", () => {
  const resolved = resolveRequest(
    binding({ method: "POST", url: "https://api.example.com/notes", body: { note: "{text}" } }),
    templateValues({ variables: {}, toolArguments: { text: 'He said "A&B"' } }),
  );

  const parsed: JsonValue = JSON.parse(resolved.ok ? (resolved.value.body ?? "") : "null");
  // Percent-encoding here would send the customer's API `A%26B` inside a JSON string.
  assert.deepEqual(parsed, { note: 'He said "A&B"' });
});

test("arguments passed in the query are added, except one the URL already places", () => {
  const toolArguments = { orderId: "42", status: "open", limit: 5 };
  const resolved = resolveRequest(
    binding({ argumentsIn: "query" }),
    templateValues({ variables: {}, toolArguments }),
    toolArguments,
  );
  assert.equal(
    resolved.ok && resolved.value.url,
    "https://api.example.com/orders/42?status=open&limit=5",
  );
});

test("arguments passed in the body keep their JSON types, and an omitted one is simply absent", () => {
  const toolArguments = { name: "Priya", partySize: 4, confirmed: true };
  const resolved = resolveRequest(
    binding({
      method: "POST",
      url: "https://api.example.com/bookings",
      argumentsIn: "body",
      body: { source: "voxai" },
    }),
    templateValues({ variables: {}, toolArguments }),
    toolArguments,
  );
  const parsed: JsonValue = JSON.parse(resolved.ok ? (resolved.value.body ?? "") : "null");
  assert.deepEqual(parsed, { name: "Priya", partySize: 4, confirmed: true, source: "voxai" });
  assert.equal(resolved.ok && resolved.value.headers["content-type"], "application/json");
});

test("a POST body sets a JSON content type when the tool did not", () => {
  const resolved = resolveRequest(
    binding({ method: "POST", url: "https://api.example.com/x", body: { a: "1" } }),
    templateValues({ variables: {}, toolArguments: {} }),
  );

  assert.equal(resolved.ok && resolved.value.headers["content-type"], "application/json");
});

test("a tool's own content type is not overwritten", () => {
  const resolved = resolveRequest(
    binding({
      method: "POST",
      url: "https://api.example.com/x",
      headers: { "Content-Type": "application/vnd.api+json" },
      body: { a: "1" },
    }),
    templateValues({ variables: {}, toolArguments: {} }),
  );

  assert.equal(resolved.ok && resolved.value.headers["Content-Type"], "application/vnd.api+json");
  assert.equal(resolved.ok && resolved.value.headers["content-type"], undefined);
});

test("a GET drops a leftover body template rather than failing", () => {
  // `httpBindingSchema` documents the body as "ignored for GET", so a tool whose method
  // was switched should still work.
  const resolved = resolveRequest(
    binding({ url: "https://api.example.com/x", body: { stale: "{gone}" } }),
    templateValues({ variables: {}, toolArguments: {} }),
  );

  assert.equal(resolved.ok, true);
  assert.equal(resolved.ok && resolved.value.body, undefined);
});

test("a URL that is invalid once filled is rejected without echoing it", () => {
  const resolved = resolveRequest(
    binding({ url: "{host}/orders" }),
    templateValues({ variables: {}, toolArguments: { host: "not a url" } }),
  );

  assert.equal(resolved.ok, false);
  // The filled URL carries substituted values — a phone number, an order id — so it must
  // not appear in a message that reaches a log or the API.
  assert.equal(resolved.ok === false && resolved.error.message.includes("not a url"), false);
});

test("the binding's timeout is carried through to the request", () => {
  const resolved = resolveRequest(
    binding({ url: "https://api.example.com/x", timeoutMs: 800 }),
    templateValues({ variables: {}, toolArguments: {} }),
  );

  assert.equal(resolved.ok && resolved.value.timeoutMs, 800);
});

// --------------------------------------------------------- parsing arguments

test("parses a model's tool arguments", () => {
  assert.deepEqual(parseToolArguments('{"orderId":"A-1"}'), { orderId: "A-1" });
});

test("empty arguments parse as an empty object", () => {
  // A tool with no parameters is called with "" by some providers and "{}" by others.
  assert.deepEqual(parseToolArguments(""), {});
});

test("malformed JSON is reported rather than thrown", () => {
  // `LlmToolCall.argumentsJson` is raw text because "models emit malformed JSON often
  // enough that parsing belongs where the failure can be handled". A throw here would end
  // the call over a stray comma.
  assert.equal(parseToolArguments('{"orderId":'), null);
});

test("a non-object payload is rejected", () => {
  // Every tool's parameter schema is an object, so an array means the model
  // misunderstood the tool rather than mistyped a value.
  assert.equal(parseToolArguments("[1,2]"), null);
  assert.equal(parseToolArguments('"hello"'), null);
  assert.equal(parseToolArguments("null"), null);
});

// ------------------------------------------------------------ http execution

const now = Date.now();

/** An agent that may hang up and speaks English and Hindi. */
const config: AgentConfig = { ...defaultAgentConfig, additionalLanguages: ["hi-IN"] };

/** An HTTP tool with the given binding. */
function httpTool(overrides: Partial<HttpBinding> = {}): Tool {
  return {
    kind: "http",
    id: "11111111-1111-4111-8111-111111111111",
    workspaceId: "22222222-2222-4222-8222-222222222222",
    name: "lookup_order",
    description: "Look up an order by its id.",
    parameters: { type: "object", properties: { orderId: { type: "string" } } },
    http: binding(overrides),
    createdAt: new Date(now),
    updatedAt: new Date(now),
  };
}

/** A fetch that answers immediately with the given status and body. */
function respondWith(status: number, body: string): ToolFetch {
  return async () => ({ ok: status >= 200 && status < 300, status, text: async () => body });
}

/**
 * A fetch that never answers, and rejects the way a real one does when aborted.
 *
 * Shared across the three timeout tests rather than redeclared in each: the point under
 * test is which signal fired, and that only works if the fake honours both the way
 * `fetch` does.
 */
const hangs: ToolFetch = (_url, init) =>
  new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => {
      reject(new DOMException("aborted", "AbortError"));
    });
  });

test("a successful tool call returns its body to the model", async () => {
  const execution = await executeTool({
    tool: httpTool(),
    toolArguments: { orderId: "A-1" },
    variables: {},
    fetch: respondWith(200, '{"status":"shipped"}'),
    config,
    signal: new AbortController().signal,
  });

  assert.equal(execution.outcome.kind, "result");
  assert.equal(
    execution.outcome.kind === "result" && execution.outcome.content,
    '{"status":"shipped"}',
  );
  // Recorded as a JSON value so the transcript UI can render it as a tree.
  assert.deepEqual(execution.invocation.result, { status: "shipped" });
  assert.equal(execution.invocation.errorMessage, undefined);
  assert.equal(execution.invocation.toolName, "lookup_order");
  assert.deepEqual(execution.invocation.arguments, { orderId: "A-1" });
});

test("a plain-text response is recorded as a string, not as a failure", async () => {
  const execution = await executeTool({
    tool: httpTool(),
    toolArguments: { orderId: "A-1" },
    variables: {},
    fetch: respondWith(200, "shipped"),
    config,
    signal: new AbortController().signal,
  });

  assert.equal(execution.invocation.result, "shipped");
  assert.equal(execution.invocation.errorMessage, undefined);
});

test("the duration is recorded on every invocation", async () => {
  // A slow tool is the most common cause of dead air mid-call, which is why
  // `toolInvocationSchema` documents `durationMs` as mattering as much as the result.
  let clock = 1_000;
  const execution = await executeTool({
    tool: httpTool(),
    toolArguments: { orderId: "A-1" },
    variables: {},
    fetch: async () => {
      clock += 1_450;
      return { ok: true, status: 200, text: async () => "{}" };
    },
    config,
    signal: new AbortController().signal,
    now: () => clock,
  });

  assert.equal(execution.invocation.durationMs, 1_450);
});

test("a timeout is a result the model can talk about, not a throw", async () => {
  // The caller is on the phone. A thrown timeout would unwind the turn and leave them
  // with silence, where a told timeout lets the agent say the lookup is taking too long.
  const execution = await executeTool({
    tool: httpTool({ timeoutMs: 500 }),
    toolArguments: { orderId: "A-1" },
    variables: {},
    fetch: hangs,
    config,
    signal: new AbortController().signal,
  });

  assert.equal(execution.outcome.kind, "result");
  assert.match(
    execution.outcome.kind === "result" ? execution.outcome.content : "",
    /did not respond within 500ms/,
  );
  // Recorded as a failure with its duration, so the transcript shows where the dead air
  // came from.
  assert.match(execution.invocation.errorMessage ?? "", /did not respond within 500ms/);
});

test("the timeout fires at the binding's own deadline", async () => {
  const started = Date.now();

  await executeTool({
    tool: httpTool({ timeoutMs: 120 }),
    toolArguments: { orderId: "A-1" },
    variables: {},
    fetch: hangs,
    config,
    signal: new AbortController().signal,
  });

  const elapsed = Date.now() - started;
  // Real timer, so this asserts a range: it must have waited roughly the deadline rather
  // than returning instantly or hanging.
  assert.equal(elapsed >= 100, true, `expected to wait for the deadline, waited ${elapsed}ms`);
  assert.equal(
    elapsed < 2_000,
    true,
    `expected the deadline to bound the wait, waited ${elapsed}ms`,
  );
});

test("the call ending abandons a tool in flight, distinctly from a timeout", async () => {
  const controller = new AbortController();

  const execution = executeTool({
    // A long deadline, so if the two signals were not distinguished this would report a
    // timeout after 8 seconds instead of ending now.
    tool: httpTool({ timeoutMs: 8_000 }),
    toolArguments: { orderId: "A-1" },
    variables: {},
    fetch: hangs,
    config,
    signal: controller.signal,
  });

  controller.abort();
  const result = await execution;

  assert.match(result.invocation.errorMessage ?? "", /the call ended/);
});

test("an error status hands the customer's own message to the model", async () => {
  // "order not found" lets the model tell the caller something true.
  const execution = await executeTool({
    tool: httpTool(),
    toolArguments: { orderId: "A-9" },
    variables: {},
    fetch: respondWith(404, '{"error":"order not found"}'),
    config,
    signal: new AbortController().signal,
  });

  assert.match(
    execution.outcome.kind === "result" ? execution.outcome.content : "",
    /returned 404.*order not found/,
  );
});

test("a long error body is truncated", async () => {
  const execution = await executeTool({
    tool: httpTool(),
    toolArguments: { orderId: "A-1" },
    variables: {},
    // Some endpoints return an entire HTML error page.
    fetch: respondWith(500, "x".repeat(5_000)),
    config,
    signal: new AbortController().signal,
  });

  assert.equal((execution.invocation.errorMessage ?? "").length <= 1_000, true);
});

test("the tool is named in its failure, so two tools in flight are not confused", async () => {
  const execution = await executeTool({
    tool: httpTool(),
    toolArguments: { orderId: "A-1" },
    variables: {},
    fetch: respondWith(500, "boom"),
    config,
    signal: new AbortController().signal,
  });

  assert.match(
    execution.outcome.kind === "result" ? execution.outcome.content : "",
    /lookup_order/,
  );
});

test("an unreachable host is a result rather than a throw", async () => {
  const execution = await executeTool({
    tool: httpTool(),
    toolArguments: { orderId: "A-1" },
    variables: {},
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
    config,
    signal: new AbortController().signal,
  });

  assert.equal(execution.outcome.kind, "result");
  assert.match(execution.invocation.errorMessage ?? "", /could not be reached/);
});

test("a missing placeholder never reaches the network", async () => {
  let called = false;
  const execution = await executeTool({
    tool: httpTool(),
    // No orderId, so the URL cannot be built.
    toolArguments: {},
    variables: {},
    fetch: async () => {
      called = true;
      return { ok: true, status: 200, text: async () => "{}" };
    },
    config,
    signal: new AbortController().signal,
  });

  assert.equal(called, false);
  assert.equal(execution.outcome.kind, "result");
  assert.match(execution.invocation.errorMessage ?? "", /orderId/);
});

// --------------------------------------------------------- builtin execution

/** A builtin tool of the given kind, with no transfer destination configured. */
function builtinTool(builtin: BuiltinToolKind): Tool {
  return {
    kind: "builtin",
    id: "33333333-3333-4333-8333-333333333333",
    workspaceId: "22222222-2222-4222-8222-222222222222",
    name: builtin,
    description: "A platform tool.",
    parameters: { type: "object", properties: {} },
    builtin,
    createdAt: new Date(now),
    updatedAt: new Date(now),
  };
}

/** A fetch that fails the test if a builtin ever reaches it. */
const noFetch: ToolFetch = async () => {
  throw new Error("a builtin tool must not make an HTTP request");
};

test("end_call carries the model's reason through", async () => {
  const execution = await executeTool({
    tool: builtinTool("end_call"),
    toolArguments: { reason: "caller's question was answered" },
    variables: {},
    fetch: noFetch,
    config,
    signal: new AbortController().signal,
  });

  assert.equal(execution.outcome.kind, "end_call");
  assert.equal(
    execution.outcome.kind === "end_call" && execution.outcome.reason,
    "caller's question was answered",
  );
});

test("end_call without a reason still ends the call", async () => {
  // `endCallToolDefinition` requires `reason` so hangup analytics are usable, but
  // refusing to hang up over a missing string would trap a caller who said goodbye.
  const execution = await executeTool({
    tool: builtinTool("end_call"),
    toolArguments: {},
    variables: {},
    fetch: noFetch,
    config,
    signal: new AbortController().signal,
  });

  assert.equal(execution.outcome.kind, "end_call");
});

test("transfer_call without a destination tells the model rather than crashing", async () => {
  const execution = await executeTool({
    tool: builtinTool("transfer_call"),
    toolArguments: {},
    variables: {},
    fetch: noFetch,
    config,
    signal: new AbortController().signal,
  });

  // An exception here would drop the call; this way the model can apologise and carry on.
  assert.equal(execution.outcome.kind, "result");
  assert.match(execution.invocation.errorMessage ?? "", /no transfer destination/);
});

test("send_dtmf keeps only real keypad characters", async () => {
  const execution = await executeTool({
    tool: builtinTool("send_dtmf"),
    // A model that returns "1-800" would otherwise have the dashes dialled as tones.
    toolArguments: { digits: "1-800*#42" },
    variables: {},
    fetch: noFetch,
    config,
    signal: new AbortController().signal,
  });

  assert.equal(execution.outcome.kind === "dtmf" && execution.outcome.digits, "1800*#42");
});

test("send_dtmf with nothing dialable is reported", async () => {
  const execution = await executeTool({
    tool: builtinTool("send_dtmf"),
    toolArguments: { digits: "hello" },
    variables: {},
    fetch: noFetch,
    config,
    signal: new AbortController().signal,
  });

  assert.equal(execution.outcome.kind, "result");
  assert.match(execution.invocation.errorMessage ?? "", /no digits/);
});

test("switch_language carries the requested tag", async () => {
  const execution = await executeTool({
    tool: builtinTool("switch_language"),
    toolArguments: { language: "hi-IN" },
    variables: {},
    fetch: noFetch,
    config,
    signal: new AbortController().signal,
  });

  assert.equal(execution.outcome.kind === "switch_language" && execution.outcome.language, "hi-IN");
});

test("search_knowledge says it is unavailable rather than returning nothing", async () => {
  // An empty result set reads to the model as "no such order exists", and it then tells
  // the caller something false.
  const execution = await executeTool({
    tool: builtinTool("search_knowledge"),
    toolArguments: { query: "returns policy" },
    variables: {},
    fetch: noFetch,
    config,
    signal: new AbortController().signal,
  });

  assert.equal(execution.outcome.kind, "result");
  assert.match(execution.invocation.errorMessage ?? "", /not available/);
});

test("a builtin invocation is still recorded for the transcript", async () => {
  const execution = await executeTool({
    tool: builtinTool("end_call"),
    toolArguments: { reason: "done" },
    variables: {},
    fetch: noFetch,
    config,
    signal: new AbortController().signal,
  });

  assert.equal(execution.invocation.toolName, "end_call");
  assert.deepEqual(execution.invocation.arguments, { reason: "done" });
  assert.equal(Number.isInteger(execution.invocation.durationMs), true);
  assert.equal(execution.invocation.durationMs >= 0, true);
});

// -------------------------------------------------------------- definitions

test("both tool kinds present the same shape to the model", () => {
  // The model does not care whether we implement a tool with an HTTP call or ourselves,
  // and telling it would only invite it to reason about our architecture.
  assert.deepEqual(toolDefinition(httpTool()), {
    name: "lookup_order",
    description: "Look up an order by its id.",
    parameters: { type: "object", properties: { orderId: { type: "string" } } },
  });
  assert.deepEqual(toolDefinition(builtinTool("end_call")), {
    name: "end_call",
    description: "A platform tool.",
    parameters: { type: "object", properties: {} },
  });
});
