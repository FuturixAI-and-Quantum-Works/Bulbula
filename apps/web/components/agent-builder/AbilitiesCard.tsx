"use client";

import { Badge, RowList, SectionCard } from "@voxai/ui";
import { searchProviders } from "@voxai/core";
import type { KnowledgeBaseOption, McpServerOption, ToolOption } from "../../lib/agent-queries";
import { abilityLines } from "./ability-lines";
import { AbilityApps } from "./abilities/AbilityApps";
import { AbilityCalendar } from "./abilities/AbilityCalendar";
import { AbilityKnowledge } from "./abilities/AbilityKnowledge";
import { AbilityTools } from "./abilities/AbilityTools";
import { AbilityTransfer } from "./abilities/AbilityTransfer";
import { AbilityWebSearch } from "./abilities/AbilityWebSearch";
import type { AgentDraft } from "./draft";
import { EDITOR_CARD_LABELS } from "./editor-places";
import type { ConfigUpdate } from "./use-agent-draft";

/**
 * Abilities: what the agent can do beyond talking, each a switch with one line saying what
 * it is set to. The choices behind a switch open under its own row while it is on.
 *
 * Every one of these is set up for the workspace elsewhere, on the Tools, Connections and
 * Knowledge pages, and only turned on here, so a list that is empty says where to add the
 * first one.
 */

export type AbilitiesCardProps = {
  draft: AgentDraft;
  updateConfig: ConfigUpdate;
  errorFor: (path: string) => string | undefined;
  isEdited: boolean;
  tools: readonly ToolOption[];
  knowledgeBases: readonly KnowledgeBaseOption[];
  mcpServers: readonly McpServerOption[];
  /** Registry ids of the providers this workspace has a credential for. */
  connectedProviders: ReadonlySet<string>;
  appRedirectUri: string;
};

export function AbilitiesCard({
  draft,
  updateConfig,
  errorFor,
  isEdited,
  tools,
  knowledgeBases,
  mcpServers,
  connectedProviders,
  appRedirectUri,
}: AbilitiesCardProps) {
  const { config } = draft;
  const searchProviderName =
    searchProviders.find((provider) => connectedProviders.has(provider.id))?.name ?? null;
  const lines = abilityLines({ config, tools, knowledgeBases, mcpServers, searchProviderName });
  const common = { config, updateConfig, errorFor };

  return (
    <SectionCard
      id="abilities"
      title={EDITOR_CARD_LABELS.abilities}
      aside={
        isEdited ? (
          <Badge size="sm" tone="warning">
            Edited
          </Badge>
        ) : undefined
      }
    >
      <RowList label="Abilities">
        <AbilityTransfer {...common} state={lines.transfer} />
        <AbilityCalendar
          {...common}
          state={lines.calendar}
          connectedProviders={connectedProviders}
        />
        <AbilityKnowledge {...common} state={lines.knowledge} knowledgeBases={knowledgeBases} />
        <AbilityApps
          {...common}
          state={lines.apps}
          mcpServers={mcpServers}
          appRedirectUri={appRedirectUri}
        />
        <AbilityTools {...common} state={lines.tools} tools={tools} />
        <AbilityWebSearch
          {...common}
          state={lines.webSearch}
          searchProviderName={searchProviderName}
        />
      </RowList>
    </SectionCard>
  );
}
