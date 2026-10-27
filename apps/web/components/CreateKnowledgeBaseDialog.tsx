"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import {
  Button,
  Callout,
  Dialog,
  Field,
  Icon,
  Input,
  RadioGroup,
  Stack,
  Text,
  Textarea,
  TextLink,
  toast,
} from "@voxai/ui";
import type { KnowledgeBackendId } from "@voxai/core";
import { createKnowledgeBase } from "../app/(dashboard)/knowledge/actions";
import {
  cloudflareSettingErrors,
  knowledgeBackendInput,
  type KnowledgeBackendOption,
} from "../lib/knowledge-backends";

/**
 * Creating an empty knowledge base.
 *
 * No source picker: the base carries settings that apply to everything in it, so "what
 * is this collection" and "what is the first page" stay separate steps. The user lands
 * on the base's own page, where sources are added.
 *
 * "Where it's stored" is chosen here and cannot be changed afterwards, so it is a
 * radio group with every option and its consequence visible, not a menu. A hosted store
 * the workspace has not connected stays in the list, disabled, with the way to connect
 * it, so a user learns it exists instead of wondering why it is missing.
 */

/** What each store means for the user, in a line. The hint for a store that is connected. */
const BACKEND_HINTS = {
  builtin: "Kept in your Bulbula database. Nothing else to set up.",
  "cloudflare-ai-search": "Indexed by an AI Search instance in your Cloudflare account.",
  supermemory: "Indexed in your Supermemory account.",
  mem0: "Indexed in your Mem0 account.",
} as const satisfies Record<KnowledgeBackendId, string>;

export type CreateKnowledgeBaseDialogProps = {
  /** Every store with whether this workspace has connected it. Built-in comes first. */
  backendOptions: readonly KnowledgeBackendOption[];
};

export function CreateKnowledgeBaseDialog({ backendOptions }: CreateKnowledgeBaseDialogProps) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [backendId, setBackendId] = useState<KnowledgeBackendId>("builtin");
  const [instance, setInstance] = useState("");
  const [namespace, setNamespace] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const isCloudflare = backendId === "cloudflare-ai-search";
  const settingErrors = cloudflareSettingErrors({ instance, namespace });
  const isComplete =
    name.trim() !== "" &&
    (!isCloudflare ||
      (instance.trim() !== "" &&
        settingErrors.instance === null &&
        settingErrors.namespace === null));
  const hasUnavailableOption = backendOptions.some((option) => !option.isAvailable);

  function handleBackendChange(value: string): void {
    const chosen = backendOptions.find((option) => option.id === value);
    if (chosen?.isAvailable === true) setBackendId(chosen.id);
  }

  function handleCreate(): void {
    setError(null);
    startTransition(async () => {
      const backend = knowledgeBackendInput({ id: backendId, instance, namespace });
      // An empty description must be genuinely absent: under
      // `exactOptionalPropertyTypes` an explicit `undefined` is a different type.
      const result = await createKnowledgeBase(
        description.trim() === "" ? { name, backend } : { name, description, backend },
      );

      if (result.status === "error") {
        setError(result.message);
        return;
      }

      toast.success("Knowledge base created. Add a page to get started.");
      setIsOpen(false);
      setName("");
      setDescription("");
      setBackendId("builtin");
      setInstance("");
      setNamespace("");
      // Straight to the new base, which is where the next step is.
      router.push(`/knowledge/${result.knowledgeBaseId}`);
    });
  }

  return (
    <>
      <Button
        variant="primary"
        startIcon={<Icon icon={PlusSignIcon} />}
        onClick={() => setIsOpen(true)}
      >
        New knowledge base
      </Button>

      <Dialog
        open={isOpen}
        onOpenChange={setIsOpen}
        title="New knowledge base"
        description="A collection of pages your agents will be able to look things up in."
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={isPending}
              disabled={!isComplete}
              onClick={handleCreate}
            >
              Create
            </Button>
          </>
        }
      >
        <Stack gap="lg">
          <Field
            label="Name"
            hint="What this collection covers, as you would say it out loud: Pricing, Returns policy."
            required
          >
            {(control) => (
              <Input
                {...control}
                autoFocus
                placeholder="Renewal playbook"
                maxLength={200}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>

          <Field
            label="Description"
            hint="Optional. Helps when several bases could hold the same page."
          >
            {(control) => (
              <Textarea
                {...control}
                rows={2}
                maxLength={500}
                placeholder="Tariffs, discounts, and the refund window for renewals."
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          </Field>

          <RadioGroup
            label="Where it's stored"
            hint="You can't change this after the base is created."
            name="knowledge-base-backend"
            value={backendId}
            onChange={handleBackendChange}
            options={backendOptions.map((option) => ({
              value: option.id,
              label: option.name,
              disabled: !option.isAvailable,
              hint: option.isAvailable
                ? BACKEND_HINTS[option.id]
                : `${BACKEND_HINTS[option.id]} Not connected yet.`,
            }))}
          />

          {hasUnavailableOption ? (
            <Text size="sm" tone="muted">
              <TextLink as={Link} href="/connections" variant="inline" tone="accent">
                Connect a store on the Connections page
              </TextLink>{" "}
              (this closes the dialog).
            </Text>
          ) : null}

          {isCloudflare ? (
            <>
              <Field
                label="AI Search instance"
                hint="Use an instance with built-in storage that holds only this base. Lowercase letters, digits, hyphens and underscores."
                error={settingErrors.instance ?? undefined}
                why="A search covers the whole instance, not one knowledge base, so anything else stored there would show up in this base's results. Create the instance in the Cloudflare dashboard first, with built-in storage."
                required
              >
                {(control) => (
                  <Input
                    {...control}
                    placeholder="renewal-playbook"
                    maxLength={64}
                    autoCapitalize="none"
                    spellCheck={false}
                    value={instance}
                    onChange={(event) => setInstance(event.target.value)}
                  />
                )}
              </Field>

              <Field
                label="Namespace"
                hint={'Optional. Blank uses the "default" namespace.'}
                error={settingErrors.namespace ?? undefined}
              >
                {(control) => (
                  <Input
                    {...control}
                    placeholder="default"
                    maxLength={64}
                    autoCapitalize="none"
                    spellCheck={false}
                    value={namespace}
                    onChange={(event) => setNamespace(event.target.value)}
                  />
                )}
              </Field>
            </>
          ) : null}

          {error === null ? null : (
            <Callout tone="danger" title="It was not created" live>
              {error}
            </Callout>
          )}
        </Stack>
      </Dialog>
    </>
  );
}
