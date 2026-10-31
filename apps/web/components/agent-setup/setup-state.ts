import type { CalendarConfig, McpToolChoice, TransferConfig } from "@voxai/core";
import type { SetupVoice } from "../../lib/agent-setup";
import type { AgentTemplateId } from "../../lib/agent-templates";

/**
 * What the setup flow holds while someone answers it, across all six steps.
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
  /**
   * Which of the three pick-from-a-list abilities are switched on. Held apart from the
   * picks themselves because a switch can be on with nothing picked yet, and the step
   * has to remember that when the person goes forward and back.
   */
  openAbilities: readonly OpenAbility[];
  telephonyProvider: string;
  inboundNumberId: string | null;
};

export type OpenAbility = "knowledge" | "apps" | "tools";

/** The step names in the indicator, in order. Each is also where "Change" on the review goes. */
export const SETUP_STEPS = ["Purpose", "Voice", "Script", "What it can do", "Phone", "Test"];

export const STEP_PURPOSE = 0;
export const STEP_VOICE = 1;
export const STEP_SCRIPT = 2;
export const STEP_ABILITIES = 3;
export const STEP_PHONE = 4;
export const STEP_TEST = 5;
