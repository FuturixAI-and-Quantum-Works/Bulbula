"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Add01Icon, Delete02Icon, LockIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { httpMethods } from "@voxai/core";
import {
  Badge,
  Button,
  Callout,
  Card,
  Dialog,
  Divider,
  Field,
  Fieldset,
  HelpText,
  Icon,
  IconButton,
  Input,
  PasswordInput,
  Row,
  Select,
  Slider,
  Stack,
  Text,
  Textarea,
  TranscriptTurn,
  toast,
} from "@voxai/ui";
import { deleteCustomTool, saveCustomTool } from "../app/(dashboard)/tools/custom-actions";
import type { FieldErrors } from "../lib/action-result";
import type { CustomToolDraft } from "../lib/custom-tool-form";
import { ToolParameterFields } from "./ToolParameterFields";
import { ToolTestPanel } from "./ToolTestPanel";

/**
 * Building or editing a custom tool: what it is for, what the agent collects, and the
 * request it makes.
 *
 * Laid out in the order someone thinks about it, from "when should the agent use this"
 * down to headers, rather than in the order the definition stores it: what the tool is
 * and what it collects on the left, the request it makes and its test on the right.
 * Agents turn a tool on in their own Tools tab, so the same tool serves every agent that
 * needs it.
 */

export type CustomToolFormProps = {
  /** Null for a new tool. */
  toolId: string | null;
  initialDraft: CustomToolDraft;
  /** The stored secret's masked tail, or null when there is none. */
  secretDisplayHint: string | null;
};

const MAX_HEADERS = 20;

/** Devanagari anywhere in the text, so the field takes its taller line and a screen reader switches voice. */
const DEVANAGARI = /[ऀ-ॿ]/;

