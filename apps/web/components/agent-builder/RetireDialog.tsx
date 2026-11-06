"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Dialog, HelpText, Stack, Text, toast } from "@voxai/ui";
import { useEditorActions } from "./editor-actions";

/**
 * Asks before retiring the agent, and says what really happens.
 *
 * Retiring is a soft delete: the agent stops answering and leaves the list, and every call it
 * took stays in the history with the exact settings it ran. Saying "this cannot be undone"
 * would be wrong, and saying nothing would leave someone wondering whether their call history
 * went with it.
 */

export type RetireDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentId: string;
  agentName: string;
  /** The number it answers, which is released when it retires. */
  number: string | null;
};

export function RetireDialog({
  open,
  onOpenChange,
  agentId,
  agentName,
  number,
}: RetireDialogProps) {
  const router = useRouter();
  const actions = useEditorActions();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function retire(): void {
    setError(null);
    startTransition(async () => {
      const result = await actions.archive(agentId);
      if (result.status === "error") {
        // Kept in the dialog, because a toast behind it is the one place nobody is looking.
        setError(result.message);
        return;
      }
      onOpenChange(false);
      toast.success(`${agentName} retired`);
      router.push("/agents");
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!isPending) onOpenChange(next);
      }}
      title={`Retire ${agentName}?`}
      // A stray click outside is how a destructive dialog gets confirmed by accident.
      dismissible={false}
      footer={
        <>
          <Button variant="ghost" disabled={isPending} onClick={() => onOpenChange(false)}>
            Keep it
          </Button>
          <Button variant="danger" loading={isPending} onClick={retire}>
            Retire agent
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <Text size="sm" tone="muted">
          It stops answering calls and leaves the agent list.
          {number === null ? "" : ` ${number} is released and can be pointed at another agent.`}
        </Text>
        <Text size="sm" tone="muted">
          Its calls stay in your history, with the exact settings each one ran.
        </Text>
        {error === null ? null : (
          <HelpText tone="error" role="alert">
            {error}
          </HelpText>
        )}
      </Stack>
    </Dialog>
  );
}
