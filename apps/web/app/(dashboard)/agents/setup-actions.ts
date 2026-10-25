"use server";

import { z } from "zod";
import {
  calendarConfigSchema,
  languageTagSchema,
  mcpToolChoiceSchema,
  runnableAgentConfigSchema,
  transferConfigSchema,
} from "@voxai/core";
import { isUniqueViolation, listCredentials } from "@voxai/db";
import { runAction } from "../../../lib/action";
import { fieldErrorsFrom, type FormActionResult } from "../../../lib/action-result";
import {
  AGENT_NAME_INDEX,
  appendAgentVersion,
  createWorkspaceAgent,
  setAgentNumber,
} from "../../../lib/agent-lifecycle";
import { buildSetupConfig, chooseSetupProviders } from "../../../lib/agent-setup";

/**
 * Creating an agent from the setup flow, ready to take a call.
 *
 * Unlike the bare "name it" create, setup has collected a voice and everything else a
 * call needs, so the agent is created together with its first saved settings, in one
 * transaction: there is never a half-made agent if the save is refused. The speech and
 * model providers are chosen here from what the workspace has connected, which is why
 * the browser sends answers rather than a configuration.
 */

const voiceGenderSchema = z.enum(["female", "male", "neutral"]);

const setupSchema = z.object({
  name: z.string().trim().min(1, "Give the agent a name.").max(100, "Use 100 characters or fewer."),
  language: languageTagSchema,
  secondLanguage: languageTagSchema.nullable(),
  greeting: z.string().trim().min(1, "Write what the agent says first.").max(1000),
  prompt: z
    .string()
    .trim()
    .min(1, "Describe what the agent should do.")
    .max(24_000, "The instructions are too long to store."),
  voice: z.object({
    voiceId: z.string().min(1, "Choose a voice."),
    voiceName: z.string().max(200).nullable(),
    voiceGender: voiceGenderSchema.optional(),
  }),
  transfer: transferConfigSchema.nullable(),
  calendar: calendarConfigSchema.nullable(),
  webSearch: z.boolean(),
  mcpServerIds: z.array(z.string().uuid()).max(10),
  mcpToolChoices: z.array(mcpToolChoiceSchema).max(10),
  toolIds: z.array(z.string().uuid()).max(50),
  knowledgeBaseIds: z.array(z.string().uuid()).max(20),
  telephonyProvider: z.string().min(1, "Choose how calls are carried."),
  inboundNumberId: z.string().uuid().nullable(),
});

export type AgentSetupInput = z.input<typeof setupSchema>;

export type AgentSetupResult = FormActionResult<{
  readonly status: "created";
  readonly agentId: string;
  /** Set when the agent was made but its number could not be attached. */
  readonly numberWarning: string | null;
}>;

const LAYER_NAMES = { stt: "speech recognition", llm: "a language model", tts: "a voice" } as const;

export async function createAgentFromSetup(input: AgentSetupInput): Promise<AgentSetupResult> {
  return runAction(
    { role: "member", returnTo: "/agents/new" },
    async (context): Promise<AgentSetupResult> => {
      const parsed = setupSchema.safeParse(input);
      if (!parsed.success) {
        return {
          status: "invalid",
          message: "Some answers need attention.",
          fieldErrors: fieldErrorsFrom(parsed.error.issues),
        };
      }
      const answers = parsed.data;

      const credentials = await listCredentials({ workspaceId: context.workspace.id });
      const chosen = chooseSetupProviders(
        credentials.map((credential) => credential.provider),
        answers.language,
      );
      const { stt, llm, tts } = chosen;
      if (stt === null || llm === null || tts === null) {
        const missing = (["stt", "llm", "tts"] as const)
          .filter((layer) => chosen[layer] === null)
          .map((layer) => LAYER_NAMES[layer]);
        return {
          status: "error",
          message: `Connect a provider for ${missing.join(" and ")} on the Connections page first.`,
        };
      }

      const config = runnableAgentConfigSchema.safeParse(
        buildSetupConfig(
          {
            ...answers,
            voice: {
              voiceId: answers.voice.voiceId,
              voiceName: answers.voice.voiceName,
              voiceGender: answers.voice.voiceGender,
            },
          },
          { stt, llm, tts },
        ),
      );
      if (!config.success) {
        return {
          status: "invalid",
          message: "These settings cannot take a call yet.",
          fieldErrors: fieldErrorsFrom(config.error.issues),
        };
      }

      let agentId: string;
      try {
        const created = await context.db.transaction(async (tx) => {
          const agent = await createWorkspaceAgent(tx, {
            workspaceId: context.workspace.id,
            userId: context.user.id,
            name: answers.name,
            description: null,
          });
          if (agent.status !== "created") return agent;
          const saved = await appendAgentVersion(tx, {
            workspaceId: context.workspace.id,
            agentId: agent.agentId,
            userId: context.user.id,
            snapshot: { config: config.data, systemPrompt: answers.prompt, localizedPrompts: null },
            changeNote: "Created with setup",
          });
          if (saved.status !== "saved") {
            throw new Error(`The new agent's first settings were not saved: ${saved.status}`);
          }
          return agent;
        });
        if (created.status !== "created") return created;
        agentId = created.agentId;
      } catch (cause) {
        if (isUniqueViolation(cause, AGENT_NAME_INDEX)) {
          return {
            status: "invalid",
            message: "That name is taken.",
            fieldErrors: { name: "Another agent in this workspace already has this name." },
          };
        }
        throw new Error("Failed to create an agent from setup", { cause });
      }

      let numberWarning: string | null = null;
      if (answers.inboundNumberId !== null) {
        const bound = await setAgentNumber(context.db, {
          workspaceId: context.workspace.id,
          agentId,
          numberId: answers.inboundNumberId,
        });
        if (bound.status !== "bound") {
          numberWarning = "The agent was created, but its phone number could not be attached.";
        }
      }

      context.revalidate("/agents");
      return { status: "created", agentId, numberWarning };
    },
  );
}
