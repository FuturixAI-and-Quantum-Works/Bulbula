"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Delete02Icon } from "@hugeicons/core-free-icons";
import { Button, Dialog, Icon, Text, toast } from "@voxai/ui";
import { deleteAudience } from "../app/(dashboard)/audiences/actions";

/**
 * Deletes a contact list, after saying what that does and does not affect: campaigns made
 * from it keep their own copy, so nothing in progress loses anyone.
 */
export function DeleteAudienceButton({
  audienceId,
  audienceName,
}: {
  audienceId: string;
  audienceName: string;
}) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  return (
    <>
      <Button
        variant="danger-quiet"
        startIcon={<Icon icon={Delete02Icon} />}
        onClick={() => setIsOpen(true)}
      >
        Delete list
      </Button>
      <Dialog
        open={isOpen}
        onOpenChange={setIsOpen}
        title={`Delete ${audienceName}?`}
        description="This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsOpen(false)} disabled={isPending}>
              Keep it
            </Button>
            <Button
              variant="danger"
              loading={isPending}
              onClick={() =>
                startTransition(async () => {
                  const result = await deleteAudience(audienceId);
                  if (result.status === "error") {
                    toast.error(result.message);
                    return;
                  }
                  toast.success(`Deleted ${audienceName}`);
                  router.refresh();
                  router.push("/audiences");
                })
              }
            >
              Delete list
            </Button>
          </>
        }
      >
        <Text size="sm" tone="muted">
          Campaigns already made from this list keep their own copy of its contacts and carry on
          as before.
        </Text>
      </Dialog>
    </>
  );
}
