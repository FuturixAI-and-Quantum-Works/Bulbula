"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import {
  Alert01Icon,
  Chat01Icon,
  Clock01Icon,
  Settings02Icon,
  TelephoneIcon,
  VoiceIcon,
  WrenchIcon,
} from "@hugeicons/core-free-icons";
import {
  calendarProviders,
  findProvider,
  searchProviders,
  type AgentConfig,
  type CallGuardrails,
  type ConversationConfig,
  type LlmConfig,
  type SynthesizerConfig,
  type TranscriberConfig,
} from "@voxai/core";
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Fieldset,
  Icon,
  Row,
  SectionRail,
  Stack,
  Switch,
  Text,
  toast,
  type SectionRailItem,
} from "@voxai/ui";
import {
  revertAgentToVersion,
  saveAgent,
  setInboundNumber,
  type SaveAgentResult,
} from "../../app/(dashboard)/agents/actions";
import type {
  AgentVersionSummary,
  KnowledgeBaseOption,
  McpServerOption,
  PhoneNumberOption,
  ToolOption,
} from "../../lib/agent-queries";
import { BasicsTab } from "./BasicsTab";
import { builderChecklist } from "./checklist";
import { ConversationTab } from "./ConversationTab";
import {
  changedPaths,
  countBySection,
  errorLookup,
  interpretSaveResult,
  isDirty,
  isAdvancedPath,
  standingErrors,
  toSectionId,
  versionAdoption,
  type AgentDraft,
  type SaveFailure,
  type SectionId,
} from "./draft";
import { ModelTab } from "./ModelTab";
import { ProviderConnectionsProvider } from "./ProviderConnectionNote";
import { PromptTab } from "./PromptTab";
import { SaveBar } from "./SaveBar";
import { TalkToAgentPanel } from "./TalkToAgentPanel";
import { useTestCall } from "./use-test-call";
import { TelephonyTab } from "./TelephonyTab";
import { AddMcpServerDialog } from "../AddMcpServerDialog";
import { AdvancedHint } from "./AdvancedHint";
import { ToolsTab } from "./ToolsTab";
import { useAdvancedSettings } from "./use-advanced-settings";
import { TranscriberTab } from "./TranscriberTab";
import { ProviderStack } from "./ProviderStack";
import { VoiceTab } from "./VoiceTab";

/**
 * The agent builder: a split view with the configuration on the left, organised by a
 * section rail, and a test-call panel on the right.
 *
 * Owns the whole draft in one state object and hands each section its own slice. That
 * is what makes the two hard requirements on this screen tractable: "has anything
 * changed" is one comparison against the snapshot the page loaded, and the save
 * payload is the thing being edited rather than something reassembled from twenty
 * variables at submit time — where one forgotten field is a silent data loss.
 *
 * ## Unsaved-changes protection
 *
 * Someone can spend ten minutes tuning this. Losing that to a stray click on a nav
 * item is unacceptable, so there are two guards, because no single one covers both
 * ways out of this page:
 *
 * - `beforeunload` catches a closed tab, a reload, and a link to another site. The
 *   browser shows its own dialog; the message cannot be customised.
 * - A click-capture listener catches in-app navigation, which `beforeunload` never
 *   fires for. Next's client router does not expose a navigation-blocking hook, so
 *   the link is intercepted before the router sees it and the user is asked first.
 *
 * ## Errors reach their field
 *
 * The server returns field errors keyed by dotted path, and each section is handed a
 * lookup bound to its own prefix. A section asks for `endpointingMs` and gets whatever
 * the server reported at `config.transcriber.endpointingMs`. Errors in a section the
 * user is not looking at are marked on the rail, because a save that fails silently
 * elsewhere is indistinguishable from one that did nothing. An error clears as soon as
 * its own field is edited, so a fixed field stops being red before the next save.
 */

export type AgentBuilderProps = {
  agentId: string;
  agentName: string;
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
  /** Where an app's sign-in returns to, for connecting one from the Tools tab. */
  appRedirectUri: string;
};

