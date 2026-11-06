"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { findProvider } from "@voxai/core";
import { Box, Fieldset, Stack, Text } from "@voxai/ui";
import type {
  AgentVersionSummary,
  KnowledgeBaseOption,
  McpServerOption,
  PhoneNumberOption,
  ToolOption,
} from "../../lib/agent-queries";
import type { AdvancedSectionId } from "../../lib/advanced-settings";
import { AdvancedSettingsSheet } from "../advanced-settings/AdvancedSettingsSheet";
import { AbilitiesCard } from "./AbilitiesCard";
import { AdvancedRow } from "./AdvancedRow";
import { builderChecklist, nextStep } from "./checklist";
import type { AgentDraft } from "./draft";
import { EditorHeader } from "./EditorHeader";
import { pickupLine } from "./editor-header-state";
import { EditorMenu } from "./EditorMenu";
import { revealCard } from "./editor-navigation";
import { cardsWithPaths, placeForPath, placeLabels, type Place } from "./editor-places";
import { LeaveDialog } from "./LeaveDialog";
import { PhoneCard } from "./PhoneCard";
import { RetireDialog } from "./RetireDialog";
import { SaveBar } from "./SaveBar";
import { SaveErrors } from "./SaveErrors";
import { SaysCard } from "./SaysCard";
import { StackCard } from "./StackCard";
import { isCallView, TalkToAgentPanel } from "./TalkToAgentPanel";
import type { TestCallSession } from "./test-call";
import { useAgentDraft } from "./use-agent-draft";
import { useInboundNumber } from "./use-inbound-number";
import { formatSavedAt, useIsClient } from "./use-is-client";
import { useTestCall } from "./use-test-call";
import { useUnsavedGuard } from "./use-unsaved-guard";
import { useVersionRestore } from "./use-version-restore";
import { VersionsDrawer } from "./VersionsDrawer";

/**
 * The agent editor: four cards for what most people change, one row that opens everything
 * else, and a test call that stays beside them.
 *
 * It owns the draft through `useAgentDraft` and hands each card the slice it edits. Saving,
 * the unsaved-changes guard, restoring, and the phone number's save-on-change each live in
 * their own hook, so this file is only the arrangement: which card sits where, and what a
 * link to a refused field does.
 *
 * The form stays editable during a live call. A call runs the saved version, so edits do not
 * change it, and the panel says as much; locking the form would only stop someone fixing what
 * they just heard.
 */

export type AgentEditorProps = {
  agentId: string;
  /** The draft to open with: the live version's config, or the defaults. */
  initialDraft: AgentDraft;
  /** Null while the agent has never been saved. */
  liveVersion: number | null;
  versions: readonly AgentVersionSummary[];
  tools: readonly ToolOption[];
  knowledgeBases: readonly KnowledgeBaseOption[];
  mcpServers: readonly McpServerOption[];
  numbers: readonly PhoneNumberOption[];
  initialInboundPhoneNumberId: string | null;
  /** Registry ids of the providers this workspace has a credential for. */
  connectedProviders: readonly string[];
  /** Where an app's sign-in returns to, for connecting one from Abilities. */
  appRedirectUri: string;
  /** A stand-in call, for the development preview. The route never passes one. */
  testSession?: TestCallSession | undefined;
};

