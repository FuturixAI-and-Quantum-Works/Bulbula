import { z } from "zod";
import { httpMethods, type HttpTool, type JsonValue } from "@voxai/core";
import type { HttpToolInput } from "@voxai/db";
import type { FieldErrors } from "./action-result";

/**
 * The custom tool form: what someone fills in, how it becomes a tool definition, and back.
 *
 * Built for a person who has an endpoint, not for one who writes JSON Schema. They list
 * the details the agent must collect, and those become the parameter schema; the agent's
 * arguments are sent as query parameters for a GET or DELETE and as a JSON body otherwise,
 * so no template is needed. A `{placeholder}` in the URL still works for an id in the path.
 *
 * Pure, so the conversion is tested without a database or a browser.
 */

export const parameterTypes = ["string", "number", "boolean"] as const;
export type ParameterType = (typeof parameterTypes)[number];

export type ToolParameterDraft = {
  name: string;
  type: ParameterType;
  description: string;
  required: boolean;
};

export type HeaderDraft = { name: string; value: string };

export type CustomToolDraft = {
  name: string;
  description: string;
  method: HttpTool["http"]["method"];
  url: string;
  parameters: ToolParameterDraft[];
  headers: HeaderDraft[];
  preCallMessage: string;
  timeoutSeconds: number;
  secretHeaderName: string;
  /** Empty on an edit means "keep the stored secret". */
  secretValue: string;
};

export const emptyCustomToolDraft: CustomToolDraft = {
  name: "",
  description: "",
  method: "POST",
  url: "",
  parameters: [{ name: "", type: "string", description: "", required: true }],
  headers: [],
  preCallMessage: "",
  timeoutSeconds: 5,
  secretHeaderName: "Authorization",
  secretValue: "",
};

const identifier = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const draftSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give the tool a name.")
    .max(64, "Use 64 characters or fewer.")
    .regex(identifier, "Letters, digits and underscores only, such as book_appointment."),
  description: z
    .string()
    .trim()
    .min(10, "Say when the agent should use it, in a sentence or two.")
    .max(1000, "Use 1000 characters or fewer."),
  method: z.enum(httpMethods),
  url: z
    .string()
    .trim()
    .refine((value) => URL.canParse(value.replace(/\{[A-Za-z_][A-Za-z0-9_]*\}/g, "x")), {
      message: "Enter the full URL, starting with https://.",
    })
    .refine((value) => /^https?:\/\//.test(value), "Start with https:// or http://."),
  parameters: z
    .array(
      z.object({
        name: z
          .string()
          .trim()
          .min(1, "Name this detail.")
          .max(64, "Use 64 characters or fewer.")
          .regex(identifier, "Letters, digits and underscores only, such as preferred_date."),
        type: z.enum(parameterTypes),
        description: z
          .string()
          .trim()
          .min(1, "Say what this is, so the agent asks for the right thing.")
          .max(300, "Use 300 characters or fewer."),
        required: z.boolean(),
      }),
    )
    .max(20, "Use 20 details or fewer."),
  headers: z
    .array(
      z.object({
        name: z
          .string()
          .trim()
          .min(1, "Name the header.")
          .regex(/^[A-Za-z0-9-]+$/, "Letters, digits and dashes only."),
        value: z.string().max(2000),
      }),
    )
    .max(20),
  preCallMessage: z.string().trim().max(300, "Use 300 characters or fewer."),
  timeoutSeconds: z.number().int().min(1).max(8),
  secretHeaderName: z.string().trim().max(100),
  secretValue: z.string().max(4000),
});

/** What saving a draft needs: the definition, and what to do with the secret. */
export type ParsedCustomTool = {
  readonly input: HttpToolInput;
  /** `"keep"` when an edit left the secret empty; null when there is none to store. */
  readonly secret: { readonly headerName: string; readonly value: string } | null | "keep";
};

