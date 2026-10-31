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
  Clock01Icon,
  Edit02Icon,
  Message01Icon,
  Mic01Icon,
  Settings02Icon,
  SmartPhone01Icon,
  SparklesIcon,
  VolumeHighIcon,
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
  Box,
  Button,
  Callout,
  Dialog,
  EmptyState,
  Fieldset,
  Icon,
  PageHeader,
  Row,
  SectionCard,
  SectionRail,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  TextLink,
  toast,
  type IconSvgElement,
  type SectionRailGroup,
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
  CARD_IDS,
  CARD_LABELS,
  SECTION_FOR_CARD,
  cardForPath,
  cardsForPaths,
  changedPaths,
  countBySection,
  errorLookup,
  fieldLabel,
  interpretSaveResult,
  isAdvancedPath,
  isDirty,
  standingErrors,
  toSectionId,
  versionAdoption,
  type AgentDraft,
  type CardId,
  type SaveFailure,
  type SectionId,
} from "./draft";
import { GreetingTab } from "./GreetingTab";
import { ModelTab } from "./ModelTab";
import { PhoneTab } from "./PhoneTab";
import { ProviderConnectionsProvider } from "./ProviderConnectionNote";
import { PromptTab } from "./PromptTab";
import { ReadinessChecklist } from "./ReadinessChecklist";
import { SaveBar } from "./SaveBar";
import { isCallView, TalkToAgentPanel } from "./TalkToAgentPanel";
import { TestCallContext } from "./TestCallContext";
import { useTestCall } from "./use-test-call";
import { AddMcpServerDialog } from "../AddMcpServerDialog";
import { AdvancedHint } from "./AdvancedHint";
import { ToolsTab } from "./ToolsTab";
import { useAdvancedSettings } from "./use-advanced-settings";
import { TranscriberTab } from "./TranscriberTab";
import { ProviderStack } from "./ProviderStack";
import { VoiceTab } from "./VoiceTab";

/**
 * The agent builder: one long page of titled cards with a rail of the sections beside it,
 * and a test-call panel on the right that stays in view while the form scrolls.
 *
 * Owns the whole draft in one state object and hands each section its own slice. That
 * is what makes the two hard requirements on this screen tractable: "has anything
 * changed" is one comparison against the snapshot the page loaded, and the save
 * payload is the thing being edited rather than something reassembled from twenty
 * variables at submit time — where one forgotten field is a silent data loss.
 *
 * ## One page, with addresses
 *
 * Every card has an id, and the rail links to it, so `/agents/<id>#phone` opens the page
 * at the phone card and the browser's own back button, new tab and copy-link all work.
 * The rail marks the card nearest the top of the screen as it scrolls. Showing the
 * sections as one page instead of tabs means a long edit never hides the thing it
 * affected: the marks on the rail say where the unsaved edits and the problems are.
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
 * the server reported at `config.transcriber.endpointingMs`. A refused save is listed at
 * the top of the page with a link to each field, and marked on the rail beside the
 * section that holds it, because a save that fails silently elsewhere is indistinguishable
 * from one that did nothing. An error clears as soon as its own field is edited, so a
 * fixed field stops being red before the next save.
 */

