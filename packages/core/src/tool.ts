import { z } from "zod";

/**
 * Tools an agent can call mid-conversation.
 *
 * A tool is what turns an agent from a script reader into something that can
 * actually do the thing the caller asked for: check an order, book a slot, hand
 * off to a person.
 */

/**
 * Any JSON value.
 *
 * Spelled out as a real recursive type rather than `unknown`, so a caller walking
 * a tool's parameter schema gets a contract it can narrow instead of having to
 * assert at every level.
 */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

/**
 * A JSON Schema object describing a tool's parameters.
 *
 * The shape is not validated beyond being valid JSON. Every model provider
 * accepts a slightly different JSON Schema subset, so checking it ourselves would
 * reject schemas a provider handles fine. The provider is the authority, and its
 * rejection surfaces as a clear error when the agent is saved.
 */
export const jsonSchemaObjectSchema = z.record(z.string(), jsonValueSchema);

export const httpMethods = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export const httpMethodSchema = z.enum(httpMethods);

/**
 * The HTTP call a custom tool makes.
 *
 * Templates use `{name}` placeholders filled from the model's arguments and the
 * call's context variables, so a tool definition is static while its request is
 * per-call.
 */
export const httpBindingSchema = z.object({
  method: httpMethodSchema,
  /** May contain `{placeholders}`, including in the path. */
  url: z.string().min(1).max(2000),
  /**
   * Static headers. A credential belongs in the provider credential store rather
   * than here, since this object is returned by the API and shown in the UI.
   */
  headers: z.record(z.string(), z.string()).default({}),
  /** Query parameters, with `{placeholder}` values. */
  query: z.record(z.string(), z.string()).default({}),
  /** JSON body template. Ignored for GET. */
  body: z.record(z.string(), jsonValueSchema).optional(),
  /**
   * How long to wait before giving up.
   *
   * Short by HTTP standards because the caller is on the phone listening to
   * silence. Past a few seconds the agent should say something rather than keep
   * waiting, so 8 seconds is the ceiling and 5 the default.
   */
  timeoutMs: z.number().int().min(500).max(8000).default(5000),
  /**
   * The credential to attach, referenced rather than inlined so the secret never
   * passes through this object.
   */
  credentialId: z.string().uuid().optional(),
  /**
   * Where the model's arguments go besides any `{placeholder}` that names them: none
   * further, every argument as a query parameter, or every argument merged over the body
   * template as JSON.
   *
   * Exists so a tool built in the dashboard needs no templates at all, and so an optional
   * argument the model leaves out is simply absent: a `{placeholder}` for it would fail
   * the request, because a missing placeholder is refused rather than sent empty.
   */
  argumentsIn: z.enum(["none", "query", "body"]).default("none"),
});

export type HttpBinding = z.infer<typeof httpBindingSchema>;

/**
 * Tools the platform implements itself.
 *
 * These need engine support rather than an HTTP call: ending a call and
 * transferring one are operations on the telephony leg, and switching language
 * reconfigures the transcriber and synthesizer mid-call.
 */
export const builtinToolKinds = [
  /** Ends the call. The model calls it when the conversation is finished. */
  "end_call",
  /** Transfers to another number, warm or cold. */
  "transfer_call",
  /** Sends DTMF tones, for navigating an IVR the agent has called into. */
  "send_dtmf",
  /** Switches the agent's language mid-call. */
  "switch_language",
  /** Retrieves from a knowledge base. */
  "search_knowledge",
  /** Searches the web through the workspace's search provider. */
  "web_search",
  /** Lists free appointment times in the agent's calendar. */
  "check_availability",
  /** Books an appointment in the agent's calendar. */
  "book_appointment",
] as const;

export const builtinToolKindSchema = z.enum(builtinToolKinds);
export type BuiltinToolKind = z.infer<typeof builtinToolKindSchema>;

export const transferModes = [
  /**
   * The agent introduces the caller before dropping off. Slower, and much better
   * for the person receiving the transfer.
   */
  "warm",
  /** Hands the call straight over. */
  "cold",
] as const;

