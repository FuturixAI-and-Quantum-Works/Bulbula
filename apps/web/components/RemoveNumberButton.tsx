"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Delete02Icon } from "@hugeicons/core-free-icons";
import { Button, Dialog, DialogClose, Icon, IconButton, Stack, Text, toast } from "@voxai/ui";
import { removeNumber } from "../app/(dashboard)/numbers/actions";

export type RemoveNumberButtonProps = {
  numberId: string;
  /** The number as the user reads it. */
  numberLabel: string;
  providerName: string;
  /** The agent that answers it, if any, so the dialog can say it stops getting calls. */
  inboundAgentName: string | null;
};

/**
 * Detaches a number from Bulbula. The number itself stays on the carrier account, which
 * is the point of the wording: nothing here releases it or ends its billing.
 */
export function RemoveNumberButton({
  numberId,
  numberLabel,
  providerName,
  inboundAgentName,
}: RemoveNumberButtonProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  function handleRemove(): void {
    startTransition(async () => {
      const result = await removeNumber(numberId);

      if (result.status === "error") {
        toast.error(result.message);
        return;
      }

      setOpen(false);
      if (result.carrier === "reset") {
        toast.success(`Removed. ${providerName} no longer sends its calls here.`);
      } else if (result.carrier === "left_unchanged") {
        toast.success(`Removed from Bulbula. Its webhook at ${providerName} is unchanged.`);
      } else {
        toast.warning(
          result.message ?? `Removed from Bulbula, but ${providerName} did not reset its webhook.`,
        );
      }
      router.refresh();
    });
  }

  return (
    <>
      <IconButton
        size="sm"
        variant="ghost"
        label={`Remove ${numberLabel} from Bulbula`}
        icon={<Icon icon={Delete02Icon} size="md" />}
        onClick={() => setOpen(true)}
      />
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!isPending) setOpen(next);
        }}
        dismissible={false}
        title={`Remove ${numberLabel} from Bulbula?`}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="secondary" disabled={isPending}>
                Cancel
              </Button>
            </DialogClose>
            <Button variant="danger" loading={isPending} onClick={handleRemove}>
              Remove from Bulbula
            </Button>
          </>
        }
      >
        <Stack gap="sm">
          <Text size="sm">
            The number stays on your {providerName} account. Bulbula does not release it.
          </Text>
          <Text size="sm" tone="muted">
            Bulbula will reset its webhook at {providerName} when it can.
            {inboundAgentName === null
              ? ""
              : ` ${inboundAgentName} won't get calls on this number any more.`}
          </Text>
        </Stack>
      </Dialog>
    </>
  );
}
