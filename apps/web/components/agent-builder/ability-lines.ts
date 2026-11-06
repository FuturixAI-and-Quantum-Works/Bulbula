import { findProvider, type AgentConfig } from "@voxai/core";
import type { KnowledgeBaseOption, McpServerOption, ToolOption } from "../../lib/agent-queries";

/**
 * The one line under each ability on the Abilities card: what it does while it is off, and
 * what it is set to while it is on.
 *
 * Whether an ability is on is read from the config, so a saved agent opens with the right
 * switches. A list-backed ability can also be on with nothing picked yet, which the config
 * cannot say, so its row keeps that bit of state itself.
 */

export const ABILITY_IDS = [
  "transfer",
  "calendar",
  "knowledge",
  "apps",
  "tools",
  "webSearch",
] as const;

export type AbilityId = (typeof ABILITY_IDS)[number];

export type AbilityLine = {
  readonly isOn: boolean;
  readonly line: string;
};

export type AbilityInput = {
  readonly config: AgentConfig;
  readonly tools: readonly ToolOption[];
  readonly knowledgeBases: readonly KnowledgeBaseOption[];
  readonly mcpServers: readonly McpServerOption[];
  /** The connected search provider's name, or null when none is connected. */
  readonly searchProviderName: string | null;
};

const OFF_LINES = {
  transfer: "Hand the call to a person when the caller asks.",
  calendar: "Check free times and book while the caller is on the line.",
  knowledge: "Answer from your own documents.",
  apps: "Use tools from apps such as Google Sheets, Slack or your own MCP server.",
  tools: "Send requests to your own systems, such as a booking service.",
  webSearch: "Look things up on the web during a call.",
} as const satisfies Record<AbilityId, string>;

/** Up to two names, then how many more: "Treatment guide, Clinic timings and 1 more". */
export function namesLine(names: readonly string[]): string {
  const shown = names.slice(0, 2).join(", ");
  const rest = names.length - 2;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

/** The names of the options whose ids are chosen, or a count when none of them is listed. */
function chosenLine(
  chosen: readonly string[],
  options: readonly { readonly id: string; readonly name: string }[],
): string {
  const names = options.filter((option) => chosen.includes(option.id)).map((option) => option.name);
  return names.length > 0 ? namesLine(names) : `${chosen.length} selected`;
}

function toolsLine(config: AgentConfig, tools: readonly ToolOption[]): string {
  const attached = tools.filter((tool) => config.toolIds.includes(tool.id));
  const count = attached.length > 0 ? attached.length : config.toolIds.length;
  const noun = count === 1 ? "tool" : "tools";
  return attached.length > 0
    ? `${count} ${noun} · ${namesLine(attached.map((tool) => tool.name))}`
    : `${count} ${noun}`;
}

export function abilityLines(input: AbilityInput) {
  const { config, tools, knowledgeBases, mcpServers, searchProviderName } = input;
  const { transfer } = config.conversation;
  const { calendar } = config;

  return {
    transfer:
      transfer === undefined
        ? { isOn: false, line: OFF_LINES.transfer }
        : {
            isOn: true,
            line:
              transfer.destination === ""
                ? "Choose the number to hand callers to."
                : `To ${transfer.destination} · ${
                    transfer.mode === "warm" ? "rings until answered" : "hands over at once"
                  }`,
          },
    calendar:
      calendar === undefined
        ? { isOn: false, line: OFF_LINES.calendar }
        : {
            isOn: true,
            line:
              calendar.eventTypeId === ""
                ? "Choose what it books."
                : `${findProvider("calendar", calendar.provider)?.name ?? calendar.provider} · ${calendar.timeZone}`,
          },
    knowledge:
      config.knowledgeBaseIds.length === 0
        ? { isOn: false, line: OFF_LINES.knowledge }
        : { isOn: true, line: chosenLine(config.knowledgeBaseIds, knowledgeBases) },
    apps:
      config.mcpServerIds.length === 0
        ? { isOn: false, line: OFF_LINES.apps }
        : { isOn: true, line: chosenLine(config.mcpServerIds, mcpServers) },
    tools:
      config.toolIds.length === 0
        ? { isOn: false, line: OFF_LINES.tools }
        : { isOn: true, line: toolsLine(config, tools) },
    webSearch: config.webSearch
      ? {
          isOn: true,
          line:
            searchProviderName === null
              ? "No search provider is connected, so it cannot search yet."
              : `Searches with ${searchProviderName}.`,
        }
      : { isOn: false, line: OFF_LINES.webSearch },
  };
}