export const transferConfigSchema = z.object({
  mode: z.enum(transferModes).default("warm"),
  /**
   * E.164 destination, checked here rather than left to the carrier, so a number typed
   * without its country code is caught when the agent is saved and not when a caller is
   * being handed over.
   */
  destination: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{7,14}$/, "Use full international format, for example +919876543210."),
  /** Spoken to the caller before the transfer starts. */
  callerMessage: z.string().max(500).optional(),
  /** Spoken to the recipient on a warm transfer. */
  recipientMessage: z.string().max(500).optional(),
});

export type TransferConfig = z.infer<typeof transferConfigSchema>;

const toolBaseSchema = z.object({
  id: z.string().uuid(),
  /**
   * The session's workspace id, so a format check: `uuid()` also demands a version and a
   * variant nibble, which the id of a seeded workspace does not carry.
   */
  workspaceId: z.guid(),
  /**
   * The function name the model sees. Constrained to what every provider accepts
   * as an identifier, since a name with a space or a dash is rejected by some and
   * silently mangled by others.
   */
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, "Letters, digits, and underscores only."),
  /**
   * What the tool does, read by the model to decide when to call it.
   *
   * The highest-leverage string in a tool definition. A vague description is the
   * usual reason an agent never calls a tool it should, or calls it constantly.
   * Say when to use it, not just what it does.
   */
  description: z.string().min(1).max(1000),
  parameters: jsonSchemaObjectSchema,
  /**
   * Spoken before the tool runs, so the caller hears "let me check that" instead
   * of silence. Worth setting on anything that takes more than a moment.
   */
  preCallMessage: z.string().max(300).optional(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

/** A tool that calls an HTTP endpoint the user controls. */
export const httpToolSchema = toolBaseSchema.extend({
  kind: z.literal("http"),
  http: httpBindingSchema,
});

/** A tool the engine implements. */
export const builtinToolSchema = toolBaseSchema.extend({
  kind: z.literal("builtin"),
  builtin: builtinToolKindSchema,
  /** Required when `builtin` is `transfer_call`. */
  transfer: transferConfigSchema.optional(),
});

export const toolSchema = z.discriminatedUnion("kind", [httpToolSchema, builtinToolSchema]);

export type Tool = z.infer<typeof toolSchema>;
export type HttpTool = z.infer<typeof httpToolSchema>;
export type BuiltinTool = z.infer<typeof builtinToolSchema>;

/** What the model is shown for a tool the platform defines itself. */
export type BuiltinToolDefinition = {
  readonly name: string;
  readonly description: string;
  readonly parameters: { [key: string]: JsonValue };
};

/**
 * The end-call tool, defined once so every agent that allows model hangup gets
 * the same contract.
 *
 * `reason` is required rather than optional because it is what makes the hangup
 * analytics usable: without it, every model-ended call looks the same in the
 * dashboard.
 */
export const endCallToolDefinition: BuiltinToolDefinition = {
  name: "end_call",
  description:
    "End the call. Use this once the caller's request is resolved or they say goodbye. " +
    "Do not use it to escape a difficult question; transfer instead.",
  parameters: {
    type: "object",
    properties: {
      reason: {
        type: "string",
        description: "Why the call is ending, in a few words.",
      },
    },
    required: ["reason"],
    additionalProperties: false,
  },
};

/**
 * The transfer tool, offered when the agent has a transfer destination configured.
 *
 * The destination is not a parameter. The model choosing the number would let a caller
 * talk the agent into dialling anywhere, so the number comes from the agent's config and
 * the model only decides when.
 */
export const transferCallToolDefinition: BuiltinToolDefinition = {
  name: "transfer_call",
  description:
    "Transfer the caller to a human colleague. Use this when the caller asks for a person, " +
    "or when their request is something you cannot resolve yourself.",
  parameters: {
    type: "object",
    properties: {
      reason: {
        type: "string",
        description: "Why the caller is being transferred, in a few words.",
      },
    },
    required: ["reason"],
    additionalProperties: false,
  },
};

/**
 * The web search tool, offered when the agent's config turns `webSearch` on.
 *
 * The description steers the model away from searching for what it already knows or
 * what the prompt answers, because every search is a second or more of the caller
 * waiting. The query is asked for in the language the results are likeliest to be in,
 * which for most facts is English even on a Hindi call.
 */
export const webSearchToolDefinition: BuiltinToolDefinition = {
  name: "web_search",
  description:
    "Search the web for current or specific facts you do not know and your instructions do " +
    "not cover, such as news, prices, opening hours or a company's details. Each search " +
    "takes a moment, so say a few words to the caller first, and do not search for things " +
    "you already know.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "What to search for, as a short search-engine query. Use English unless the topic " +
          "is local to another language.",
      },
    },
    required: ["query"],
    additionalProperties: false,
  },
};

