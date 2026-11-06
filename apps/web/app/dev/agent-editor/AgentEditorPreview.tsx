"use client";

import { useMemo, useRef, useState } from "react";
import { agentConfigSchema } from "@voxai/core";
import { TooltipProvider } from "@voxai/ui";
import { AgentEditor } from "../../../components/agent-builder/AgentEditor";
import type { AgentDraft } from "../../../components/agent-builder/draft";
import {
  EditorActionsProvider,
  type EditorActions,
} from "../../../components/agent-builder/editor-actions";
import { VoiceSourceProvider } from "../../../components/voice-library";
import type { AgentVersionSummary } from "../../../lib/agent-queries";
import { fakeActions } from "../stack/StackPreview";
import { sampleVoiceSource } from "../voice-library/sample-voices";
import {
  AGENT_ID,
  CONNECTED,
  FIRST_VERSIONS,
  KNOWLEDGE_BASES,
  LIVE_CALL,
  MCP_SERVERS,
  NEW_DRAFT,
  NUMBERS,
  SAVED_DRAFT,
  TOOLS,
  VERSION_ONE,
} from "./preview-data";

/**
 * Development only: the editor with its server actions replaced by stand-ins that answer
 * after a short wait. A save really does move the preview to a new version, so the header,
 * the unsaved bar, the version history and a restore all behave as they would for real.
 */

export type PreviewScenario = "saved" | "new" | "refuse-card" | "refuse-advanced" | "call";

const LATENCY_MS = 500;
const MAX_TEMPERATURE = 1.5;

function wait(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, LATENCY_MS);
  });
}

type World = {
  /** What the editor opens with, which a save or a restore replaces, as a refresh would. */
  readonly draft: AgentDraft;
  readonly liveVersion: number | null;
  readonly versions: readonly AgentVersionSummary[];
};

function startingWorld(scenario: PreviewScenario): World {
  return scenario === "new"
    ? { draft: NEW_DRAFT, liveVersion: null, versions: [] }
    : { draft: SAVED_DRAFT, liveVersion: 2, versions: FIRST_VERSIONS };
}

/** What a save refuses, as the server would: by dotted path. */
function refusalFor(draft: AgentDraft, scenario: PreviewScenario, isFirstSave: boolean) {
  const refused: Record<string, string> = {};
  if (draft.name.trim() === "") refused.name = "Give the agent a name.";
  if (draft.config.synthesizer.voiceId === "") {
    refused["config.synthesizer.voiceId"] = "Choose a voice.";
  }
  if (draft.config.llm.temperature > MAX_TEMPERATURE) {
    refused["config.llm.temperature"] = `Temperature can be at most ${MAX_TEMPERATURE}.`;
  }
  if (isFirstSave && scenario === "refuse-card") {
    refused.systemPrompt = "The instructions use a variable no call provides.";
  }
  if (isFirstSave && scenario === "refuse-advanced") {
    refused["config.conversation.maxDurationSec"] = "A call cannot be longer than an hour.";
    refused["config.conversation.hangupAfterSilenceSec"] =
      "Choose a time between 5 and 120 seconds.";
  }
  return refused;
}

export function AgentEditorPreview({ scenario }: { readonly scenario: PreviewScenario }) {
  const [world, setWorld] = useState(() => startingWorld(scenario));
  // Read by the stand-ins, which are made once, so they see the latest without being rebuilt.
  const latest = useRef(world);
  latest.current = world;
  const hasRefused = useRef(false);
  const snapshots = useRef(
    new Map<number, AgentDraft>([
      [1, VERSION_ONE],
      [2, SAVED_DRAFT],
    ]),
  );

  const actions = useMemo<EditorActions>(() => {
    function commit(draft: AgentDraft, note: string | null): number {
      const version = Math.max(0, ...latest.current.versions.map((entry) => entry.version)) + 1;
      snapshots.current.set(version, draft);
      setWorld({
        draft,
        liveVersion: version,
        versions: [
          { version, changeNote: note, createdAt: new Date() },
          ...latest.current.versions,
        ],
      });
      return version;
    }

    return {
      save: async (_agentId, input) => {
        await wait();
        // Parsed as the server does, which fills in the defaults a draft leaves out.
        const config = agentConfigSchema.safeParse(input.config);
        if (!config.success) {
          return { status: "error", message: config.error.issues[0]?.message ?? "Not valid." };
        }
        const draft: AgentDraft = {
          name: input.name,
          description: input.description ?? "",
          systemPrompt: input.systemPrompt,
          changeNote: "",
          config: config.data,
        };
        const isFirstSave = !hasRefused.current;
        const refused = refusalFor(draft, scenario, isFirstSave);
        hasRefused.current = true;
        if (Object.keys(refused).length > 0) {
          return {
            status: "invalid",
            message: "Some settings need attention.",
            fieldErrors: refused,
          };
        }
        return { status: "saved", version: commit(draft, input.changeNote ?? null) };
      },
      revert: async (_agentId, version) => {
        await wait();
        const snapshot = snapshots.current.get(version);
        if (snapshot === undefined) return { status: "error", message: "That version is gone." };
        return { status: "saved", version: commit(snapshot, `Restored version ${version}`) };
      },
      bindNumber: async () => {
        await wait();
        return { status: "ok" };
      },
      duplicate: async () => {
        await wait();
        return { status: "created", agentId: "copy-of-preview" };
      },
      archive: async () => {
        await wait();
        return { status: "ok" };
      },
      connect: fakeActions("ok"),
    };
  }, [scenario]);

  return (
    // The dashboard shell provides tooltips, and this page is outside it.
    <TooltipProvider>
      <EditorActionsProvider value={actions}>
        <VoiceSourceProvider value={sampleVoiceSource}>
          <AgentEditor
            agentId={AGENT_ID}
            initialDraft={world.draft}
            liveVersion={world.liveVersion}
            versions={world.versions}
            tools={TOOLS}
            knowledgeBases={KNOWLEDGE_BASES}
            mcpServers={MCP_SERVERS}
            numbers={NUMBERS}
            initialInboundPhoneNumberId="num-1"
            connectedProviders={CONNECTED}
            appRedirectUri="http://localhost:3000/api/mcp/callback"
            testSession={scenario === "call" ? LIVE_CALL : undefined}
          />
        </VoiceSourceProvider>
      </EditorActionsProvider>
    </TooltipProvider>
  );
}
