"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy01Icon, Delete02Icon, MoreVerticalIcon } from "@hugeicons/core-free-icons";
import {
  Button,
  Dialog,
  HelpText,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Stack,
  Text,
  toast,
} from "@voxai/ui";
import { archiveAgent, duplicateAgent } from "../app/(dashboard)/agents/actions";

/**
 * Per-row actions in the agent list: duplicate, and retire.
 *
 * A menu rather than two buttons per row. A list of ten agents with two visible
 * actions each is twenty controls competing with the ten names, and the names are
 * what the user came to read.
 *
 * Retiring asks first, and the confirmation says what actually happens rather than
 * "this cannot be undone". `agent.archivedAt` is a soft delete because
 * `call.agentId` is `onDelete: "restrict"` — a call is the billing record and the
 * audit trail, so the rows genuinely survive. Telling the user the agent is gone
 * forever would be a lie, and telling them nothing leaves them wondering whether
 * their call history went with it.
 */

export type AgentRowActionsProps = {
  agentId: string;
  agentName: string;
  /** Shown in the confirmation, because retiring an agent frees its number. */
  phoneNumber: string | null;
  /** Shown in the confirmation, so the user knows what history is being kept. */
  callCount: number;
};

export function AgentRowActions({
  agentId,
  agentName,
  phoneNumber,
  callCount,
}: AgentRowActionsProps) {
  const router = useRouter();
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /*
    `useTransition` rather than a boolean.

    Both actions revalidate on the server and then need the list re-rendered, and
    `isPending` stays true across the router refresh rather than only for the action
    itself. With a plain flag the button un-spins while the old rows are still on
    screen, which reads as the action having done nothing.
  */
  const [isPending, startTransition] = useTransition();

  function handleDuplicate(): void {
    startTransition(async () => {
      const result = await duplicateAgent(agentId);

      if (result.status !== "created") {
        toast.error(result.message);
        return;
      }

      toast.success(`Copied ${agentName}`, {
        description: "The copy is not bound to a number.",
        action: { label: "Open", onClick: () => router.push(`/agents/${result.agentId}`) },
      });
      router.refresh();
    });
  }

  function handleArchive(): void {
    setError(null);
    startTransition(async () => {
      const result = await archiveAgent(agentId);

      if (result.status === "error") {
        // Kept in the dialog rather than shown as a toast: the dialog is still
        // open, and a toast behind it would be the one place the user is not
        // looking.
        setError(result.message);
        return;
      }

      setIsConfirmOpen(false);
      toast.success(`${agentName} retired`);
      router.refresh();
    });
  }

  return (
    <>
      <Menu
        label={`Actions for ${agentName}`}
        align="end"
        trigger={
          <IconButton
            label={`Actions for ${agentName}`}
            icon={<Icon icon={MoreVerticalIcon} size="md" />}
            size="sm"
            variant="ghost"
            loading={isPending}
          />
        }
      >
        <MenuItem icon={<Icon icon={Copy01Icon} size="sm" />} onSelect={handleDuplicate}>
          Duplicate
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          danger
          icon={<Icon icon={Delete02Icon} size="sm" />}
          onSelect={() => {
            setError(null);
            setIsConfirmOpen(true);
          }}
        >
          Retire agent
        </MenuItem>
      </Menu>

      <Dialog
        open={isConfirmOpen}
        onOpenChange={(next) => {
          if (!isPending) {
            setIsConfirmOpen(next);
          }
        }}
        title={`Retire ${agentName}?`}
        // Not dismissible by a stray click outside, which is the gesture that
        // accidentally confirms a destructive dialog.
        dismissible={false}
        footer={
          <>
            <Button
              variant="ghost"
              disabled={isPending}
              onClick={() => setIsConfirmOpen(false)}
            >
              Keep it
            </Button>
            <Button variant="danger" loading={isPending} onClick={handleArchive}>
              Retire agent
            </Button>
          </>
        }
      >
        <Stack gap="md">
          <Text size="sm" tone="muted">
            It stops answering calls immediately and leaves the agent list.
            {phoneNumber === null
              ? null
              : ` ${phoneNumber} is released and can be pointed at another agent.`}
          </Text>

          {/*
            The honest part. A "permanently delete" warning here would be wrong:
            the calls are restricted from cascading precisely so this history
            survives, and someone deciding whether to retire an agent needs to know
            their audit trail is safe.
          */}
          <Text size="sm" tone="muted">
            {callCount === 0
              ? "This agent has no call history."
              : `Its ${callCount === 1 ? "1 call" : `${callCount} calls`} stay in your history, with the exact configuration each one ran.`}
          </Text>

          {error === null ? null : (
            <HelpText tone="error" role="alert">
              {error}
            </HelpText>
          )}
        </Stack>
      </Dialog>
    </>
  );
}
