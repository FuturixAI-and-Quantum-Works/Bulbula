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
  BookOpen01Icon,
  Chat01Icon,
  Mic01Icon,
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
  Field,
  Fieldset,
  HelpText,
  Icon,
  Input,
  Row,
  Stack,
  TabPanel,
  Tabs,
  Text,
  Textarea,
  toast,
  type TabDefinition,
} from "@voxai/ui";
import {
  revertAgentToVersion,
  saveAgent,
  setInboundNumber,
  type FieldErrors,
  type SaveAgentResult,
} from "../../app/(dashboard)/agents/actions";
import type {
  AgentVersionSummary,
  KnowledgeBaseOption,
  PhoneNumberOption,
  ToolOption,
} from "../../lib/agent-queries";
import { ConversationTab } from "./ConversationTab";
import { errorLookup, isDirty, type AgentDraft } from "./draft";
import { ModelTab } from "./ModelTab";
import { TelephonyTab } from "./TelephonyTab";
import { ToolsTab } from "./ToolsTab";
import { TranscriberTab } from "./TranscriberTab";
import { VoiceTab } from "./VoiceTab";

/**
 * The agent builder.
 *
 * Owns the whole draft in one state object and hands each tab its own slice. That is
 * what makes the two hard requirements on this screen tractable: "has anything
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
 * The server returns field errors keyed by dotted path, and each tab is handed a
 * lookup bound to its own prefix. A tab asks for `endpointingMs` and gets whatever
 * the server reported at `config.transcriber.endpointingMs`. Errors on a tab the user
 * cannot see are also counted onto that tab's label, because a save that fails
 * silently on another tab is indistinguishable from one that did nothing.
 */

export type AgentBuilderProps = {
  agentId: string;
  /** The draft to open with: the live version's config, or the defaults. */
  initialDraft: AgentDraft;
  /** Null while the agent has never been saved. */
  liveVersion: number | null;
  versions: readonly AgentVersionSummary[];
  tools: readonly ToolOption[];
  knowledgeBases: readonly KnowledgeBaseOption[];
  numbers: readonly PhoneNumberOption[];
  initialInboundPhoneNumberId: string | null;
};

/**
 * One tab definition, with its error count attached only when there is one.
 *
 * A function rather than a conditional spread at each call site. `TabDefinition`
 * declares `count?: number`, and under `exactOptionalPropertyTypes` passing an
 * explicit `undefined` is not the same as omitting the key — while the
 * conditional-empty-object-spread workaround is banned outright by
 * `anti-slop/no-conditional-empty-object-spread`. Building the object in two
 * statements satisfies both rules and states the intent once instead of six times.
 */
function tabDefinition(
  value: string,
  label: string,
  icon: React.ReactNode,
  errorCount: number | undefined,
): TabDefinition {
  const tab: TabDefinition = { value, label, icon };
  if (errorCount !== undefined) {
    tab.count = errorCount;
  }
  return tab;
}

/** Which tab a dotted error path belongs to, so a count can be put on its label. */
const TAB_FOR_PREFIX = [
  { prefix: "config.transcriber", tab: "transcriber" },
  { prefix: "config.llm", tab: "model" },
  { prefix: "systemPrompt", tab: "model" },
  { prefix: "config.synthesizer", tab: "voice" },
  { prefix: "config.conversation", tab: "conversation" },
  { prefix: "config.toolIds", tab: "tools" },
  { prefix: "config.knowledgeBaseIds", tab: "tools" },
  { prefix: "config.telephonyProvider", tab: "telephony" },
  { prefix: "config.guardrails", tab: "telephony" },
  { prefix: "config.primaryLanguage", tab: "telephony" },
  { prefix: "config.additionalLanguages", tab: "telephony" },
] as const;

/**
 * A store that never changes, for `useSyncExternalStore` to tell server from client.
 *
 * Version timestamps render in the viewer's locale and timezone, which the server
 * does not know, so they render only after hydration instead of mismatching.
 */
function subscribeToNothing(): () => void {
  return () => {};
}