/**
 * A draft as a tool definition, or the errors to show beside its fields.
 *
 * `hasStoredSecret` decides what an empty secret means: on a tool that already has one, it
 * is kept; on a new tool, there is none.
 */
export function parseCustomToolDraft(
  draft: CustomToolDraft,
  hasStoredSecret: boolean,
):
  | { readonly ok: true; readonly value: ParsedCustomTool }
  | { readonly ok: false; readonly fieldErrors: FieldErrors } {
  const parsed = draftSchema.safeParse(draft);
  if (!parsed.success) {
    const fieldErrors: FieldErrors = {};
    for (const issue of parsed.error.issues) {
      const path = issue.path.join(".");
      fieldErrors[path] ??= issue.message;
    }
    return { ok: false, fieldErrors };
  }
  const data = parsed.data;

  const names = data.parameters.map((parameter) => parameter.name);
  const duplicate = names.find((name, index) => names.indexOf(name) !== index);
  if (duplicate !== undefined) {
    return {
      ok: false,
      fieldErrors: { parameters: `Two details are both called ${duplicate}.` },
    };
  }

  // A placeholder in the URL must name a detail, or every call would fail on it.
  const placeholders = [...data.url.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map(
    (match) => match[1] ?? "",
  );
  const unknown = placeholders.find((name) => !names.includes(name));
  if (unknown !== undefined) {
    return {
      ok: false,
      fieldErrors: { url: `The URL uses {${unknown}}, but no detail is called ${unknown}.` },
    };
  }

  if (data.secretValue !== "" && !/^[A-Za-z0-9-]+$/.test(data.secretHeaderName)) {
    return {
      ok: false,
      fieldErrors: { secretHeaderName: "Letters, digits and dashes, such as Authorization." },
    };
  }

  const properties: Record<string, JsonValue> = {};
  for (const parameter of data.parameters) {
    properties[parameter.name] = { type: parameter.type, description: parameter.description };
  }

  const input: HttpToolInput = {
    kind: "http",
    name: data.name,
    description: data.description,
    parameters: {
      type: "object",
      properties,
      required: data.parameters.filter((parameter) => parameter.required).map((p) => p.name),
      additionalProperties: false,
    },
    http: {
      method: data.method,
      url: data.url,
      headers: Object.fromEntries(data.headers.map((header) => [header.name, header.value])),
      query: {},
      timeoutMs: data.timeoutSeconds * 1000,
      argumentsIn: data.method === "GET" || data.method === "DELETE" ? "query" : "body",
    },
  };
  // Assigned only when set, so an empty message is absent rather than an empty string.
  if (data.preCallMessage !== "") input.preCallMessage = data.preCallMessage;

  const secret =
    data.secretValue !== ""
      ? { headerName: data.secretHeaderName, value: data.secretValue }
      : hasStoredSecret
        ? "keep"
        : null;

  return { ok: true, value: { input, secret } };
}

const propertySchema = z.object({
  type: z.enum(parameterTypes).catch("string"),
  description: z.string().catch(""),
});

/** A stored tool as a draft to edit. The secret itself is never put back in a form. */
export function draftFromTool(tool: HttpTool, secretHeaderName: string | null): CustomToolDraft {
  const properties = z
    .record(z.string(), z.unknown())
    .catch({})
    .parse(tool.parameters["properties"]);
  const required = z.array(z.string()).catch([]).parse(tool.parameters["required"]);
  return {
    name: tool.name,
    description: tool.description,
    method: tool.http.method,
    url: tool.http.url,
    parameters: Object.entries(properties).map(([name, value]) => {
      const property = propertySchema.parse(value ?? {});
      return { name, ...property, required: required.includes(name) };
    }),
    headers: Object.entries(tool.http.headers).map(([name, value]) => ({ name, value })),
    preCallMessage: tool.preCallMessage ?? "",
    timeoutSeconds: Math.round(tool.http.timeoutMs / 1000),
    secretHeaderName: secretHeaderName ?? "Authorization",
    secretValue: "",
  };
}
