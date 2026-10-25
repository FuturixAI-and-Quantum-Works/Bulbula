import {
  appError,
  err,
  jsonValueSchema,
  ok,
  type HttpBinding,
  type JsonValue,
  type Result,
} from "@voxai/core";
import { z } from "zod";

/**
 * Filling `{placeholder}` templates in an HTTP tool's request.
 *
 * `httpBindingSchema` documents the contract: "Templates use `{name}` placeholders
 * filled from the model's arguments and the call's context variables, so a tool
 * definition is static while its request is per-call."
 *
 * ## Why this is its own module, and pure
 *
 * The substitution values come from two untrusted-ish places — a language model's tool
 * arguments and a campaign CSV's variables — and land in a URL, a query string, and a
 * JSON body. That is a textbook injection surface, and it is invisible in testing
 * because the happy path works perfectly. The three cases that matter:
 *
 * 1. **A value containing `&` or `?` in a URL.** Unencoded, a recipient's name of
 *    `A&B Ltd` turns one query parameter into two and silently corrupts the request.
 * 2. **A value containing `{`.** If substitution were iterative, a value could
 *    introduce a placeholder that a later pass then fills — letting the model reach a
 *    variable it was never given. Substitution here is single-pass for that reason.
 * 3. **A missing placeholder.** Leaving `{orderId}` literal in a URL sends the string
 *    "{orderId}" to the customer's API, which usually 200s with the wrong record.
 *    Failing loudly is the only safe answer.
 *
 * ## Encoding is per-position, not per-value
 *
 * The same value needs different escaping in a URL path, a query parameter, and a JSON
 * string. So encoding is decided by where the placeholder sits rather than applied once
 * to the value, which is the mistake that produces double-encoded paths.
 */

/**
 * Values available to a template.
 *
 * One flat namespace: the model's tool arguments merged over the call's context
 * variables. Flat rather than namespaced (`{args.orderId}`) because the tool author
 * writes these templates in the UI against a schema they defined, and a two-level syntax
 * is one more thing to get wrong for no expressive gain.
 *
 * Arguments win on collision. A campaign variable named `orderId` should not shadow the
 * order id the model just extracted from the conversation.
 */
export type TemplateValues = Readonly<Record<string, string>>;

/**
 * Merges context variables and model arguments into one namespace.
 *
 * Non-string argument values are stringified rather than dropped: a model asked for a
 * number returns a number, and a template that reads it wants "3" rather than a failure.
 * Objects and arrays are JSON-encoded, which is the only sensible reading of putting a
 * structured value into a string position — and a caller who wanted it structured should
 * reference it from the body template, where it stays typed.
 */
export function templateValues(params: {
  readonly variables: Readonly<Record<string, string>>;
  readonly toolArguments: Readonly<Record<string, JsonValue>>;
}): TemplateValues {
  const merged = new Map<string, string>(Object.entries(params.variables));
  for (const [key, value] of Object.entries(params.toolArguments)) {
    merged.set(key, stringifyValue(value));
  }
  return Object.fromEntries(merged);
}

/**
 * A JSON value in a string position.
 *
 * Branched with a schema rather than `typeof`, per the `no-runtime-typeof` rule: a
 * `typeof` chain narrows the representation without establishing what the value *is*,
 * and these come straight off a model's tool arguments. The scalar schemas below are
 * the boundary parse.
 */
const scalarStringSchema = z.union([z.string(), z.number(), z.boolean()]);

function stringifyValue(value: JsonValue): string {
  // Null becomes empty rather than the text "null", which is what a customer's API
  // would otherwise be sent as a literal value.
  if (value === null) return "";

  const scalar = scalarStringSchema.safeParse(value);
  if (scalar.success) return String(scalar.data);

  // An object or array in a string position. JSON is the only lossless reading, and
  // dropping it would silently send an empty parameter.
  return JSON.stringify(value);
}

/** How a substituted value must be escaped for where it is going. */
export type TemplateEncoding =
  /** A URL path segment or query value: percent-encoded. */
  | "url"
  /** A header value or a JSON string: inserted verbatim, escaped by the serialiser. */
  | "raw";

