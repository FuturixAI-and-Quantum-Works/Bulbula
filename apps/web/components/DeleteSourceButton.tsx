"use client";

import { useState, useTransition } from "react";
import { Delete02Icon } from "@hugeicons/core-free-icons";
import { Button, Dialog, Icon, IconButton, Text, toast } from "@voxai/ui";
import { deleteSource } from "../app/(dashboard)/knowledge/actions";

/**
 * Removing one source from a knowledge base.
 *
 * Confirms because the source's indexed passages go with it by cascade, and the dialog
 * says how many: "remove this source" and "delete 42 passages" are the same action.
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
      toast.success("Document removed.");
      setIsOpen(false);
    });
  }

  return (
    <>
      <IconButton
        size="sm"
        variant="ghost"
        label={`Remove ${origin}`}
        icon={<Icon icon={Delete02Icon} size="md" />}
        onClick={() => setIsOpen(true)}
      />

      <Dialog
        open={isOpen}
        onOpenChange={setIsOpen}
        title="Remove this document?"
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
        <Text size="sm" tone="muted">
          {chunkCount === 0
            ? "It was never indexed."
            : `Its ${chunkCount.toLocaleString("en-US")} ${chunkCount === 1 ? "passage goes" : "passages go"} with it.`}
        </Text>
      </Dialog>
    </>
  );
}
