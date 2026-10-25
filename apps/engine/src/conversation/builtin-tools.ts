import {
  bookAppointmentToolDefinition,
  builtinToolKinds,
  checkAvailabilityToolDefinition,
  endCallToolDefinition,
  switchLanguageToolDefinition,
  transferCallToolDefinition,
  webSearchToolDefinition,
  type AgentConfig,
  type BuiltinTool,
  type BuiltinToolKind,
  type HttpTool,
  type JsonValue,
} from "@voxai/core";
import { z } from "zod";
import type { ToolOutcome } from "./tools.js";

/**
 * The platform's own tools: which ones an agent's config turns on, and what each does.
 *
 * ## Why these come from config rather than the tool table
 *
 * `allowModelHangup` defaults to true, and an agent with a transfer number or a second
 * language plainly means the model should be able to use them. Asking the operator to also
 * create a workspace tool row for each was the reason no agent could ever hang up: the
 * setting existed, the tool never reached the model. So the config is the switch, and
 * `toolsForCall` derives the tools from it.
 *
 * ## Why a table keyed by kind
 *
 * Each kind has two facts: whether a config offers it, and how its arguments become
 * something the engine does. Keeping both in one entry per kind means a new builtin is one
 * row here, and the compiler refuses a kind that lacks a handler.
 */

/**
 * A builtin tool as a call needs it.
 *
 * Narrower than the stored `BuiltinTool`, which also carries an id and timestamps. A tool
 * derived from config has neither, and a call never reads them.
 */
export type CallBuiltinTool = Pick<
  BuiltinTool,
  "kind" | "name" | "description" | "parameters" | "builtin" | "transfer" | "preCallMessage"
>;

/**
 * A tool on one of the workspace's MCP servers, as a call offers it.
 *
 * `name` is what the model calls, derived per call so it is unique and a valid function
 * name; `remoteName` is what the server calls it. See `mcp-tools.ts`.
 */
export type McpCallTool = {
  readonly kind: "mcp";
  readonly name: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, JsonValue>>;
  readonly serverId: string;
  readonly remoteName: string;
  readonly preCallMessage?: string;
};

/** Any tool a call can offer the model: a workspace HTTP tool, an MCP tool, or a builtin. */
export type CallTool = HttpTool | CallBuiltinTool | McpCallTool;

/** What a builtin's handler decided: act on the call, or tell the model why not. */
export type BuiltinDecision =
  | { readonly ok: true; readonly outcome: ToolOutcome }
  | { readonly ok: false; readonly reason: string };

type BuiltinToolEntry = {
  /**
   * The tool this kind contributes when the config enables it, or null when it does not.
   * Absent for kinds only a workspace tool row can add.
   */
  readonly offeredBy?: (config: AgentConfig) => CallBuiltinTool | null;
  readonly handle: (params: {
    readonly tool: CallBuiltinTool;
    readonly args: Readonly<Record<string, JsonValue>>;
    readonly config: AgentConfig;
  }) => BuiltinDecision;
};

function refuse(reason: string): BuiltinDecision {
  return { ok: false, reason };
}

function act(outcome: ToolOutcome): BuiltinDecision {
  return { ok: true, outcome };
}

/** The agent's languages, primary first and without repeats. */
function agentLanguages(config: AgentConfig): readonly string[] {
  return [...new Set([config.primaryLanguage, ...config.additionalLanguages])];
}

/** One entry per builtin kind, so a kind without a handler does not compile. */
type BuiltinToolRegistry = { readonly [Kind in BuiltinToolKind]: BuiltinToolEntry };