export function AgentEditor({
  agentId,
  initialDraft,
  liveVersion,
  versions,
  tools,
  knowledgeBases,
  mcpServers,
  numbers,
  initialInboundPhoneNumberId,
  connectedProviders,
  appRedirectUri,
  testSession,
}: AgentEditorProps) {
  const router = useRouter();
  const isClient = useIsClient();
  const connected = useMemo(() => new Set(connectedProviders), [connectedProviders]);

  const state = useAgentDraft({ agentId, initialDraft, liveVersion });
  const { draft, savedDraft, changes, standing, failure, updateConfig } = state;
  const guard = useUnsavedGuard(agentId, state.dirtyRef);
  const restore = useVersionRestore(agentId);
  const [numberId, changeNumber] = useInboundNumber(agentId, initialInboundPhoneNumberId);
  const ownCall = useTestCall({ agentId });
  const testCall = testSession ?? ownCall;

  const [isVersionsOpen, setIsVersionsOpen] = useState(false);
  const [isRetireOpen, setIsRetireOpen] = useState(false);
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
  const [advancedFocus, setAdvancedFocus] = useState<AdvancedSectionId | undefined>(undefined);

  const errorFor = (path: string): string | undefined => standing.fieldErrors[path];
  const refused = Object.entries(standing.fieldErrors);
  const edited = cardsWithPaths(changes);
  const hasAdvancedError = refused.some(([path]) => placeForPath(path)?.kind === "advanced");

  function openAdvanced(section: AdvancedSectionId | undefined): void {
    setAdvancedFocus(section);
    setIsAdvancedOpen(true);
  }

  function goTo(place: Place): void {
    if (place.kind === "card") revealCard(place.card);
    else openAdvanced(place.section);
  }

  /**
   * Saves, and when the only fields refused are in the sheet, opens the sheet, because the
   * cards show nothing wrong and the person would otherwise be left looking for it.
   */
  async function handleSave(): Promise<boolean> {
    const outcome = await state.save();
    if (outcome.kind === "invalid") {
      const places = Object.keys(outcome.failure.fieldErrors).map(placeForPath);
      const section = places.find((place) => place?.kind === "advanced");
      if (section?.kind === "advanced" && !places.some((place) => place?.kind === "card")) {
        openAdvanced(section.section);
      }
    }
    return outcome.kind === "saved";
  }

  const blocker = nextStep(builderChecklist(draft, connected));
  const number = numbers.find((option) => option.id === numberId)?.e164 ?? null;
  const carrier =
    findProvider("telephony", draft.config.telephonyProvider)?.name ??
    draft.config.telephonyProvider;

  const liveEntry = versions.find((version) => version.version === liveVersion);
  const savedAtLabel =
    isClient && liveEntry !== undefined ? formatSavedAt(liveEntry.createdAt) : null;
  const savedSynthesizer = savedDraft.config.synthesizer;
  const voiceLabel =
    savedSynthesizer.voiceId === ""
      ? null
      : `${savedSynthesizer.voiceName ?? savedSynthesizer.voiceId}, ${
          findProvider("tts", savedSynthesizer.provider)?.name ?? savedSynthesizer.provider
        }`;

  const isInCall = isCallView(testCall);
  const showsSaveBar = changes.length > 0 || liveVersion === null || failure !== null;
  const name = draft.name.trim() === "" ? "this agent" : draft.name;

  return (
    <Fieldset legend="Agent configuration" legendHidden disabled={restore.isRestoring}>
      <Stack gap="xl">
        <EditorHeader
          name={draft.name}
          liveVersion={liveVersion}
          changeCount={changes.length}
          hasRefusal={failure !== null}
          blocker={blocker}
          onFix={(card) => revealCard(card)}
          pickup={pickupLine(number, carrier)}
          menu={
            <EditorMenu
              agentId={agentId}
              agentName={name}
              onOpenVersions={() => setIsVersionsOpen(true)}
              onRetire={() => setIsRetireOpen(true)}
            />
          }
        />

        <SaveErrors
          refused={refused}
          message={refused.length === 0 ? standing.message : null}
          liveVersion={liveVersion}
          onGo={goTo}
        />

        <Box
          className={
            isInCall
              ? "grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_var(--spacing-test-panel-live)]"
              : "grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_var(--spacing-test-panel)]"
          }
        >
          <Stack gap="md" className="min-w-0">
            <SaysCard
              draft={draft}
              edit={state.edit}
              updateConfig={updateConfig}
              errorFor={errorFor}
              isEdited={edited.has("says")}
            />
            <StackCard
              draft={draft}
              updateConfig={updateConfig}
              connectedProviders={connectedProviders}
              errorFor={errorFor}
              isEdited={edited.has("voice")}
            />
            <AbilitiesCard
              draft={draft}
              updateConfig={updateConfig}
              errorFor={errorFor}
              isEdited={edited.has("abilities")}
              tools={tools}
              knowledgeBases={knowledgeBases}
              mcpServers={mcpServers}
              connectedProviders={connected}
              appRedirectUri={appRedirectUri}
            />
            <PhoneCard
              agentId={agentId}
              telephonyProvider={draft.config.telephonyProvider}
              updateConfig={updateConfig}
              numbers={numbers}
              inboundPhoneNumberId={numberId}
              onInboundNumberChange={changeNumber}
              connectedProviders={connected}
              errorFor={errorFor}
              isEdited={edited.has("phone")}
            />
            <AdvancedRow
              config={draft.config}
              hasError={hasAdvancedError}
              onOpen={() => openAdvanced(undefined)}
            />
          </Stack>

          {/*
            After the form on a phone, so the visual order is the focus order. The card is a
            screen tall at that width, and ahead of the form it would bury the cards.
          */}
          <Stack
            gap="sm"
            as="aside"
            aria-label="Test call"
            className="xl:sticky xl:top-6 xl:self-start"
          >
            <TalkToAgentPanel
              agentName={name}
              session={testCall}
              liveVersion={liveVersion}
              unsavedChangeCount={changes.length}
              isMissingVoice={savedSynthesizer.voiceId === ""}
              savedAtLabel={savedAtLabel}
              voiceLabel={voiceLabel}
            />
            {/*
              The id, shown rather than hidden. It is what an API call and a support
              conversation both need, and a page that keeps it secret makes the user dig it
              out of the URL bar.
            */}
            <Text size="xs" tone="subtle" mono>
              Agent id {agentId}
            </Text>
          </Stack>
        </Box>

        {showsSaveBar ? (
          <SaveBar
            changeCount={changes.length}
            changedSections={placeLabels(changes)}
            isFirstSave={liveVersion === null}
            changeNote={draft.changeNote}
            onChangeNote={(next) => state.edit({ changeNote: next })}
            onSave={() => void handleSave()}
            onDiscard={state.discard}
            isSaving={state.isSaving}
            fieldsToFix={refused.length}
            errorMessage={refused.length === 0 ? standing.message : null}
          />
        ) : null}
      </Stack>

      <AdvancedSettingsSheet
        open={isAdvancedOpen}
        onOpenChange={(next) => {
          setIsAdvancedOpen(next);
          if (!next) setAdvancedFocus(undefined);
        }}
        config={draft.config}
        onChange={(next) => updateConfig(() => next)}
        errorFor={errorFor}
        focusSection={advancedFocus}
      />

      <VersionsDrawer
        open={isVersionsOpen}
        onOpenChange={setIsVersionsOpen}
        versions={versions}
        liveVersion={liveVersion}
        isDirty={state.isDirty}
        isRestoring={restore.isRestoring}
        restoringVersion={restore.restoringVersion}
        onRestore={restore.restore}
      />

      <RetireDialog
        open={isRetireOpen}
        onOpenChange={setIsRetireOpen}
        agentId={agentId}
        agentName={name}
        number={number}
      />

      <LeaveDialog
        open={guard.blockedHref !== null}
        isSaving={state.isSaving}
        onStay={guard.release}
        onSaveAndLeave={() => {
          const href = guard.blockedHref;
          void handleSave().then((isSaved) => {
            // A refused save keeps the person here, on the field that needs fixing.
            guard.release();
            if (isSaved && href !== null) {
              state.dirtyRef.current = false;
              router.push(href);
            }
          });
        }}
        onDiscardAndLeave={() => {
          const href = guard.blockedHref;
          guard.release();
          if (href !== null) {
            // Cleared before navigating so `beforeunload` does not prompt a second time for a
            // decision already made. A ref, because the navigation happens in this same tick.
            state.dirtyRef.current = false;
            router.push(href);
          }
        }}
      />
    </Fieldset>
  );
}