export function AgentBuilder({
  agentId,
  initialDraft,
  liveVersion,
  versions,
  tools,
  knowledgeBases,
  numbers,
  initialInboundPhoneNumberId,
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

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [activeTab, setActiveTab] = useState("model");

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

  const dirty = isDirty(savedDraft, draft);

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

  // ----------------------------------------------------------------- save

  /** Error counts per tab, so a failure on a hidden tab is still visible. */
  const errorCountByTab = useMemo(() => {
    const counts = new Map<string, number>();
    for (const path of Object.keys(fieldErrors)) {
      const match = TAB_FOR_PREFIX.find((entry) => path.startsWith(entry.prefix));
      if (match !== undefined) {
        counts.set(match.tab, (counts.get(match.tab) ?? 0) + 1);
      }
    }
    return counts;
  }, [fieldErrors]);

  async function handleSave(): Promise<void> {
    setIsSaving(true);
    setFormError(null);
    setFieldErrors({});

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
      setFieldErrors(result.fieldErrors);
      setFormError(result.message);

      /*
        Move to the tab holding the first error.

        A user who presses Save and sees a message about a field on a tab they are
        not looking at has to hunt for it. The counts on the tab labels say where the
        rest are.
      */
      const firstPath = Object.keys(result.fieldErrors)[0];
      const target =
        firstPath === undefined
          ? undefined
          : TAB_FOR_PREFIX.find((entry) => firstPath.startsWith(entry.prefix));
      if (target !== undefined) {
        setActiveTab(target.tab);
      }
      return;
    }

    if (result.status === "error") {
      setFormError(result.message);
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

  const errorFor = (path: string): string | undefined => fieldErrors[path];

  return (
    <Fieldset legend="Agent configuration" legendHidden disabled={isRestoring}>
      <Stack gap="xl">
        <Card>
          <Stack gap="lg">
            <Row gap="lg" justify="between" align="start">
              <Stack gap="xs" className="min-w-0">
                <Row gap="sm" align="center">
                  {liveVersion === null ? (
                    <Badge tone="neutral">Draft — never saved</Badge>
                  ) : (
                    <Badge tone="success">Version {liveVersion} is live</Badge>
                  )}
                  {dirty ? <Badge tone="warning">Unsaved changes</Badge> : null}
                </Row>
                <Text size="xs" tone="muted">
                  {liveVersion === null
                    ? "This agent cannot take a call until it is saved. Saving creates version 1."
                    : "Saving creates a new version. Calls already in progress keep the version they started with."}
                </Text>
              </Stack>

              <Row gap="sm" align="center" className="shrink-0">
                <Button
                  variant="primary"
                  loading={isSaving}
                  disabled={!dirty}
                  onClick={() => void handleSave()}
                >
                  {liveVersion === null ? "Save version 1" : "Save new version"}
                </Button>
              </Row>
            </Row>

            <Row gap="lg" align="start" stackOnMobile>
              <Field
                label="Name"
                hint="Unique within the workspace."
                required
                error={errorFor("name")}
                className="flex-1"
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
                label="Change note"
                hint="What changed, for the version history. Optional."
                error={errorFor("changeNote")}
                className="flex-1"
              >
                {(control) => (
                  <Input
                    {...control}
                    maxLength={200}
                    placeholder="Shortened the greeting"
                    value={draft.changeNote}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, changeNote: event.target.value }))
                    }
                  />
                )}
              </Field>
            </Row>

            <Field
              label="Description"
              hint="Shown in the agent list. Never spoken to a caller."
              error={errorFor("description")}
            >
              {(control) => (
                <Textarea
                  {...control}
                  rows={2}
                  maxLength={500}
                  value={draft.description}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, description: event.target.value }))
                  }
                />
              )}
            </Field>

            {formError === null ? null : (
              <HelpText tone="error" role="alert">
                {formError}
              </HelpText>
            )}
          </Stack>
        </Card>

        <Tabs
          label="Agent configuration"
          value={activeTab}
          onValueChange={setActiveTab}
          tabs={[
            tabDefinition(
              "model",
              "Model & prompt",
              <Icon icon={SparklesIcon} size="sm" />,
              errorCountByTab.get("model"),
            ),
            tabDefinition(
              "voice",
              "Voice",
              <Icon icon={VoiceIcon} size="sm" />,
              errorCountByTab.get("voice"),
            ),
            tabDefinition(
              "transcriber",
              "Transcriber",
              <Icon icon={Mic01Icon} size="sm" />,
              errorCountByTab.get("transcriber"),
            ),
            tabDefinition(
              "conversation",
              "Conversation",
              <Icon icon={Chat01Icon} size="sm" />,
              errorCountByTab.get("conversation"),
            ),
            tabDefinition(
              "tools",
              "Tools & knowledge",
              <Icon icon={BookOpen01Icon} size="sm" />,
              errorCountByTab.get("tools"),
            ),
            tabDefinition(
              "telephony",
              "Telephony",
              <Icon icon={TelephoneIcon} size="sm" />,
              errorCountByTab.get("telephony"),
            ),
          ]}
        >
          <TabPanel value="model">
            <ModelTab
              value={draft.config.llm}
              onChange={(patch: Partial<LlmConfig>) => patchConfig("llm", patch)}
              errorFor={errorLookup(fieldErrors, "config.llm")}
              systemPrompt={draft.systemPrompt}
              onSystemPromptChange={(next) =>
                setDraft((current) => ({ ...current, systemPrompt: next }))
              }
              systemPromptError={errorFor("systemPrompt")}
            />
          </TabPanel>

          <TabPanel value="voice">
            <VoiceTab
              value={draft.config.synthesizer}
              onChange={(patch: Partial<SynthesizerConfig>) => patchConfig("synthesizer", patch)}
              errorFor={errorLookup(fieldErrors, "config.synthesizer")}
            />
          </TabPanel>

          <TabPanel value="transcriber">
            <TranscriberTab
              value={draft.config.transcriber}
              onChange={(patch: Partial<TranscriberConfig>) => patchConfig("transcriber", patch)}
              errorFor={errorLookup(fieldErrors, "config.transcriber")}
            />
          </TabPanel>

          <TabPanel value="conversation">
            <ConversationTab
              value={draft.config.conversation}
              onChange={(patch: Partial<ConversationConfig>) => patchConfig("conversation", patch)}
              errorFor={errorLookup(fieldErrors, "config.conversation")}
            />
          </TabPanel>

          <TabPanel value="tools">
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
          </TabPanel>

          <TabPanel value="telephony">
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
          </TabPanel>
        </Tabs>

        {versions.length === 0 ? null : (
          <Card>
            <Stack gap="md">
              <Text size="sm" weight="medium">
                Version history
              </Text>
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
                      <Text size="xs" tone="muted" truncate>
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
                        Disabled while the draft is dirty, because a restore replaces
                        the draft and would discard those edits without asking.
                      */
                        <Button
                          variant="ghost"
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
            </Stack>
          </Card>
        )}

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
      </Stack>
    </Fieldset>
  );
}
