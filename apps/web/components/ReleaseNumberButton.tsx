"use client";

import { useState, useTransition } from "react";
import { Delete02Icon } from "@hugeicons/core-free-icons";
import { Button, Dialog, Icon, Stack, Text, toast } from "@voxai/ui";
import { releaseNumber } from "../app/(dashboard)/numbers/actions";

/**
 * Releasing a number, behind a confirmation that says what is lost.
 *
 * ## Why the confirmation names the number
 *
 * A release is irreversible in the way that matters: the carrier puts the number back in
 * its pool, and a number that has been printed on something, or that customers have
 * saved, is gone for good. So the dialog spells out the number in full rather than
 * saying "this number" — the commonest way to release the wrong one is to press the
 * button on the wrong row, and a dialog that does not name its subject cannot catch
 * that.
 *
 * ## Why the agent binding is called out
 *
 * A bound number is one an agent is reachable on, and releasing it silently makes that
 * agent unreachable by phone — which shows up nowhere on the agent's own page. Stating
 * it here is the only point at which the consequence is visible.
 */

export type ReleaseNumberButtonProps = {
  numberId: string;
  /** Shown in the confirmation, in full. */
  e164: string;
  /** The agent that answers this number, when one does. */
  inboundAgentName: string | null;
  /**
   * Whether the provider can release through its API. When it cannot, the row is only
   * marked released here and the customer has to remove it at the provider themselves —
   * which the dialog has to say, or they will keep being billed.
   */
  canReleaseAtProvider: boolean;
  /** The provider's display name, for the message about doing it by hand. */
  providerName: string;
};

export function ReleaseNumberButton({
  numberId,
  e164,
  inboundAgentName,
  canReleaseAtProvider,
  providerName,
}: ReleaseNumberButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  function handleRelease(): void {
    startTransition(async () => {
      const result = await releaseNumber(numberId);
      if (result.status === "error") {
        toast.error(result.message);
        return;
      }
      toast.success(`${e164} released.`);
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
        Release
      </Button>

      <Dialog
        open={isOpen}
        onOpenChange={setIsOpen}
        title={`Release ${e164}?`}
        description="The carrier puts the number back in its pool. You will not be able to get it back."
        // An accidental click outside must not dismiss a destructive confirmation
        // half-read.
        dismissible={false}
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsOpen(false)}>
              Keep the number
            </Button>
            <Button variant="danger" loading={isPending} onClick={handleRelease}>
              Release it
            </Button>
          </>
        }
      >
        <Stack gap="sm">
          {inboundAgentName === null ? null : (
            <Text size="sm" tone="warning">
              {inboundAgentName} answers calls to this number. Releasing it leaves that agent
              with no number, so nobody will be able to reach it by phone.
            </Text>
          )}

          <Text size="sm" tone="muted">
            {canReleaseAtProvider
              ? `We will release it at ${providerName} as well, so the monthly charge stops.`
              : // The honest version. Marking it released here does nothing to the bill.
                `${providerName} has no release API, so this only removes the number from VoxAI. You must also remove it at ${providerName}, or you will keep being billed for it.`}
          </Text>

          <Text size="sm" tone="muted">
            Calls already placed from this number keep their history — the record stays so
            past calls still resolve which number they came from.
          </Text>
        </Stack>
      </Dialog>
    </>
  );
}