const placeholderPattern = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** Placeholder names a template references, in first-appearance order. */
export function placeholdersIn(template: string): readonly string[] {
  const found = new Set<string>();
  for (const match of template.matchAll(placeholderPattern)) {
    const name = match[1];
    if (name !== undefined) found.add(name);
  }
  return [...found];
}

/**
 * Substitutes every placeholder in one template string.
 *
 * Single-pass via `replace`, which is what makes a value containing `{other}` inert: the
 * regex scans the original string once, so text a substitution introduces is never
 * itself scanned. An iterative implementation would let a model's argument name a
 * variable it was not given.
 *
 * A missing placeholder is an error rather than an empty string. An empty order id in a
 * URL path silently requests a different endpoint; an empty one in a query parameter
 * usually returns the whole collection.
 */
export function fillTemplate(
  template: string,
  values: TemplateValues,
  encoding: TemplateEncoding,
): Result<string> {
  const missing: string[] = [];

  const filled = template.replace(placeholderPattern, (whole, rawName: string) => {
    const value = values[rawName];
    if (value === undefined) {
      missing.push(rawName);
      // Returned unchanged; the error below is what the caller acts on. Returning the
      // original keeps the failure message readable rather than showing a half-built URL.
      return whole;
    }
    return encoding === "url" ? encodeURIComponent(value) : value;
  });

  if (missing.length > 0) {
    return err(
      appError(
        "invalid_input",
        `This tool's request needs ${missing.join(", ")}, which the model did not provide.`,
        {
          // Placeholder *names*, never their values: a filled template can carry a
          // caller's personal details, and `details` is logged and returned over the API.
          details: { missing: missing.join(",") },
          retryable: false,
        },
      ),
    );
  }

  return ok(filled);
}

/**
 * The three shapes a body template's nodes can take, told apart by schema.
 *
 * A schema rather than a `typeof` chain: these come from a jsonb column, so the
 * boundary parse belongs here. `jsonValueSchema` is lazy and recursive, so the object
 * and array variants validate only one level per call, which keeps the recursion below
 * doing the walking rather than re-validating the whole subtree at every depth.
 */
const templateNodeSchema = z.union([
  z.object({ node: z.literal("string"), value: z.string() }),
  z.object({ node: z.literal("array"), value: z.array(jsonValueSchema) }),
  z.object({ node: z.literal("object"), value: z.record(z.string(), jsonValueSchema) }),
]);

/** Classifies one node of a body template. Scalars fall through to `null`. */
function classifyNode(value: JsonValue): z.infer<typeof templateNodeSchema> | null {
  for (const node of ["string", "array", "object"] as const) {
    const parsed = templateNodeSchema.safeParse({ node, value });
    if (parsed.success) return parsed.data;
  }
  return null;
}

/** A JSON body with its placeholders filled, still structured. */
function fillJsonValue(value: JsonValue, values: TemplateValues): Result<JsonValue> {
  const node = classifyNode(value);

  // Numbers, booleans, null: nothing to substitute, and returning them untouched is what
  // keeps a body's types intact rather than stringifying everything.
  if (node === null) return ok(value);

  if (node.node === "string") {
    // `raw`, because `JSON.stringify` escapes the result. Percent-encoding here would
    // send a customer's API `A%26B` inside a JSON string.
    return fillTemplate(node.value, values, "raw");
  }

  if (node.node === "array") {
    const filled: JsonValue[] = [];
    for (const entry of node.value) {
      const result = fillJsonValue(entry, values);
      if (!result.ok) return result;
      filled.push(result.value);
    }
    return ok(filled);
  }

  const filled = new Map<string, JsonValue>();
  for (const [key, entry] of Object.entries(node.value)) {
    const result = fillJsonValue(entry, values);
    if (!result.ok) return result;
    // Keys are templated too: an API keyed by a dynamic field name is unusual but
    // real, and a `{}` left in a key is as broken as one left in a value.
    const filledKey = fillTemplate(key, values, "raw");
    if (!filledKey.ok) return filledKey;
    filled.set(filledKey.value, result.value);
  }
  return ok(Object.fromEntries(filled));
}

