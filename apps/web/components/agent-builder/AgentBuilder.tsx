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
  AiBrain01Icon,
  BookOpen01Icon,
  Chat01Icon,
  Clock01Icon,
  Mic01Icon,
  Settings02Icon,
  SparklesIcon,
  TelephoneIcon,
  VoiceIcon,
} from "@hugeicons/core-free-icons";
import type {
  AgentConfig,
  CallGuardrails,
  ConversationConfig,
  LlmConfig,
  SynthesizerConfig,
  TranscriberConfig,
} from "@voxai/core";
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  Fieldset,
  Icon,
  Input,
  Row,
  SectionRail,
  Stack,
  Text,
  Textarea,
  toast,
  type SectionRailItem,
} from "@voxai/ui";
import {
  revertAgentToVersion,
  saveAgent,
  setInboundNumber,
  type SaveAgentResult,
} from "../../app/(dashboard)/agents/actions";
import type { FieldErrors } from "../../lib/action-result";
import type {
  AgentVersionSummary,
  KnowledgeBaseOption,
  PhoneNumberOption,
  ToolOption,
} from "../../lib/agent-queries";
import { ConversationTab } from "./ConversationTab";
import { changedPaths, errorLookup, isDirty, type AgentDraft } from "./draft";
import { ModelTab } from "./ModelTab";
import { ProviderConnectionsProvider } from "./ProviderConnectionNote";
import { PromptTab } from "./PromptTab";
import { SaveBar } from "./SaveBar";
import { TalkToAgentPanel } from "./TalkToAgentPanel";
import { useTestCall } from "./use-test-call";
import { TelephonyTab } from "./TelephonyTab";
import { ToolsTab } from "./ToolsTab";
import { TranscriberTab } from "./TranscriberTab";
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
  numbers: readonly PhoneNumberOption[];
  initialInboundPhoneNumberId: string | null;
  /** Registry ids of the providers this workspace has a credential for. */
  connectedProviders: readonly string[];
};

const SECTION_IDS = [
  "general",
  "prompt",
  "model",
  "voice",
  "transcriber",
  "conversation",
  "tools",
  "telephony",
  "versions",
] as const;

type SectionId = (typeof SECTION_IDS)[number];

/** Narrows a rail value back to a section, so no cast is needed on the way in. */
function toSectionId(value: string): SectionId | undefined {
  return SECTION_IDS.find((id) => id === value);
}

/**
 * Which section a dotted path belongs to. The first match wins, so the more specific
 * prefix is listed before the one it sits inside: the prompt suffix is stored under
 * `config.llm` and belongs on the Prompt section, not the Model one.
 */
const SECTION_FOR_PREFIX = [
  { prefix: "name", section: "general" },
  { prefix: "description", section: "general" },
  { prefix: "systemPrompt", section: "prompt" },
  { prefix: "config.llm.systemPromptSuffix", section: "prompt" },
  { prefix: "config.llm", section: "model" },
  { prefix: "config.synthesizer", section: "voice" },
  { prefix: "config.transcriber", section: "transcriber" },
  { prefix: "config.conversation", section: "conversation" },
  { prefix: "config.toolIds", section: "tools" },
  { prefix: "config.knowledgeBaseIds", section: "tools" },
  { prefix: "config.telephonyProvider", section: "telephony" },
  { prefix: "config.guardrails", section: "telephony" },
  { prefix: "config.primaryLanguage", section: "telephony" },
  { prefix: "config.additionalLanguages", section: "telephony" },
] as const satisfies readonly { prefix: string; section: SectionId }[];

function sectionForPath(path: string): SectionId | undefined {
  return SECTION_FOR_PREFIX.find(
    (entry) => path === entry.prefix || path.startsWith(`${entry.prefix}.`),
  )?.section;
}

