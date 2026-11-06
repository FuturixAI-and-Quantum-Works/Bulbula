"use server";

import { z } from "zod";
import { languageTagSchema, modelIdSchema, runnableAgentConfigSchema } from "@voxai/core";
import { isUniqueViolation, listCredentials } from "@voxai/db";
import { runAction } from "../../../lib/action";
import { fieldErrorsFrom, type FormActionResult } from "../../../lib/action-result";
import {
  AGENT_NAME_INDEX,
  appendAgentVersion,
  createWorkspaceAgent,
} from "../../../lib/agent-lifecycle";
import { buildSetupConfig, chooseSetupProviders } from "../../../lib/agent-setup";

/**
 * Creating an agent from the create page, ready to take a call.
 *
 * The page has collected a stack, a voice and what the agent says, so the agent is created
 * together with its first saved settings, in one transaction: there is never a half-made
 * agent if the save is refused. The browser sends answers rather than a configuration, and
 * the stack is checked here against what the workspace has connected. Abilities and a phone
 * number are added from the agent's own page afterwards.
 */

const layerSchema = z.object({ provider: z.string().min(1).max(64), model: modelIdSchema });

const voiceGenderSchema = z.enum(["female", "male", "neutral"]);

const setupSchema = z.object({
  name: z.string().trim().min(1, "Give the agent a name.").max(100, "Use 100 characters or fewer."),
  language: languageTagSchema,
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
  stack: z.object({
    stt: layerSchema,
    llm: layerSchema,
    tts: layerSchema,
  }),
});

export type AgentSetupInput = z.input<typeof setupSchema>;

export type AgentSetupResult = FormActionResult<{
  readonly status: "created";
  readonly agentId: string;
}>;

const LAYER_NAMES = {
  stt: "speech to text",
  llm: "a language model",
  tts: "text to speech",
} as const;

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
      const connected = new Set(credentials.map((credential) => credential.provider));
      const unconnected = (["stt", "llm", "tts"] as const).filter(
        (layer) => !connected.has(answers.stack[layer].provider),
      );
      if (unconnected.length > 0) {
        return {
          status: "error",
          message: `Connect the provider for ${unconnected.map((layer) => LAYER_NAMES[layer]).join(" and ")} on the Connections page first.`,
        };
      }
      const carrier = chooseSetupProviders(
        credentials.map((credential) => credential.provider),
        answers.language,
      ).telephony[0];

      const config = runnableAgentConfigSchema.safeParse(
        buildSetupConfig(
          {
            name: answers.name,
            language: answers.language,
            greeting: answers.greeting,
            prompt: answers.prompt,
            telephonyProvider: carrier ?? "web",
            voice: {
              voiceId: answers.voice.voiceId,
              voiceName: answers.voice.voiceName,
              voiceGender: answers.voice.voiceGender,
            },
          },
          answers.stack,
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

      context.revalidate("/agents");
      return { status: "created", agentId };
    },
  );
}