/** A tool's HTTP request, fully resolved and ready to send. */
export type ResolvedRequest = {
  readonly url: string;
  readonly method: HttpBinding["method"];
  readonly headers: Readonly<Record<string, string>>;
  /** Absent for GET, and for a binding with no body template. */
  readonly body?: string;
  readonly timeoutMs: number;
};

type ResolvedRequestDraft = { -readonly [Key in keyof ResolvedRequest]: ResolvedRequest[Key] };

/**
 * Resolves a whole `HttpBinding` against a call's values.
 *
 * Query parameters are appended with `URLSearchParams` rather than string-concatenated,
 * so a template URL that already carries a query string stays valid and every value is
 * encoded exactly once. Note the asymmetry that follows: query *values* come from
 * `fillTemplate(..., "raw")` because `URLSearchParams` encodes them itself, while the URL
 * template is filled with `"url"` because nothing else will encode it.
 */
export function resolveRequest(
  binding: HttpBinding,
  values: TemplateValues,
  /** The model's own arguments, for a binding that passes them through `argumentsIn`. */
  toolArguments: Readonly<Record<string, JsonValue>> = {},
): Result<ResolvedRequest> {
  const filledUrl = fillTemplate(binding.url, values, "url");
  if (!filledUrl.ok) return filledUrl;

  // An argument already placed by a `{placeholder}` in the URL is not sent a second time.
  const inUrl = new Set(placeholdersIn(binding.url));
  const passed = Object.entries(toolArguments).filter(([name]) => !inUrl.has(name));

  let url: URL;
  try {
    url = new URL(filledUrl.value);
  } catch (cause) {
    return err(
      appError(
        "invalid_input",
        "This tool's URL is not valid once its placeholders are filled. Check the tool's URL template.",
        // The URL is not attached: a filled URL contains substituted values, which can
        // be a caller's phone number or order id.
        { retryable: false, cause },
      ),
    );
  }

  for (const [name, template] of Object.entries(binding.query)) {
    // Raw: `URLSearchParams.set` percent-encodes on serialisation, and pre-encoding here
    // would produce `A%2526B`.
    const filled = fillTemplate(template, values, "raw");
    if (!filled.ok) return filled;
    const filledName = fillTemplate(name, values, "raw");
    if (!filledName.ok) return filledName;
    url.searchParams.set(filledName.value, filled.value);
  }

  if (binding.argumentsIn === "query") {
    for (const [name, value] of passed) {
      // A query template the author wrote for this name wins over the pass-through.
      if (!Object.hasOwn(binding.query, name)) url.searchParams.set(name, stringifyValue(value));
    }
  }

  const headers = new Map<string, string>();
  for (const [name, template] of Object.entries(binding.headers)) {
    const filled = fillTemplate(template, values, "raw");
    if (!filled.ok) return filled;
    headers.set(name, filled.value);
  }

  const request: ResolvedRequestDraft = {
    url: url.toString(),
    method: binding.method,
    timeoutMs: binding.timeoutMs,
    // Filled in below, after a body may have added a content type.
    headers: {},
  };

  // GET bodies are dropped rather than rejected, matching `httpBindingSchema`'s own
  // comment that the body is "ignored for GET". A tool with a leftover body template
  // after someone switched its method should still work.
  const passesBody = binding.argumentsIn === "body" && binding.method !== "GET";
  if ((binding.body !== undefined || passesBody) && binding.method !== "GET") {
    const filled = fillJsonValue(binding.body ?? {}, values);
    if (!filled.ok) return filled;
    // The arguments keep their JSON types, so a number stays a number. A body template's
    // own field of the same name wins, since its author put it there deliberately.
    const template = classifyNode(filled.value);
    const body =
      passesBody && template?.node === "object"
        ? { ...Object.fromEntries(passed), ...template.value }
        : filled.value;
    request.body = JSON.stringify(body);
    // Case-insensitive check: a tool author who typed `Content-Type` must not end up
    // sending two content types, which some servers reject and others resolve by picking
    // the wrong one.
    const declared = [...headers.keys()].some((name) => name.toLowerCase() === "content-type");
    if (!declared) headers.set("content-type", "application/json");
  }

  request.headers = Object.fromEntries(headers);
  return ok(request);
}