/** Counts paths per section. */
function countBySection(paths: Iterable<string>): Map<SectionId, number> {
  const counts = new Map<SectionId, number>();
  for (const path of paths) {
    const section = sectionForPath(path);
    if (section !== undefined) {
      counts.set(section, (counts.get(section) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * A store that never changes, for `useSyncExternalStore` to tell server from client.
 *
 * Version timestamps render in the viewer's locale and timezone, which the server
 * does not know, so they render only after hydration instead of mismatching.
 */
function subscribeToNothing(): () => void {
  return () => {};
}

const NO_ERRORS: FieldErrors = {};

/** A failed save, with the draft it failed for, so edits can clear their own errors. */
type SaveFailure = {
  readonly draft: AgentDraft;
  readonly message: string;
  readonly fieldErrors: FieldErrors;
};

export function AgentBuilder({
  agentId,
  agentName,
  initialDraft,
  liveVersion,
  versions,
  tools,
  knowledgeBases,
  numbers,
  initialInboundPhoneNumberId,
  connectedProviders,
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
  const [activeSection, setActiveSection] = useState<SectionId>("general");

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
  if (liveVersion !== loadedVersion) {
    setLoadedVersion(liveVersion);
    if (!dirty) {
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
  const standing = useMemo(() => {
    if (failure === null) {
      return { fieldErrors: NO_ERRORS, message: null };
    }
    const edited = new Set(changedPaths(failure.draft, draft));
    const fieldErrors: FieldErrors = Object.fromEntries(
      Object.entries(failure.fieldErrors).filter(([path]) => !edited.has(path)),
    );
    const count = Object.keys(fieldErrors).length;

    // A refusal with no field errors is the server's own message, such as a lost
    // connection. It stands until the next edit.
    if (Object.keys(failure.fieldErrors).length === 0) {
      return { fieldErrors, message: edited.size === 0 ? failure.message : null };
    }
    if (count === 0) {
      return { fieldErrors, message: null };
    }
    // One error is stated outright, since "one field needs attention" makes the user go
    // and find which; several are counted.
    const [onlyMessage] = Object.values(fieldErrors);
    return {
      fieldErrors,
      message:
        count === 1 && onlyMessage !== undefined
          ? onlyMessage
          : `${count} fields need attention before this can be saved.`,
    };
  }, [failure, draft]);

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

  // ----------------------------------------------------------------- save

  async function handleSave(): Promise<void> {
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

    if (result.status === "invalid") {
      setFailure({ draft, message: result.message, fieldErrors: result.fieldErrors });

      /*
        Move to the section holding the first error.

        A user who presses Save and sees a message about a field in a section they are
        not looking at has to hunt for it. The marks on the rail say where the rest
        are.
      */
      const firstPath = Object.keys(result.fieldErrors)[0];
      const target = firstPath === undefined ? undefined : sectionForPath(firstPath);
      if (target !== undefined) {
        setActiveSection(target);
      }
      return;
    }

    if (result.status === "error") {
      setFailure({ draft, message: result.message, fieldErrors: {} });
      return;
    }

    // The change note is per-save, so it clears rather than persisting into the next
    // version's note.
    const nextDraft = { ...draft, changeNote: "" };
    setDraft(nextDraft);
    setSavedDraft(nextDraft);
    toast.success(`Saved as version ${result.version}`, {
      description: "New calls will use this configuration.",
    });
    router.refresh();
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
        toast.success(`Restored version ${version} as version ${result.version}`, {
          description: "New calls will use this configuration.",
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
    railItem("general", "General", <Icon icon={Settings02Icon} size="sm" />),
    railItem("prompt", "Prompt", <Icon icon={SparklesIcon} size="sm" />),
    railItem("model", "Model", <Icon icon={AiBrain01Icon} size="sm" />),
    railItem("voice", "Voice", <Icon icon={VoiceIcon} size="sm" />),
    railItem("transcriber", "Transcriber", <Icon icon={Mic01Icon} size="sm" />),
    railItem("conversation", "Conversation", <Icon icon={Chat01Icon} size="sm" />),
    railItem("tools", "Tools & knowledge", <Icon icon={BookOpen01Icon} size="sm" />),
    railItem("telephony", "Telephony", <Icon icon={TelephoneIcon} size="sm" />),
    railItem("versions", "Versions", <Icon icon={Clock01Icon} size="sm" />),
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
    } else if (value === "voice" && isMissingVoice) {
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
          <Row gap="sm" align="center">
            {liveVersion === null ? (
              <Badge tone="neutral">Draft — never saved</Badge>
            ) : (
              <Badge tone="success">Version {liveVersion} is live</Badge>
            )}
            {changes.length > 0 ? <Badge tone="warning">Unsaved changes</Badge> : null}
            <Text size="xs" tone="muted">
              {liveVersion === null
                ? "This agent cannot take a call until it is saved."
                : "Saving creates a new version. Calls in progress keep the one they started with."}
            </Text>
          </Row>

          <Row
            gap="lg"
            align="start"
            wrap={false}
            className="grid grid-cols-1 lg:grid-cols-[var(--spacing-rail)_minmax(0,1fr)] xl:grid-cols-[var(--spacing-rail)_minmax(0,1fr)_var(--spacing-side-panel)]"
          >
            <SectionRail
              label="Agent sections"
              items={railItems}
              value={activeSection}
              onValueChange={(next) => {
                const section = toSectionId(next);
                if (section !== undefined) {
                  setActiveSection(section);
                }
              }}
              className="lg:sticky lg:top-6"
            />

            <Card as="section" aria-label={sectionLabel} padding="lg">
              {activeSection === "general" ? (
                <Stack gap="xxl">
                  <Fieldset
                    legend="General"
                    hint="What this agent is called, and what the list says about it."
                  >
                    <Field
                      label="Name"
                      hint="Unique within the workspace."
                      required
                      error={errorFor("name")}
                    >
                      {(control) => (
                        <Input
                          {...control}
                          maxLength={100}
                          value={draft.name}
                          onChange={(event) =>
                            setDraft((current) => ({ ...current, name: event.target.value }))
                          }
                        />
                      )}
                    </Field>

                    <Field
                      label="Description"
                      hint="Shown in the agent list. Never spoken to a caller."
                      error={errorFor("description")}
                    >
                      {(control) => (
                        <Textarea
                          {...control}
                          rows={3}
                          maxLength={500}
                          value={draft.description}
                          onChange={(event) =>
                            setDraft((current) => ({
                              ...current,
                              description: event.target.value,
                            }))
                          }
                        />
                      )}
                    </Field>
                  </Fieldset>
                </Stack>
              ) : null}

              {activeSection === "prompt" ? (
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
              ) : null}

              {activeSection === "model" ? (
                <ModelTab
                  value={draft.config.llm}
                  onChange={(patch: Partial<LlmConfig>) => patchConfig("llm", patch)}
                  errorFor={errorLookup(fieldErrors, "config.llm")}
                />
              ) : null}

              {activeSection === "voice" ? (
                <VoiceTab
                  value={draft.config.synthesizer}
                  onChange={(patch: Partial<SynthesizerConfig>) =>
                    patchConfig("synthesizer", patch)
                  }
                  errorFor={errorLookup(fieldErrors, "config.synthesizer")}
                />
              ) : null}

              {activeSection === "transcriber" ? (
                <TranscriberTab
                  value={draft.config.transcriber}
                  onChange={(patch: Partial<TranscriberConfig>) =>
                    patchConfig("transcriber", patch)
                  }
                  errorFor={errorLookup(fieldErrors, "config.transcriber")}
                />
              ) : null}

              {activeSection === "conversation" ? (
                <ConversationTab
                  value={draft.config.conversation}
                  onChange={(patch: Partial<ConversationConfig>) =>
                    patchConfig("conversation", patch)
                  }
                  errorFor={errorLookup(fieldErrors, "config.conversation")}
                />
              ) : null}

              {activeSection === "tools" ? (
                <ToolsTab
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

              {activeSection === "telephony" ? (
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

              {activeSection === "versions" ? (
                <Fieldset
                  legend="Versions"
                  hint="Every save is kept. Restoring one adds a copy as the newest."
                >
                  {versions.length === 0 ? (
                    <EmptyState
                      compact
                      title="No versions yet"
                      description="Saving the agent creates version 1."
                    />
                  ) : (
                    <Stack gap="sm">
                      {versions.map((version) => (
                        <Row key={version.version} gap="sm" justify="between" align="center">
                          <Row gap="sm" align="center" className="min-w-0">
                            {version.version === liveVersion ? (
                              <Badge size="sm" tone="success">
                                v{version.version} live
                              </Badge>
                            ) : (
                              <Badge size="sm" tone="neutral">
                                v{version.version}
                              </Badge>
                            )}
                            <Text size="sm" tone="muted" truncate>
                              {version.changeNote ?? "No note"}
                            </Text>
                          </Row>
                          <Row gap="sm" align="center" className="shrink-0">
                            <Text size="xs" tone="subtle">
                              {isClient
                                ? version.createdAt.toLocaleString(undefined, {
                                    dateStyle: "medium",
                                    timeStyle: "short",
                                  })
                                : null}
                            </Text>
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
                                Restore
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

            <Stack gap="md" className="lg:col-span-2 xl:col-span-1 xl:sticky xl:top-6">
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
              isFirstVersion={liveVersion === null}
              nextVersion={
                Math.max(liveVersion ?? 0, ...versions.map((entry) => entry.version)) + 1
              }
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
          description="This agent has changes that have not been saved as a version."
          dismissible={false}
          footer={
            <>
              <Button variant="ghost" onClick={() => setBlockedHref(null)}>
                Stay here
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
              Your edits stay in this tab until you leave it. Saving first creates a new version and
              keeps the one that is live now.
            </Text>
          </Row>
        </Dialog>
      </Fieldset>
    </ProviderConnectionsProvider>
  );
}