export function CustomToolForm({ toolId, initialDraft, secretDisplayHint }: CustomToolFormProps) {
  const router = useRouter();
  const [draft, setDraft] = useState(initialDraft);
  const [savedDraft, setSavedDraft] = useState(initialDraft);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isSaving, startSave] = useTransition();
  const [isDeleting, startDelete] = useTransition();

  const hasUnsavedChanges = JSON.stringify(draft) !== JSON.stringify(savedDraft);

  function patch(next: Partial<CustomToolDraft>): void {
    setDraft((current) => ({ ...current, ...next }));
  }

  function handleSave(): void {
    setError(null);
    setFieldErrors({});
    startSave(async () => {
      const result = await saveCustomTool(toolId, draft);
      if (result.status === "invalid") {
        setFieldErrors(result.fieldErrors);
        setError(result.message);
        return;
      }
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      toast.success(toolId === null ? "Tool created" : "Tool saved", {
        description: "Turn it on for an agent in the agent's Tools tab.",
      });
      // The secret is never shown again once stored.
      const saved = { ...draft, secretValue: "" };
      setDraft(saved);
      setSavedDraft(saved);
      if (toolId === null) router.push(`/tools/custom/${result.toolId}`);
      else router.refresh();
    });
  }

  function handleDelete(): void {
    if (toolId === null) return;
    startDelete(async () => {
      const result = await deleteCustomTool(toolId);
      setIsConfirmingDelete(false);
      if (result.status === "error") {
        toast.error(result.message);
        return;
      }
      toast.success(`${savedDraft.name} deleted`);
      router.push("/tools");
    });
  }

  return (
    <Stack gap="xl">
      {error === null ? null : (
        <Callout tone="danger" title="Not saved" live>
          {error}
        </Callout>
      )}

      <Row
        gap="xl"
        align="start"
        className="grid grid-cols-1 xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]"
      >
        <Stack gap="xl" className="min-w-0">
          <Card as="section" padding="lg">
            <Fieldset
              legend="What it does"
              hint="The agent decides when to use a tool from these two."
            >
              <Field
                label="Name"
                hint="What the agent calls it. Letters, digits and underscores."
                required
                error={fieldErrors["name"]}
              >
                {(control) => (
                  <Input
                    {...control}
                    identifier
                    maxLength={64}
                    placeholder="book_appointment"
                    value={draft.name}
                    onChange={(event) => patch({ name: event.target.value })}
                  />
                )}
              </Field>
              <Field
                label="When to use it"
                hint="Say when the agent should use it, not only what it does. This is the most important field."
                required
                error={fieldErrors["description"]}
              >
                {(control) => (
                  <Textarea
                    {...control}
                    rows={4}
                    maxLength={1000}
                    placeholder="Books a visit once the caller has agreed to one and given a date and their name. Read the date and time back to the caller before using it."
                    value={draft.description}
                    onChange={(event) => patch({ description: event.target.value })}
                  />
                )}
              </Field>
            </Fieldset>
          </Card>

          <Card as="section" padding="lg">
            <Fieldset
              legend="What the agent collects"
              hint="The details the agent asks the caller for and sends with the request. It reads each description to know what to ask."
            >
              <ToolParameterFields
                value={draft.parameters}
                onChange={(parameters) => patch({ parameters })}
                fieldErrors={fieldErrors}
              />
            </Fieldset>
          </Card>

          <Card as="section" padding="lg">
            <Fieldset
              legend="While it runs"
              hint="Optional. Spoken before the request, in the agent's language. Left empty, the agent says a short “one moment” itself."
            >
              <Field label="What the agent says first" error={fieldErrors["preCallMessage"]}>
                {(control) => (
                  <Input
                    {...control}
                    lang={DEVANAGARI.test(draft.preCallMessage) ? "hi" : undefined}
                    maxLength={300}
                    placeholder="एक पल, मैं आपकी बुकिंग कर देती हूँ।"
                    value={draft.preCallMessage}
                    onChange={(event) => patch({ preCallMessage: event.target.value })}
                  />
                )}
              </Field>
              {draft.preCallMessage.trim() === "" ? null : (
                <Card
                  as="div"
                  role="group"
                  aria-label="Preview of the spoken line"
                  padding="md"
                  variant="sunken"
                >
                  <Stack gap="sm">
                    <TranscriptTurn
                      role="agent"
                      speaker="Agent, before the request"
                      text={draft.preCallMessage.trim()}
                    />
                    <Text as="p" size="xs" tone="subtle" mono>
                      {draft.name.trim() === "" ? "The tool" : draft.name.trim()} runs next, for up
                      to {draft.timeoutSeconds} s
                    </Text>
                  </Stack>
                </Card>
              )}
            </Fieldset>
          </Card>
        </Stack>

        <Stack gap="xl" className="min-w-0">
          <Card as="section" padding="lg">
            <Fieldset
              legend="The request"
              hint="Details are sent as query parameters for GET and DELETE, and as a JSON body otherwise."
            >
              <Row
                gap="sm"
                align="start"
                className="grid grid-cols-1 sm:grid-cols-[7.5rem_minmax(0,1fr)]"
              >
                <Field label="Method">
                  {(control) => (
                    <Select
                      {...control}
                      value={draft.method}
                      onChange={(event) => {
                        const method = httpMethods.find((entry) => entry === event.target.value);
                        if (method !== undefined) patch({ method });
                      }}
                    >
                      {httpMethods.map((method) => (
                        <option key={method} value={method}>
                          {method}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label="URL" required error={fieldErrors["url"]}>
                  {(control) => (
                    <Input
                      {...control}
                      identifier
                      type="url"
                      inputMode="url"
                      placeholder="https://api.example.com/bookings"
                      value={draft.url}
                      onChange={(event) => patch({ url: event.target.value })}
                    />
                  )}
                </Field>
              </Row>
              <HelpText>
                Put a detail in the path with {"{its_name}"}, such as /bookings/{"{booking_id}"}.
              </HelpText>

              <Divider />

              <Row
                gap="sm"
                align="start"
                className="grid grid-cols-1 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]"
              >
                <Field label="Secret header" error={fieldErrors["secretHeaderName"]}>
                  {(control) => (
                    <Input
                      {...control}
                      identifier
                      maxLength={100}
                      value={draft.secretHeaderName}
                      onChange={(event) => patch({ secretHeaderName: event.target.value })}
                    />
                  )}
                </Field>
                <Field label="Secret" error={fieldErrors["secretValue"]}>
                  {(control) => (
                    <PasswordInput
                      {...control}
                      autoComplete="off"
                      placeholder={secretDisplayHint ?? "Bearer sk-…"}
                      value={draft.secretValue}
                      onChange={(event) => patch({ secretValue: event.target.value })}
                    />
                  )}
                </Field>
              </Row>
              {secretDisplayHint === null ? (
                <HelpText>
                  An API key or token, sent exactly as typed, so a bearer token is “Bearer …”.
                  Stored encrypted. Optional.
                </HelpText>
              ) : (
                <Row gap="xs" align="center" wrap={false}>
                  <Text as="span" tone="subtle">
                    <Icon icon={LockIcon} size="sm" />
                  </Text>
                  <HelpText>
                    {secretDisplayHint} is stored, encrypted. Leave empty to keep it, or type a new
                    one to replace it.
                  </HelpText>
                </Row>
              )}

              <Divider />

              <Stack gap="sm">
                <Text size="sm" weight="medium">
                  Other headers
                </Text>
                {draft.headers.length === 0 ? (
                  <HelpText>None. Add one for a static value such as an account id.</HelpText>
                ) : null}
                {draft.headers.map((header, index) => (
                  <Row
                    // Index keys: header rows have no id, and reordering is not offered.
                    key={index}
                    gap="sm"
                    align="start"
                    className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
                  >
                    <Field label="Name" error={fieldErrors[`headers.${index}.name`]}>
                      {(control) => (
                        <Input
                          {...control}
                          identifier
                          placeholder="X-Account-Id"
                          value={header.name}
                          onChange={(event) =>
                            patch({
                              headers: draft.headers.map((entry, at) =>
                                at === index ? { ...entry, name: event.target.value } : entry,
                              ),
                            })
                          }
                        />
                      )}
                    </Field>
                    <Field label="Value">
                      {(control) => (
                        <Input
                          {...control}
                          identifier
                          value={header.value}
                          onChange={(event) =>
                            patch({
                              headers: draft.headers.map((entry, at) =>
                                at === index ? { ...entry, value: event.target.value } : entry,
                              ),
                            })
                          }
                        />
                      )}
                    </Field>
                    <IconButton
                      label={`Remove header ${header.name === "" ? String(index + 1) : header.name}`}
                      icon={<Icon icon={Delete02Icon} size="sm" />}
                      variant="ghost"
                      className="mt-6"
                      onClick={() =>
                        patch({ headers: draft.headers.filter((_, at) => at !== index) })
                      }
                    />
                  </Row>
                ))}
                <Row>
                  <Button
                    variant="secondary"
                    size="sm"
                    startIcon={<Icon icon={Add01Icon} size="sm" />}
                    disabled={draft.headers.length >= MAX_HEADERS}
                    onClick={() => patch({ headers: [...draft.headers, { name: "", value: "" }] })}
                  >
                    Add a header
                  </Button>
                </Row>
              </Stack>

              <Divider />

              <Field
                label="Time limit"
                hint="How long to wait before telling the agent the tool did not answer. The caller hears silence meanwhile."
              >
                {(control) => (
                  <Slider
                    {...control}
                    min={1}
                    max={8}
                    step={1}
                    value={draft.timeoutSeconds}
                    onChange={(timeoutSeconds) => patch({ timeoutSeconds })}
                    unit="s"
                  />
                )}
              </Field>
            </Fieldset>
          </Card>

          {toolId === null ? null : (
            <Card as="section" padding="lg" aria-label="Test">
              <ToolTestPanel
                toolId={toolId}
                parameters={savedDraft.parameters}
                timeoutSeconds={savedDraft.timeoutSeconds}
                hasUnsavedChanges={hasUnsavedChanges}
              />
            </Card>
          )}
        </Stack>
      </Row>

      <Stack gap="md">
        <Divider />
        <Row gap="sm" justify={toolId === null ? "end" : "between"} align="center">
          {toolId === null ? null : (
            <Button variant="ghost" onClick={() => setIsConfirmingDelete(true)}>
              Delete tool
            </Button>
          )}
          <Row gap="md" align="center">
            {hasUnsavedChanges ? (
              <Badge tone="neutral" size="sm">
                Unsaved changes
              </Badge>
            ) : toolId === null ? null : (
              <Badge tone="neutral" size="sm" startIcon={<Icon icon={Tick02Icon} size="sm" />}>
                All changes saved
              </Badge>
            )}
            <Button
              variant="primary"
              loading={isSaving}
              disabled={!hasUnsavedChanges}
              onClick={handleSave}
            >
              {toolId === null ? "Create tool" : "Save changes"}
            </Button>
          </Row>
        </Row>
      </Stack>

      <Dialog
        open={isConfirmingDelete}
        onOpenChange={setIsConfirmingDelete}
        title={`Delete ${savedDraft.name}?`}
        description="Its secret is deleted too. Agents using it lose it on their next call."
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsConfirmingDelete(false)}>
              Keep it
            </Button>
            <Button variant="danger" loading={isDeleting} onClick={handleDelete}>
              Delete
            </Button>
          </>
        }
      >
        <Text size="sm" tone="muted">
          This cannot be undone.
        </Text>
      </Dialog>
    </Stack>
  );
}
