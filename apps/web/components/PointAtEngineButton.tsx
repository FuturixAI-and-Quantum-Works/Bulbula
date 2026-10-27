"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, toast } from "@voxai/ui";
import { pointNumberAtEngine } from "../app/(dashboard)/numbers/actions";

export type PointAtEngineButtonProps = {
  numberId: string;
  providerName: string;
};

/** Sets the carrier's incoming-call URL for one number to this install's engine. */
export function PointAtEngineButton({ numberId, providerName }: PointAtEngineButtonProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function handleClick(): void {
    startTransition(async () => {
      const result = await pointNumberAtEngine(numberId);
      if (result.status === "error") {
        toast.error(result.message);
        return;
      }
      toast.success(`${providerName} now sends this number's calls to Bulbula.`);
      router.refresh();
    });
  }

  return (
    <Button size="sm" variant="secondary" loading={isPending} onClick={handleClick}>
      Point at Bulbula
    </Button>
  );
}