export type AgentBuilderProps = {
  agentId: string;
  agentName: string;
  /** One line on whether the agent is working and where it picks up, under the title. */
  summary: string;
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
  /** Where an app's sign-in returns to, for connecting one from the Tools card. */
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

/** Marks a card whose settings differ from the saved version. */
function editedMark(isEdited: boolean): React.ReactNode {
  return isEdited ? (
    <Badge size="sm" tone="warning">
      Edited
    </Badge>
  ) : null;
}

/** What `scrollIntoView` and the observer treat as the top of the page, below the header. */
const SPY_MARGIN = "-80px 0px -60% 0px";

export function AgentBuilder({
  agentId,
  agentName,
  summary,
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
  /** The rail item for the card nearest the top of the screen. */
  const [activeSection, setActiveSection] = useState<SectionId>("basics");
  const [isAdvanced, setAdvanced] = useAdvancedSettings();
  /** An app connected from the Tools card, turned on once the refreshed list has it. */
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

  // ------------------------------------------------------------ scroll spy

  /**
   * Marks the rail item of the card nearest the top of the screen. The first card, in
   * page order, that sits inside the band under the header wins, so a tall card keeps
   * its mark for as long as it fills the band and the next one takes over as it ends.
   */
  useEffect(() => {
    const inView = new Set<CardId>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const card = CARD_IDS.find((id) => id === entry.target.id);
          if (card === undefined) continue;
          if (entry.isIntersecting) inView.add(card);
          else inView.delete(card);
        }
        const first = CARD_IDS.find((id) => inView.has(id));
        if (first !== undefined) {
          setActiveSection(SECTION_FOR_CARD[first]);
        }
      },
      { rootMargin: SPY_MARGIN },
    );
    for (const id of CARD_IDS) {
      const element = document.getElementById(id);
      if (element !== null) observer.observe(element);
    }
    // The last card is shorter than the band, so at the very bottom of the page it never
    // reaches the top of it. Past that point it is the one being read. The page scrolls
    // inside the shell's content region, not the window, so that is what is listened to,
    // and a state update is made only when the scroller reaches the bottom, not on every
    // scroll event.
    const scroller = document.getElementById("basics")?.closest("main") ?? null;
    let isAtBottom = false;
    const onScroll = () => {
      if (scroller === null) return;
      const next = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      if (next === isAtBottom) return;
      isAtBottom = next;
      const history = document.getElementById("history");
      // A card hidden during a call has no boxes, and is not the one being read.
      if (next && history !== null && history.getClientRects().length > 0) {
        setActiveSection("history");
      }
    };
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      scroller?.removeEventListener("scroll", onScroll);
    };
  }, []);

  // ---------------------------------------------------------------- errors

  /**
   * The errors still standing: those from the last refused save whose field has not
   * been edited since. A fixed field stops being red the moment it is touched, rather
   * than staying red until a second save proves what the user already knows.
   */
  const standing = useMemo(() => standingErrors(failure, draft), [failure, draft]);

  const fieldErrors = standing.fieldErrors;
  const errorFor = (path: string): string | undefined => fieldErrors[path];
  const refusedFields = Object.entries(fieldErrors);

  const errorCountBySection = useMemo(
    () => countBySection(Object.keys(fieldErrors)),
    [fieldErrors],
  );
  const changeCountBySection = useMemo(() => countBySection(changes), [changes]);
  const editedCards = useMemo(() => new Set(cardsForPaths(changes)), [changes]);

  /**
   * Problems the saved config already has, whether or not a save has been tried.
   *
   * Only the voice for now: every seeded agent and every new one starts without one,
   * and "Save" refusing is a poor way to learn it. Shown on the rail and in the test
   * panel so the gap is visible on arrival.
   */
  const isMissingVoice = draft.config.synthesizer.voiceId === "";

  /** What is still missing, from the draft as it is being edited. */
  const checklist = useMemo(() => builderChecklist(draft, connected), [draft, connected]);

  /**
   * Goes to the card holding a refused field and focuses the field. A link in the error
   * list rather than the plain `#card` anchor, because landing on a card is not the same as
   * landing on the one red field in it.
   */
  function goToField(event: React.MouseEvent, card: CardId): void {
    const target = document.getElementById(card);
    if (target === null) return;
    event.preventDefault();
    target.scrollIntoView({ block: "start" });
    window.history.replaceState(null, "", `#${card}`);
    setActiveSection(SECTION_FOR_CARD[card]);
    target.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus({ preventScroll: true });
  }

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
        // Show the advanced settings when that is where a field is, then bring the list of
        // fields to the top of the screen. It names every one, so the user does not hunt.
        if (Object.keys(outcome.failure.fieldErrors).some(isAdvancedPath)) {
          setAdvanced(true);
        }
        window.setTimeout(() => {
          document.getElementById("save-errors")?.scrollIntoView({ block: "start" });
        }, 0);
        return false;
      case "error":
        setFailure(outcome.failure);
        window.setTimeout(() => {
          document.getElementById("save-errors")?.scrollIntoView({ block: "start" });
        }, 0);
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
   * One rail item, marked with the most urgent thing its section holds: a refused field,
   * then a gap in the config, then an unsaved edit. One mark per section, so the rail
   * stays quiet enough to scan.
   */
  function railItem(value: SectionId, label: string, icon: IconSvgElement): SectionRailItem {
    const errors = errorCountBySection.get(value) ?? 0;
    const edits = changeCountBySection.get(value) ?? 0;
    const item: SectionRailItem = { value, label, icon: <Icon icon={icon} size="sm" /> };
    if (errors > 0) {
      item.mark = {
        tone: "error",
        label: errors === 1 ? "1 problem to fix" : `${errors} problems to fix`,
      };
      item.count = errors;
    } else if (value === "voice" && isMissingVoice) {
      item.mark = { tone: "warning", label: "No voice chosen" };
    } else if (edits > 0) {
      item.mark = {
        tone: "changed",
        label: edits === 1 ? "1 unsaved change" : `${edits} unsaved changes`,
      };
      item.count = edits;
    }
    return item;
  }

  const railGroups: SectionRailGroup[] = [
    {
      label: "Identity",
      items: [
        railItem("basics", "Basics", Settings02Icon),
        railItem("prompt", "Prompt", Edit02Icon),
      ],
    },
    {
      label: "Sound",
      items: [
        railItem("voice", "Voice", VolumeHighIcon),
        railItem("transcriber", "Transcriber", Mic01Icon),
        railItem("model", "Model", SparklesIcon),
      ],
    },
    {
      label: "Behaviour",
      items: [railItem("conversation", "Conversation", Message01Icon)],
    },
    {
      label: "Capabilities",
      items: [
        railItem("tools", "Tools and apps", WrenchIcon),
        railItem("phone", "Phone", SmartPhone01Icon),
      ],
    },
    {
      label: "Versions",
      items: [railItem("history", "History", Clock01Icon)],
    },
  ];

  // ------------------------------------------------------------- test call

  const isInCall = testCall.phase === "connecting" || testCall.phase === "live";
  const isPanelOpen = isCallView(testCall);

  const liveEntry = versions.find((version) => version.version === liveVersion);
  const savedAtLabel =
    isClient && liveEntry !== undefined
      ? liveEntry.createdAt.toLocaleString(undefined, {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        })
      : null;
  const savedSynthesizer = savedDraft.config.synthesizer;
  const voiceLabel =
    savedSynthesizer.voiceId === ""
      ? null
      : `${savedSynthesizer.voiceName ?? savedSynthesizer.voiceId}, ${
          findProvider("tts", savedSynthesizer.provider)?.name ?? savedSynthesizer.provider
        }`;

  const changedSections = cardsForPaths(changes).map((card) => CARD_LABELS[card]);
  const showsSaveBar = changes.length > 0 || liveVersion === null || failure !== null;

  const saveBar = showsSaveBar ? (
    <SaveBar
      changeCount={changes.length}
      changedSections={changedSections}
      isFirstSave={liveVersion === null}
      changeNote={draft.changeNote}
      onChangeNote={(next) => setDraft((current) => ({ ...current, changeNote: next }))}
      onSave={() => void handleSave()}
      onDiscard={handleDiscard}
      isSaving={isSaving}
      fieldsToFix={refusedFields.length}
      errorMessage={refusedFields.length === 0 ? standing.message : null}
      {...(isInCall ? { className: "mt-auto" } : {})}
    />
  ) : null;

  const languageTag = draft.config.primaryLanguage;

  return (
    <ProviderConnectionsProvider value={connected}>
      <Fieldset legend="Agent configuration" legendHidden disabled={isRestoring}>
        <Stack gap="xl">
          <Stack gap="sm">
            <PageHeader
              title={agentName}
              description={summary}
              actions={
                <Switch
                  label="Advanced settings"
                  hint="Providers, interruptions and silence."
                  labelFirst
                  checked={isAdvanced}
                  onChange={(event) => setAdvanced(event.target.checked)}
                />
              }
            />
            <Row gap="sm" align="center">
              {liveVersion === null ? (
                <Badge tone="neutral">Not saved yet</Badge>
              ) : changes.length > 0 ? (
                <Badge tone="warning" startIcon={<Icon icon={Alert01Icon} size="xs" />}>
                  Unsaved changes
                </Badge>
              ) : (
                <Badge tone="success">All changes saved</Badge>
              )}
              <Text size="xs" tone="subtle">
                {liveVersion === null
                  ? "This agent cannot take a call until it is saved."
                  : `Version ${liveVersion} is live. Saved changes apply to new calls. A call in progress keeps the settings it started with.`}
              </Text>
            </Row>
          </Stack>

          {refusedFields.length > 0 || standing.message !== null ? (
            <Box id="save-errors" className="scroll-mt-6">
              <Callout
                live
                tone="danger"
                icon={<Icon icon={Alert01Icon} size="sm" />}
                title={
                  refusedFields.length === 0
                    ? "Not saved."
                    : `Not saved. ${
                        refusedFields.length === 1
                          ? "1 field needs"
                          : `${refusedFields.length} fields need`
                      } attention.`
                }
              >
                <Stack gap="sm">
                  <Text size="sm">
                    {liveVersion === null
                      ? "Nothing was saved. "
                      : `Nothing was changed and version ${liveVersion} is still live. `}
                    {refusedFields.length === 0
                      ? (standing.message ?? "")
                      : "Fix the fields marked below, then save again."}
                  </Text>
                  {refusedFields.length === 0 ? null : (
                    <Stack as="ul" gap="xs" className="m-0 list-disc ps-5">
                      {refusedFields.map(([path, message]) => {
                        const card = cardForPath(path);
                        return (
                          <Text as="li" size="sm" key={path}>
                            {card === undefined ? (
                              fieldLabel(path)
                            ) : (
                              <TextLink
                                href={`#${card}`}
                                tone="accent"
                                variant="inline"
                                onClick={(event) => goToField(event, card)}
                              >
                                {fieldLabel(path)}
                              </TextLink>
                            )}
                            : {message}
                          </Text>
                        );
                      })}
                    </Stack>
                  )}
                </Stack>
              </Callout>
            </Box>
          ) : null}

          <Box
            className={
              isPanelOpen
                ? "grid grid-cols-1 items-start gap-6 xl:grid-cols-[var(--spacing-rail)_minmax(0,1fr)_var(--spacing-test-panel-live)]"
                : "grid grid-cols-1 items-start gap-6 xl:grid-cols-[var(--spacing-rail)_minmax(0,1fr)_var(--spacing-test-panel)]"
            }
          >
            <SectionRail
              label="Agent sections"
              orientation="adaptive"
              groups={railGroups}
              value={activeSection}
              hrefFor={(value) => `#${value}`}
              onValueChange={(next) => {
                const section = toSectionId(next);
                if (section !== undefined) {
                  setActiveSection(section);
                }
              }}
              className="xl:sticky xl:top-6 xl:self-start"
            />

            <Stack gap="md" className={isInCall ? "xl:self-stretch" : ""}>
              {isInCall && liveVersion !== null ? (
                <TestCallContext
                  saved={savedDraft.config}
                  liveVersion={liveVersion}
                  savedAtLabel={savedAtLabel}
                  tools={tools}
                  mcpServers={mcpServers}
                  unsavedSections={changedSections}
                  turns={testCall.turns}
                />
              ) : null}

              {/*
                Hidden rather than unmounted during a call, so a half-typed field and a
                picker's own state are still there when the call ends.
              */}
              <Box hidden={isInCall}>
                <Stack gap="md">
                  <ReadinessChecklist items={checklist} isSaved={liveVersion !== null} />

                  <SectionCard
                    id="basics"
                    title="Basics"
                    description="Who this agent is in your workspace, and how it sounds."
                    aside={editedMark(editedCards.has("basics"))}
                  >
                    <BasicsTab draft={draft} onChange={setDraft} errorFor={errorFor} />
                  </SectionCard>

                  <SectionCard
                    id="greeting"
                    title="Greeting"
                    description="The first thing the caller hears."
                    aside={editedMark(editedCards.has("greeting"))}
                  >
                    <GreetingTab
                      value={draft.config.conversation.welcomeMessage}
                      onChange={(next) => patchConfig("conversation", { welcomeMessage: next })}
                      languageTag={languageTag}
                      error={errorFor("config.conversation.welcomeMessage")}
                    />
                  </SectionCard>

                  <SectionCard
                    id="prompt"
                    title="Prompt"
                    description="Who the agent is, what it knows and what it must never do. Write it for speech."
                    aside={editedMark(editedCards.has("prompt"))}
                  >
                    <PromptTab
                      systemPrompt={draft.systemPrompt}
                      onSystemPromptChange={(next) =>
                        setDraft((current) => ({ ...current, systemPrompt: next }))
                      }
                      systemPromptError={errorFor("systemPrompt")}
                      suffix={draft.config.llm.systemPromptSuffix}
                      onSuffixChange={(next) => patchConfig("llm", { systemPromptSuffix: next })}
                      suffixError={errorFor("config.llm.systemPromptSuffix")}
                      languageTag={languageTag}
                    />
                  </SectionCard>

                  <SectionCard
                    id="providers"
                    title="Providers"
                    description="The three services a call runs on. Each can come from a different provider."
                    aside={editedMark(editedCards.has("providers"))}
                  >
                    <ProviderStack
                      transcriber={draft.config.transcriber}
                      llm={draft.config.llm}
                      synthesizer={draft.config.synthesizer}
                      onTranscriberChange={(patch) => patchConfig("transcriber", patch)}
                      onLlmChange={(patch) => patchConfig("llm", patch)}
                      onSynthesizerChange={(patch) => patchConfig("synthesizer", patch)}
                      errorFor={errorLookup(fieldErrors, "config")}
                    />
                  </SectionCard>

                  <SectionCard
                    id="voice"
                    title="Voice"
                    description="Which voice speaks, how fast, and how much delay to trade for expression."
                    aside={editedMark(editedCards.has("voice"))}
                  >
                    <VoiceTab
                      value={draft.config.synthesizer}
                      onChange={(patch: Partial<SynthesizerConfig>) =>
                        patchConfig("synthesizer", patch)
                      }
                      errorFor={errorLookup(fieldErrors, "config.synthesizer")}
                    />
                  </SectionCard>

                  <SectionCard
                    id="transcriber"
                    title="Transcriber"
                    description="What the agent hears, and when it decides the caller has finished."
                    aside={editedMark(editedCards.has("transcriber"))}
                  >
                    {isAdvanced ? (
                      <TranscriberTab
                        value={draft.config.transcriber}
                        onChange={(patch: Partial<TranscriberConfig>) =>
                          patchConfig("transcriber", patch)
                        }
                        errorFor={errorLookup(fieldErrors, "config.transcriber")}
                        pauseAllowanceMs={draft.config.conversation.incrementalDelayMs}
                      />
                    ) : (
                      <AdvancedHint onShow={() => setAdvanced(true)}>
                        Recognition language and turn-taking are tuned for phone calls.
                      </AdvancedHint>
                    )}
                  </SectionCard>

                  <SectionCard
                    id="model"
                    title="Model"
                    description="How long the agent talks, how much it thinks first, and how much it varies."
                    aside={editedMark(editedCards.has("model"))}
                  >
                    {isAdvanced ? (
                      <ModelTab
                        value={draft.config.llm}
                        onChange={(patch: Partial<LlmConfig>) => patchConfig("llm", patch)}
                        errorFor={errorLookup(fieldErrors, "config.llm")}
                      />
                    ) : (
                      <AdvancedHint onShow={() => setAdvanced(true)}>
                        The length and sampling of the model&apos;s replies are tuned for phone
                        calls.
                      </AdvancedHint>
                    )}
                  </SectionCard>

                  <SectionCard
                    id="conversation"
                    title="Conversation"
                    description="How the agent starts, handles being interrupted, and ends a call."
                    aside={editedMark(editedCards.has("conversation"))}
                  >
                    {isAdvanced ? (
                      <ConversationTab
                        value={draft.config.conversation}
                        onChange={(patch: Partial<ConversationConfig>) =>
                          patchConfig("conversation", patch)
                        }
                        errorFor={errorLookup(fieldErrors, "config.conversation")}
                        languageTag={languageTag}
                      />
                    ) : (
                      <AdvancedHint onShow={() => setAdvanced(true)}>
                        Interruptions, silence and how a call ends are tuned for phone calls.
                      </AdvancedHint>
                    )}
                  </SectionCard>

                  <SectionCard
                    id="tools"
                    title="Tools and apps"
                    description="What the agent can do during a call, beyond talking."
                    aside={editedMark(editedCards.has("tools"))}
                  >
                    <ToolsTab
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
                        searchProviders.find((provider) => connected.has(provider.id))?.name ??
                        null
                      }
                      mcpServers={mcpServers}
                      selectedMcpServerIds={draft.config.mcpServerIds}
                      onMcpServersChange={(next) => setConfigField("mcpServerIds", [...next])}
                      mcpToolChoices={draft.config.mcpToolChoices}
                      onMcpToolChoicesChange={(next) =>
                        setConfigField("mcpToolChoices", [...next])
                      }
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
                      onKnowledgeBasesChange={(next) =>
                        setConfigField("knowledgeBaseIds", [...next])
                      }
                      toolsError={errorFor("config.toolIds")}
                      knowledgeBasesError={errorFor("config.knowledgeBaseIds")}
                    />
                  </SectionCard>

                  <SectionCard
                    id="phone"
                    title="Phone"
                    description="Which number rings this agent, who it hands over to, and the limits on a call."
                    aside={editedMark(editedCards.has("phone"))}
                  >
                    <PhoneTab
                      agentId={agentId}
                      telephonyProvider={draft.config.telephonyProvider}
                      onTelephonyProviderChange={(next) =>
                        setConfigField("telephonyProvider", next)
                      }
                      conversation={draft.config.conversation}
                      onConversationChange={(patch: Partial<ConversationConfig>) =>
                        patchConfig("conversation", patch)
                      }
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
                      guardrails={draft.config.guardrails}
                      onGuardrailsChange={(next: CallGuardrails | undefined) =>
                        setConfigField("guardrails", next)
                      }
                      numbers={numbers}
                      inboundPhoneNumberId={inboundNumberId}
                      onInboundNumberChange={handleInboundNumberChange}
                      isAdvanced={isAdvanced}
                      onShowAdvanced={() => setAdvanced(true)}
                      errorFor={errorLookup(fieldErrors, "config")}
                    />
                  </SectionCard>

                  <SectionCard
                    id="history"
                    title="History"
                    description="Every save is kept. Restoring earlier settings saves them again as the current ones."
                  >
                    {versions.length === 0 ? (
                      <EmptyState
                        compact
                        title="Nothing saved yet"
                        description="Each time you save, the settings are kept here so you can go back to them."
                      />
                    ) : (
                      <Stack gap="sm">
                        <Table caption="Version history">
                          <TableHead>
                            <TableRow>
                              <TableHeaderCell>Version</TableHeaderCell>
                              <TableHeaderCell>Saved</TableHeaderCell>
                              <TableHeaderCell>Note</TableHeaderCell>
                              <TableHeaderCell align="end">Action</TableHeaderCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {versions.map((version) => {
                              const isCurrent = version.version === liveVersion;
                              return (
                                <TableRow key={version.version}>
                                  <TableCell nowrap>
                                    <Text as="span" size="data" mono>
                                      v{version.version}
                                    </Text>
                                  </TableCell>
                                  <TableCell nowrap>
                                    <Text as="span" size="data" mono>
                                      {isClient
                                        ? version.createdAt.toLocaleString(undefined, {
                                            day: "numeric",
                                            month: "short",
                                            hour: "2-digit",
                                            minute: "2-digit",
                                          })
                                        : ""}
                                    </Text>
                                  </TableCell>
                                  <TableCell>
                                    <Text as="span" size="sm" tone={version.changeNote === null ? "subtle" : "default"}>
                                      {version.changeNote ?? "No note"}
                                    </Text>
                                  </TableCell>
                                  <TableCell align="end" nowrap>
                                    {isCurrent ? (
                                      <Badge size="sm" tone="success">
                                        Current
                                      </Badge>
                                    ) : (
                                      /*
                                        Disabled while the draft is dirty, because a restore
                                        replaces the draft and would discard those edits
                                        without asking.
                                      */
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        aria-label={`Restore version ${version.version}`}
                                        disabled={dirty}
                                        loading={isRestoring && restoringVersion === version.version}
                                        onClick={() => handleRestore(version.version)}
                                      >
                                        Restore
                                      </Button>
                                    )}
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                        {dirty ? (
                          <Text size="xs" tone="subtle">
                            Restore is off while you have unsaved changes, because it would replace
                            them.
                          </Text>
                        ) : null}
                      </Stack>
                    )}
                  </SectionCard>
                </Stack>
              </Box>

              {isInCall ? saveBar : null}
            </Stack>

            <Stack gap="sm" as="aside" aria-label="Test call" className="xl:sticky xl:top-6 xl:self-start">
              <TalkToAgentPanel
                agentName={agentName}
                session={testCall}
                liveVersion={liveVersion}
                unsavedChangeCount={changes.length}
                isMissingVoice={savedDraft.config.synthesizer.voiceId === ""}
                savedAtLabel={savedAtLabel}
                voiceLabel={voiceLabel}
              />
              {/*
                The id, shown rather than hidden. It is what an API call and a support
                conversation both need, and a builder that keeps it secret makes the user
                dig it out of the URL bar.
              */}
              <Text size="xs" tone="subtle" mono>
                Agent id {agentId}
              </Text>
            </Stack>
          </Box>

          {isInCall ? null : saveBar}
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
