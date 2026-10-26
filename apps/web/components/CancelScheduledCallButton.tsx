"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, toast } from "@voxai/ui";
import { cancelCall } from "../app/(dashboard)/calls/actions";

/** Cancels one scheduled call that has not been dialled yet. */
export function CancelScheduledCallButton({ scheduledCallId }: { scheduledCallId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <Button
      variant="ghost"
      size="sm"
      loading={isPending}
      onClick={() =>
        startTransition(async () => {
          const result = await cancelCall(scheduledCallId);
          if (result.status === "error") {
            toast.error(result.message);
            return;
          }
          toast.success("Call cancelled");
          router.refresh();
        })
      }
    >
      Cancel
    </Button>
  );
}
