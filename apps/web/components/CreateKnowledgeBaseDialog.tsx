"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import { Button, Callout, Dialog, Field, Icon, Input, Stack, Textarea, toast } from "@voxai/ui";
import { createKnowledgeBase } from "../app/(dashboard)/knowledge/actions";

/**
 * Creating an empty knowledge base.
 *
 * Two fields, and no source picker: the base carries settings that apply to everything in
 * it, so "what is this collection" and "what is the first page" stay separate steps. The
 * user lands on the base's own page, where sources are added.
 */

export function CreateKnowledgeBaseDialog() {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleCreate(): void {
    setError(null);
    startTransition(async () => {
      // An empty description must be genuinely absent: under
      // `exactOptionalPropertyTypes` an explicit `undefined` is a different type.
      const result = await createKnowledgeBase(
        description.trim() === "" ? { name } : { name, description },
      );

      if (result.status === "error") {
        setError(result.message);
        return;
      }

      toast.success("Knowledge base created. Add a page to get started.");
      setIsOpen(false);
      setName("");
      setDescription("");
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
              disabled={name.trim() === ""}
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