/**
 * A store that never changes, for `useSyncExternalStore` to tell server from client.
 *
 * Version timestamps render in the viewer's locale and timezone, which the server
 * does not know, so they render only after hydration instead of mismatching.
 */
function subscribeToNothing(): () => void {
  return () => {};
}

/** Whether a carrier can hand a live call to another number, from the catalogue. */
function carrierSupportsTransfer(telephonyProvider: string): boolean {
  const provider = findProvider("telephony", telephonyProvider);
  return provider !== undefined && "callTransfer" in provider && provider.callTransfer;
}

export function AgentBuilder({
  agentId,
  agentName,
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
}: AgentBuilderProps) {
  const router = useRouter();

  /**
   * The snapshot to compare against, and the draft being edited.
   *
   * `savedDraft` is replaced on a successful save rather than being re-read from the
   * server, so the dirty check has a stable baseline that does not depend on a
   * refresh landing.
   */
  const [savedDraft, setSavedDraft] = useState(initialDraft);
  const [draft, setDraft] = useState(initialDraft);

  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [activeSection, setActiveSection] = useState<SectionId>("essentials");
  const [isAdvanced, setAdvanced] = useAdvancedSettings();
  /** An app connected from the Tools tab, turned on once the refreshed list has it. */
  const [pendingApp, setPendingApp] = useState<string | null>(null);
  useEffect(() => {
    if (pendingApp === null) return;
    const server = mcpServers.find((candidate) => candidate.name === pendingApp);
    if (server === undefined) return;
    setPendingApp(null);
    setDraft((current) =>
      current.config.mcpServerIds.includes(server.id)
        ? current
        : {
            ...current,
            config: {
              ...current.config,
              mcpServerIds: [...current.config.mcpServerIds, server.id],
            },
          },
    );
  }, [mcpServers, pendingApp]);

  /** The number binding, saved on change rather than with the form. See below. */
  const [inboundNumberId, setInboundNumberId] = useState(initialInboundPhoneNumberId);

  /** The pending navigation an unsaved-changes prompt is holding back. */
  const [blockedHref, setBlockedHref] = useState<string | null>(null);

  /**
   * A restore, from the action through the refresh that delivers its config.
   *
   * The form is read-only for the whole span. An edit typed before the refreshed
   * props land would be measured against the pre-restore snapshot, and the next
   * save would silently overwrite the version just restored.
   */
  const [isRestoring, startRestore] = useTransition();
  /** Which row's Restore was pressed, so only that one shows a spinner. */
  const [restoringVersion, setRestoringVersion] = useState<number | null>(null);

  const isClient = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );

  const connected = useMemo(() => new Set(connectedProviders), [connectedProviders]);
  const testCall = useTestCall({ agentId });

  /** Whether anything at all differs, including a typed change note. */
  const dirty = isDirty(savedDraft, draft);
  /** The settings that differ, which is what the bar counts. */
  const changes = useMemo(() => changedPaths(savedDraft, draft), [savedDraft, draft]);

  /*
    Adopt the server's draft when the live version moves under a clean draft.

    A restore appends a version this component never edited, so its config only
    arrives through the refreshed props. A dirty draft is left alone: those edits
    were typed after the save that moved the version, and dropping them is the data
    loss the unsaved-changes guard exists to prevent.
  */
  const [loadedVersion, setLoadedVersion] = useState(liveVersion);
  const adoption = versionAdoption(liveVersion, loadedVersion, dirty);
  if (adoption !== "unchanged") {
    setLoadedVersion(liveVersion);
    if (adoption === "adopt") {
      setSavedDraft(initialDraft);
      setDraft(initialDraft);
    }
  }

  /*
    Mirrored into a ref so the event listeners below can read the current value
    without being torn down and rebuilt on every keystroke. A `beforeunload`
    handler re-registered on each render is both wasteful and a source of missed
    events during the swap.
  */
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  /** Patches one section of the config, leaving the rest untouched. */
  const patchConfig = useCallback(
    <K extends "llm" | "synthesizer" | "transcriber" | "conversation">(
      key: K,
      patch: Partial<AgentConfig[K]>,
    ) => {
      setDraft((current) => ({
        ...current,
        config: {
          ...current.config,
          [key]: { ...current.config[key], ...patch },
        },
      }));
    },
    [],
  );

  /** Sets a top-level config field, for the ones that are not objects. */
  const setConfigField = useCallback(
    <K extends keyof AgentConfig>(key: K, next: AgentConfig[K]) => {
      setDraft((current) => ({ ...current, config: { ...current.config, [key]: next } }));
    },
    [],
  );

  // ---------------------------------------------------------------- guards

  useEffect(() => {
    function handleBeforeUnload(event: BeforeUnloadEvent): void {
      if (!dirtyRef.current) {
        return;
      }
      // Both lines are required for cross-browser coverage: `preventDefault` is the
      // standard, and assigning `returnValue` is what older WebKit honours. The
      // string itself is never shown — browsers replaced custom messages with their
      // own years ago to stop the dialog being used for scams.
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  useEffect(() => {
    /**
     * Intercepts an in-app link click while the draft is dirty.
     *
     * In the capture phase, so it runs before Next's router picks the click up —
     * once the router has started the navigation there is no supported way to stop
     * it. Only plain left clicks are held: a modifier or middle click opens a new
     * tab and leaves this page intact, so blocking those would be obstruction rather
     * than protection.
     */
    function handleClick(event: MouseEvent): void {
      if (!dirtyRef.current || event.defaultPrevented) {
        return;
      }
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }

      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }

      const anchor = target.closest("a");
      if (anchor === null) {
        return;
      }

      const href = anchor.getAttribute("href");
      // Same-page anchors and external links are left alone: the first does not
      // unmount anything, and the second is already covered by `beforeunload`.
      if (href === null || href.startsWith("#") || anchor.target === "_blank") {
        return;
      }
      if (href.startsWith(`/agents/${agentId}`)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      setBlockedHref(href);
    }

    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, [agentId]);

  // ---------------------------------------------------------------- errors

  /**
   * The errors still standing: those from the last refused save whose field has not
   * been edited since. A fixed field stops being red the moment it is touched, rather
   * than staying red until a second save proves what the user already knows.
   */
  const standing = useMemo(() => standingErrors(failure, draft), [failure, draft]);

  const fieldErrors = standing.fieldErrors;
  const errorFor = (path: string): string | undefined => fieldErrors[path];

  const errorCountBySection = useMemo(
    () => countBySection(Object.keys(fieldErrors)),
    [fieldErrors],
  );
  const changeCountBySection = useMemo(() => countBySection(changes), [changes]);

  /**
   * Problems the saved config already has, whether or not a save has been tried.
   *
   * Only the voice for now: every seeded agent and every new one starts without one,
   * and "Save" refusing is a poor way to learn it. Shown on the rail and in the test
   * panel so the gap is visible on arrival.
   */
  const isMissingVoice = draft.config.synthesizer.voiceId === "";

  /** What the Basics tab says is still missing, from the draft as it is being edited. */
  const checklist = useMemo(() => builderChecklist(draft, connected), [draft, connected]);

  // ----------------------------------------------------------------- save

  /** Saves the draft. Resolves true when it was saved, false when it was refused. */
  async function handleSave(): Promise<boolean> {
    setIsSaving(true);
    setFailure(null);

    let result: SaveAgentResult;
    try {
      result = await saveAgent(agentId, {
        name: draft.name,
        description: draft.description.trim() === "" ? null : draft.description,
        systemPrompt: draft.systemPrompt,
        changeNote: draft.changeNote.trim() === "" ? null : draft.changeNote,
        config: draft.config,
      });
    } finally {
      setIsSaving(false);
    }

    const outcome = interpretSaveResult(result, draft);
    switch (outcome.kind) {
      case "invalid":
        setFailure(outcome.failure);
        // Move to the section holding the first error, so the user does not hunt for it,
        // and show the advanced settings when that is where it is.
        if (outcome.section !== undefined) {
          setActiveSection(outcome.section);
        }
        if (Object.keys(outcome.failure.fieldErrors).some(isAdvancedPath)) {
          setAdvanced(true);
        }
        return false;
      case "error":
        setFailure(outcome.failure);
        return false;
      case "saved":
        setDraft(outcome.nextDraft);
        setSavedDraft(outcome.nextDraft);
        toast.success(liveVersion === null ? "Agent saved" : "Changes saved", {
          description: "New calls use these settings.",
        });
        router.refresh();
        return true;
    }
  }

  function handleDiscard(): void {
    setDraft(savedDraft);
    setFailure(null);
    toast.success("Changes discarded");
  }

  /**
   * The number binding, saved on change rather than with the form.
   *
   * It is not part of the versioned config: it is a binding between an agent and a
   * phone number row, and a call's pinned version says nothing about which number
   * rang. Bundling it into the form would mean a "save" that mixes an immutable
   * snapshot with a mutable pointer, and the two have different meanings when a save
   * half-fails.
   */
  function handleInboundNumberChange(next: string | null): void {
    const previous = inboundNumberId;
    setInboundNumberId(next);

    void setInboundNumber(agentId, next).then((result) => {
      if (result.status === "error") {
        // Rolled back, so the select does not claim a binding the server rejected.
        setInboundNumberId(previous);
        toast.error(result.message);
        return;
      }
      toast.success(next === null ? "Number unbound" : "Number bound to this agent");
      router.refresh();
    });
  }

  function handleRestore(version: number): void {
    setRestoringVersion(version);
    startRestore(async () => {
      try {
        const result = await revertAgentToVersion(agentId, version);
        if (result.status !== "saved") {
          toast.error(result.message);
          return;
        }
        toast.success("Earlier settings restored", {
          description: "New calls use them. What was current is kept in the history.",
        });
        router.refresh();
      } finally {
        setRestoringVersion(null);
      }
    });
  }

  // ------------------------------------------------------------------ rail

  /**
   * The rail's items, each marked with the most urgent thing it holds: a refused field,
   * then a gap in the saved config, then an unsaved edit. One mark per section, so the
   * rail stays quiet enough to scan.
   */
  const railItems: SectionRailItem[] = [
    railItem("essentials", "Essentials", <Icon icon={Settings02Icon} size="sm" />),
    railItem("behaviour", "Behaviour", <Icon icon={Chat01Icon} size="sm" />),
    railItem("voice", "Voice and model", <Icon icon={VoiceIcon} size="sm" />),
    railItem("tools", "Tools and apps", <Icon icon={WrenchIcon} size="sm" />),
    railItem("phone", "Phone", <Icon icon={TelephoneIcon} size="sm" />),
    railItem("history", "History", <Icon icon={Clock01Icon} size="sm" />),
  ];

  function railItem(value: SectionId, label: string, icon: React.ReactNode): SectionRailItem {
    const errors = errorCountBySection.get(value) ?? 0;
    const edits = changeCountBySection.get(value) ?? 0;
    const item: SectionRailItem = { value, label, icon };
    if (errors > 0) {
      item.mark = {
        tone: "error",
        label: errors === 1 ? "1 problem to fix" : `${errors} problems to fix`,
      };
    } else if (value === "essentials" && isMissingVoice) {
      item.mark = { tone: "warning", label: "No voice chosen" };
    } else if (edits > 0) {
      item.mark = {
        tone: "changed",
        label: edits === 1 ? "1 unsaved change" : `${edits} unsaved changes`,
      };
    }
    return item;
  }

  const sectionLabel = railItems.find((item) => item.value === activeSection)?.label ?? "";

  const showsSaveBar = changes.length > 0 || liveVersion === null || failure !== null;

  return (
    <ProviderConnectionsProvider value={connected}>
      <Fieldset legend="Agent configuration" legendHidden disabled={isRestoring}>
        <Stack gap="lg">
          <Row gap="md" align="center" justify="between">
            <Row gap="sm" align="center" className="min-w-0">
              {liveVersion === null ? (
                <Badge tone="neutral">Not saved yet</Badge>
              ) : changes.length > 0 ? (
                <Badge tone="warning">Unsaved changes</Badge>
              ) : (
                <Badge tone="success">All changes saved</Badge>
              )}
              <Text size="xs" tone="muted">
                {liveVersion === null
                  ? "This agent cannot take a call until it is saved."
                  : "Saved changes apply to new calls. A call in progress keeps the settings it started with."}
              </Text>
            </Row>
            <Switch
              label="Advanced settings"
              hint="Speech and model providers, and fine-tuning of interruptions and silence."
              labelFirst
              checked={isAdvanced}
              onChange={(event) => setAdvanced(event.target.checked)}
            />
          </Row>

          {/*
            The sections as tabs across the top, after the ElevenLabs agent editor,
            so the form below gets the page's full width beside the test panel
            rather than a third of it going to a menu.
          */}
          <SectionRail
            label="Agent sections"
            orientation="horizontal"
            items={railItems}
            value={activeSection}
            onValueChange={(next) => {
              const section = toSectionId(next);
              if (section !== undefined) {
                setActiveSection(section);
              }
            }}
          />

          <Row
            gap="lg"
            align="start"
            wrap={false}
            className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_var(--spacing-side-panel)]"
          >
            <Card as="section" aria-label={sectionLabel} padding="lg">
              {activeSection === "essentials" ? (
                <BasicsTab
                  draft={draft}
                  onChange={setDraft}
                  errorFor={errorFor}
                  checklist={checklist}
                />
              ) : null}

              {activeSection === "behaviour" ? (
                <Stack gap="xxl">
                  <PromptTab
                    systemPrompt={draft.systemPrompt}
                    onSystemPromptChange={(next) =>
                      setDraft((current) => ({ ...current, systemPrompt: next }))
                    }
                    systemPromptError={errorFor("systemPrompt")}
                    suffix={draft.config.llm.systemPromptSuffix}
                    onSuffixChange={(next) => patchConfig("llm", { systemPromptSuffix: next })}
                    suffixError={errorFor("config.llm.systemPromptSuffix")}
                  />
                  {isAdvanced ? (
                    <ConversationTab
                      value={draft.config.conversation}
                      onChange={(patch: Partial<ConversationConfig>) =>
                        patchConfig("conversation", patch)
                      }
                      errorFor={errorLookup(fieldErrors, "config.conversation")}
                    />
                  ) : (
                    <AdvancedHint>
                      Interruptions, silence and call length are tuned for phone calls. Turn on
                      advanced settings to change them.
                    </AdvancedHint>
                  )}
                </Stack>
              ) : null}

              {activeSection === "voice" ? (
                <Stack gap="xxl">
                  <ProviderStack
                    transcriber={draft.config.transcriber}
                    llm={draft.config.llm}
                    synthesizer={draft.config.synthesizer}
                    onTranscriberChange={(patch) => patchConfig("transcriber", patch)}
                    onLlmChange={(patch) => patchConfig("llm", patch)}
                    onSynthesizerChange={(patch) => patchConfig("synthesizer", patch)}
                    errorFor={errorLookup(fieldErrors, "config")}
                  />
                  <VoiceTab
                    value={draft.config.synthesizer}
                    onChange={(patch: Partial<SynthesizerConfig>) =>
                      patchConfig("synthesizer", patch)
                    }
                    errorFor={errorLookup(fieldErrors, "config.synthesizer")}
                  />
                  {isAdvanced ? (
                    <>
                      <TranscriberTab
                        value={draft.config.transcriber}
                        onChange={(patch: Partial<TranscriberConfig>) =>
                          patchConfig("transcriber", patch)
                        }
                        errorFor={errorLookup(fieldErrors, "config.transcriber")}
                      />
                      <ModelTab
                        value={draft.config.llm}
                        onChange={(patch: Partial<LlmConfig>) => patchConfig("llm", patch)}
                        errorFor={errorLookup(fieldErrors, "config.llm")}
                      />
                    </>
                  ) : (
                    <AdvancedHint>
                      Turn-taking, recognition language and the model&apos;s sampling are tuned for
                      phone calls. Turn on advanced settings to change them.
                    </AdvancedHint>
                  )}
                </Stack>
              ) : null}

              {activeSection === "tools" ? (
                <ToolsTab
                  transfer={{
                    value: draft.config.conversation.transfer,
                    onChange: (next) => patchConfig("conversation", { transfer: next }),
                    carrierSupportsTransfer: carrierSupportsTransfer(
                      draft.config.telephonyProvider,
                    ),
                    carrierName:
                      findProvider("telephony", draft.config.telephonyProvider)?.name ??
                      draft.config.telephonyProvider,
                    errorFor: (field) => errorFor(`config.conversation.transfer.${field}`),
                  }}
                  calendar={{
                    value: draft.config.calendar,
                    onChange: (next) => setConfigField("calendar", next),
                    connected: calendarProviders
                      .filter((provider) => connected.has(provider.id))
                      .map((provider) => ({ id: provider.id, name: provider.name })),
                    // The viewer's zone, read when a calendar is first chosen.
                    defaultTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                    errorFor: (field) => errorFor(`config.calendar.${field}`),
                  }}
                  webSearch={draft.config.webSearch}
                  onWebSearchChange={(next) => setConfigField("webSearch", next)}
                  searchProviderName={
                    searchProviders.find((provider) => connected.has(provider.id))?.name ?? null
                  }
                  mcpServers={mcpServers}
                  selectedMcpServerIds={draft.config.mcpServerIds}
                  onMcpServersChange={(next) => setConfigField("mcpServerIds", [...next])}
                  mcpToolChoices={draft.config.mcpToolChoices}
                  onMcpToolChoicesChange={(next) => setConfigField("mcpToolChoices", [...next])}
                  connectApp={
                    <AddMcpServerDialog
                      redirectUri={appRedirectUri}
                      popup
                      triggerVariant="secondary"
                      onConnected={setPendingApp}
                    />
                  }
                  mcpServersError={errorFor("config.mcpServerIds")}
                  tools={tools}
                  knowledgeBases={knowledgeBases}
                  selectedToolIds={draft.config.toolIds}
                  selectedKnowledgeBaseIds={draft.config.knowledgeBaseIds}
                  onToolsChange={(next) => setConfigField("toolIds", [...next])}
                  onKnowledgeBasesChange={(next) => setConfigField("knowledgeBaseIds", [...next])}
                  toolsError={errorFor("config.toolIds")}
                  knowledgeBasesError={errorFor("config.knowledgeBaseIds")}
                />
              ) : null}

              {activeSection === "phone" ? (
                <TelephonyTab
                  agentId={agentId}
                  telephonyProvider={draft.config.telephonyProvider}
                  onTelephonyProviderChange={(next) => setConfigField("telephonyProvider", next)}
                  primaryLanguage={draft.config.primaryLanguage}
                  onPrimaryLanguageChange={(next) => setConfigField("primaryLanguage", next)}
                  additionalLanguages={draft.config.additionalLanguages}
                  onAdditionalLanguagesChange={(next) =>
                    setConfigField("additionalLanguages", [...next])
                  }
                  guardrails={draft.config.guardrails}
                  onGuardrailsChange={(next: CallGuardrails | undefined) =>
                    setConfigField("guardrails", next)
                  }
                  numbers={numbers}
                  inboundPhoneNumberId={inboundNumberId}
                  onInboundNumberChange={handleInboundNumberChange}
                  errorFor={errorLookup(fieldErrors, "config")}
                />
              ) : null}

              {activeSection === "history" ? (
                <Fieldset
                  legend="History"
                  hint="Every save is kept here. Restoring earlier settings saves them again as the current ones."
                >
                  {versions.length === 0 ? (
                    <EmptyState
                      compact
                      title="Nothing saved yet"
                      description="Each time you save, the settings are kept here so you can go back to them."
                    />
                  ) : (
                    <Stack gap="sm">
                      {versions.map((version) => (
                        <Row key={version.version} gap="sm" justify="between" align="center">
                          <Row gap="sm" align="center" className="min-w-0">
                            {version.version === liveVersion ? (
                              <Badge size="sm" tone="success">
                                Current
                              </Badge>
                            ) : null}
                            <Text size="sm" weight="medium" className="shrink-0">
                              {isClient
                                ? version.createdAt.toLocaleString(undefined, {
                                    dateStyle: "medium",
                                    timeStyle: "short",
                                  })
                                : null}
                            </Text>
                            <Text size="sm" tone="muted" truncate>
                              {version.changeNote ?? "No note"}
                            </Text>
                          </Row>
                          <Row gap="sm" align="center" className="shrink-0">
                            {version.version === liveVersion ? null : (
                              /*
                                Disabled while the draft is dirty, because a restore
                                replaces the draft and would discard those edits
                                without asking.
                              */
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={dirty}
                                loading={isRestoring && restoringVersion === version.version}
                                onClick={() => handleRestore(version.version)}
                              >
                                Restore these settings
                              </Button>
                            )}
                          </Row>
                        </Row>
                      ))}
                    </Stack>
                  )}
                </Fieldset>
              ) : null}
            </Card>

            <Stack gap="md" className="xl:sticky xl:top-6">
              <TalkToAgentPanel
                agentName={agentName}
                session={testCall}
                liveVersion={liveVersion}
                hasUnsavedChanges={changes.length > 0}
                isMissingVoice={savedDraft.config.synthesizer.voiceId === ""}
              />
            </Stack>
          </Row>

          {showsSaveBar ? (
            <SaveBar
              changeCount={changes.length}
              isFirstSave={liveVersion === null}
              changeNote={draft.changeNote}
              onChangeNote={(next) => setDraft((current) => ({ ...current, changeNote: next }))}
              onSave={() => void handleSave()}
              onDiscard={handleDiscard}
              isSaving={isSaving}
              errorMessage={standing.message}
            />
          ) : null}
        </Stack>

        <Dialog
          open={blockedHref !== null}
          onOpenChange={(next) => {
            if (!next) {
              setBlockedHref(null);
            }
          }}
          title="Leave without saving?"
          description="This agent has changes that have not been saved."
          dismissible={false}
          footer={
            <>
              <Button variant="ghost" onClick={() => setBlockedHref(null)}>
                Stay here
              </Button>
              <Button
                variant="secondary"
                loading={isSaving}
                onClick={() => {
                  const href = blockedHref;
                  void handleSave().then((isSaved) => {
                    // A refused save keeps the user here, on the field that needs fixing.
                    setBlockedHref(null);
                    if (isSaved && href !== null) {
                      dirtyRef.current = false;
                      router.push(href);
                    }
                  });
                }}
              >
                Save and leave
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  const href = blockedHref;
                  setBlockedHref(null);
                  if (href !== null) {
                    /*
                    The dirty flag is cleared before navigating, so `beforeunload`
                    does not fire a second prompt for a decision the user has
                    already made. The ref rather than state, because the navigation
                    happens in this same tick and a state update would not have
                    landed yet.
                  */
                    dirtyRef.current = false;
                    router.push(href);
                  }
                }}
              >
                Discard changes
              </Button>
            </>
          }
        >
          <Row gap="sm" align="start">
            <Icon icon={Alert01Icon} size="md" />
            <Text size="sm" tone="muted">
              Your edits stay in this tab until you leave it. Saving keeps the current settings in
              the history, so you can go back to them.
            </Text>
          </Row>
        </Dialog>
      </Fieldset>
    </ProviderConnectionsProvider>
  );
}