export const builtinTools: BuiltinToolRegistry = {
  end_call: {
    offeredBy: (config) =>
      config.conversation.allowModelHangup
        ? { kind: "builtin", builtin: "end_call", ...endCallToolDefinition }
        : null,
    handle: ({ args, config }) => {
      // Checked here as well as when offering, because a workspace may still attach its own
      // `end_call` tool row to an agent that is not allowed to hang up.
      if (!config.conversation.allowModelHangup) {
        return refuse("this agent is not permitted to end calls. Continue the conversation.");
      }
      // `reason` is required by the definition so hangup analytics are usable, but a model
      // can still omit it, and refusing to end the call over a missing string would trap the
      // caller in a conversation they said goodbye to.
      return act({
        kind: "end_call",
        reason: readString(args["reason"]) ?? "the model ended the call",
      });
    },
  },

  transfer_call: {
    offeredBy: (config) => {
      const transfer = config.conversation.transfer;
      if (transfer === undefined) return null;
      return { kind: "builtin", builtin: "transfer_call", ...transferCallToolDefinition, transfer };
    },
    handle: ({ tool }) => {
      // `builtinToolSchema` marks `transfer` optional and documents it as required for this
      // kind, so a stored row without one is a configuration error, reported to the model so
      // it can apologise rather than drop the call.
      if (tool.transfer === undefined) return refuse("no transfer destination is configured");
      return act({ kind: "transfer", transfer: tool.transfer });
    },
  },

  switch_language: {
    offeredBy: (config) => {
      const languages = agentLanguages(config);
      if (languages.length < 2) return null;
      return {
        kind: "builtin",
        builtin: "switch_language",
        ...switchLanguageToolDefinition(languages),
      };
    },
    handle: ({ args, config }) => {
      const language = readString(args["language"]);
      if (language === undefined) return refuse("no language was given");
      if (!agentLanguages(config).includes(language)) {
        return refuse(`this agent does not speak ${language}`);
      }
      return act({ kind: "switch_language", language });
    },
  },

  send_dtmf: {
    handle: ({ args }) => {
      // Filtered to the real DTMF alphabet rather than passed through. A model that returns
      // "1-800" would otherwise have the dashes dialled as tones.
      const digits = (readString(args["digits"]) ?? "").replace(/[^0-9*#]/g, "");
      return digits === "" ? refuse("no digits to send") : act({ kind: "dtmf", digits });
    },
  },

  search_knowledge: {
    // Retrieval is not implemented in the engine yet. Saying so beats an empty result set,
    // which reads to the model as "no such order exists" and becomes something false said to
    // the caller.
    handle: () => refuse("knowledge base search is not available on this call"),
  },

  web_search: {
    // Offered by the session rather than by config alone, because it also needs the
    // workspace's search key, and run by `executeTool`, because it needs the network. This
    // handler is only reached when a stored tool row names it on a call with no search
    // provider, which is said plainly rather than answered with no results.
    handle: () => refuse("web search is not connected for this agent"),
  },

  // The calendar tools follow web search: offered by the session when the agent has a
  // calendar and the workspace its key, run by `executeTool`, and refused here otherwise.
  check_availability: {
    handle: () => refuse("no calendar is connected for this agent"),
  },
  book_appointment: {
    handle: () => refuse("no calendar is connected for this agent"),
  },
};

/** The calendar tools, for a call whose agent has a calendar and whose workspace its key. */
export const calendarTools: readonly CallBuiltinTool[] = [
  { kind: "builtin", builtin: "check_availability", ...checkAvailabilityToolDefinition },
  { kind: "builtin", builtin: "book_appointment", ...bookAppointmentToolDefinition },
];

/**
 * The tools a call offers the model: the workspace's tools, then the builtins the config
 * enables.
 *
 * A builtin is dropped when a workspace tool already has its name. Names are what the model
 * calls, so two tools sharing one would make the call ambiguous, and an operator who attached
 * a tool by that name chose it deliberately.
 */
export function toolsForCall(
  config: AgentConfig,
  workspaceTools: readonly CallTool[],
): readonly CallTool[] {
  const taken = new Set(workspaceTools.map((tool) => tool.name));
  const offered: CallTool[] = [...workspaceTools];
  for (const entry of Object.values(builtinTools)) {
    const tool = entry.offeredBy?.(config) ?? null;
    if (tool !== null && !taken.has(tool.name)) offered.push(tool);
  }
  return offered;
}

/** The web search tool, for a call whose agent turns it on and whose workspace has a key. */
export const webSearchTool: CallBuiltinTool = {
  kind: "builtin",
  builtin: "web_search",
  ...webSearchToolDefinition,
};

/**
 * The names the platform's own tools use, which an MCP tool must not take. Each builtin's
 * function name is its kind.
 */
export const builtinToolNames: ReadonlySet<string> = new Set(builtinToolKinds);

/**
 * A non-empty string argument from the model, trimmed.
 *
 * A schema rather than a `typeof` check: a model asked for a string returns a number often
 * enough to matter, and this is the boundary where that is decided.
 */
const argumentTextSchema = z
  .string()
  .transform((value) => value.trim())
  .refine((value) => value !== "");

function readString(value: JsonValue | undefined): string | undefined {
  const parsed = argumentTextSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