/**
 * The availability tool, offered when the agent has a calendar.
 *
 * Dates rather than times: the caller says "Thursday" or "next week", and the agent
 * should offer a few real times from that range rather than guess one and be refused.
 */
export const checkAvailabilityToolDefinition: BuiltinToolDefinition = {
  name: "check_availability",
  description:
    "List free appointment times. Use it when the caller wants to book or asks when they " +
    "can meet. Offer the caller two or three of the times it returns; never invent a time.",
  parameters: {
    type: "object",
    properties: {
      from_date: {
        type: "string",
        description: "The first day to look at, as YYYY-MM-DD. Today if the caller did not say.",
      },
      to_date: {
        type: "string",
        description: "The last day to look at, as YYYY-MM-DD. At most 14 days after from_date.",
      },
    },
    required: ["from_date"],
    additionalProperties: false,
  },
};

/**
 * The booking tool, offered when the agent has a calendar.
 *
 * `start` is one of the times `check_availability` returned, in the ISO form it gave, so
 * the booking is for exactly the slot the caller agreed to. The description asks for a
 * read-back first: a booking is the one tool whose mistake the caller has to undo.
 *
 * Email is optional because a clinic booking into its own Google calendar needs a name and
 * a number, not an address the caller has to spell out. Cal.com and Calendly do need one,
 * and say so in the result when it is missing, so the model asks then.
 */
export const bookAppointmentToolDefinition: BuiltinToolDefinition = {
  name: "book_appointment",
  description:
    "Book an appointment at a time check_availability returned. Before using it, read the " +
    "time and the caller's name back to them and get a yes.",
  parameters: {
    type: "object",
    properties: {
      start: {
        type: "string",
        description: "The chosen time exactly as check_availability gave it, in ISO 8601.",
      },
      name: { type: "string", description: "The caller's full name." },
      email: {
        type: "string",
        description:
          "The caller's email, if they gave one or the booking asks for it. Spell it back first.",
      },
      phone: {
        type: "string",
        description:
          "A different phone number the caller asked to be reached on, with country code. Leave it out to keep the number they are calling from.",
      },
      notes: {
        type: "string",
        description: "What the appointment is for, and anything the caller wants the host to know.",
      },
    },
    required: ["start", "name"],
    additionalProperties: false,
  },
};

/**
 * The language-switch tool, offered when the agent speaks more than one language.
 *
 * A function rather than a constant because the allowed values are the agent's own
 * languages: an enum lets the model pick only a language the agent has a prompt and voice
 * for, where a free-text field invites one it has neither.
 */
export function switchLanguageToolDefinition(languages: readonly string[]): BuiltinToolDefinition {
  return {
    name: "switch_language",
    description:
      "Switch the language you speak. Use this when the caller speaks, or asks for, one of " +
      "the listed languages.",
    parameters: {
      type: "object",
      properties: {
        language: {
          type: "string",
          enum: [...languages],
          description: "The BCP 47 tag of the language to switch to.",
        },
      },
      required: ["language"],
      additionalProperties: false,
    },
  };
}
