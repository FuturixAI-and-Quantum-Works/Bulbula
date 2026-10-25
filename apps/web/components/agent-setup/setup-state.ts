import type { CalendarConfig, McpToolChoice, TransferConfig } from "@voxai/core";
import type { SetupVoice } from "../../lib/agent-setup";
import type { AgentTemplateId } from "../../lib/agent-templates";

/**
 * What the setup flow holds while someone answers it, across all four steps.
 *
 * The greeting and instructions follow the template, business name, language and
 * voice until the person edits them; after that they are theirs and nothing
 * overwrites them. `greetingEdited` and `promptEdited` are that line.
 */
export type SetupState = {
  templateId: AgentTemplateId;
  name: string;
  /** Whether the name was typed rather than taken from the template. */
  nameEdited: boolean;
  business: string;
  language: string;
  secondLanguage: string | null;
  greeting: string;
  greetingEdited: boolean;
  prompt: string;
  promptEdited: boolean;
  voice: SetupVoice;
  transfer: TransferConfig | undefined;
  calendar: CalendarConfig | undefined;
  webSearch: boolean;
  mcpServerIds: readonly string[];
  mcpToolChoices: readonly McpToolChoice[];
  toolIds: readonly string[];
  knowledgeBaseIds: readonly string[];
  telephonyProvider: string;
  inboundNumberId: string | null;
};

export const SETUP_STEPS = ["Purpose", "Voice and script", "What it can do", "Phone and test"];
