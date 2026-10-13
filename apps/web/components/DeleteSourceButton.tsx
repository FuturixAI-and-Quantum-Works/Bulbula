"use client";

import { useState, useTransition } from "react";
import { Delete02Icon } from "@hugeicons/core-free-icons";
import { Button, Dialog, Icon, Stack, Text, toast } from "@voxai/ui";
import { deleteSource } from "../app/(dashboard)/knowledge/actions";

/**
 * Removing one source from a knowledge base.
 *
 * ## Why this confirms
 *
 * Deleting a source takes its embedded passages with it, by cascade. That is the correct
 * behaviour — a source removed without its chunks would leave the agent still quoting
 * from a document the user believes is gone — but it also means the work of indexing is
 * lost, and re-adding the source costs the embedding fee again. The dialog says how many
 * passages go, because "remove this source" and "delete 42 searchable passages" are the
 * same action described at two different levels of honesty.
 */

export type DeleteSourceButtonProps = {
  knowledgeBaseId: string;
  sourceId: string;
  /** The filename or URL, so the dialog names its subject rather than saying "this". */
  origin: string;
  /** How many passages go with it. Zero for a source that never indexed. */
  chunkCount: number;
};

export function DeleteSourceButton({
  knowledgeBaseId,
  sourceId,
  origin,
  chunkCount,
}: DeleteSourceButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  function handleDelete(): void {
    startTransition(async () => {
      const result = await deleteSource({ knowledgeBaseId, sourceId });
      if (result.status === "error") {
        toast.error(result.message);
        return;
      }
      toast.success("Source removed.");
      setIsOpen(false);
    });
  }

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        startIcon={<Icon icon={Delete02Icon} />}
        onClick={() => setIsOpen(true)}
      >
        Remove
      </Button>

      <Dialog
        open={isOpen}
        onOpenChange={setIsOpen}
        title="Remove this source?"
        // Names the subject. The commonest way to remove the wrong one is to press the
        // button on the wrong row.
        description={origin}
        dismissible={false}
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsOpen(false)}>
              Keep it
            </Button>
            <Button variant="danger" loading={isPending} onClick={handleDelete}>
              Remove it
            </Button>
          </>
        }
      >
        <Stack gap="sm">
          <Text size="sm" tone="muted">
            {chunkCount === 0
              ? "This source was never indexed, so no passages go with it."
              : `Its ${chunkCount.toLocaleString("en-US")} indexed ${chunkCount === 1 ? "passage" : "passages"} go too, and the agent stops being able to quote from it immediately.`}
          </Text>
          {chunkCount === 0 ? null : (
            <Text size="sm" tone="muted">
              Adding it back means indexing it again, which costs the embedding fee a second
              time.
            </Text>
          )}
        </Stack>
      </Dialog>
    </>
  );
}
