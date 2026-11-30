"use client";

import { Button, Drawer, SheetFooter, Stack } from "@voxai/ui";
import type { StackSlots } from "../../lib/stack-presets";
import { StackSection } from "./StackSection";
import type { ConnectActions } from "./use-connect-provider";

/**
 * The stack's pickers in a panel from the trailing edge, opened from the one-line summary.
 *
 * Changes apply as they are made, the way they did when the pickers sat on the page, so the
 * panel has nothing to confirm and its only action is Done. Connecting a provider still opens
 * its own sheet on top, and closing that one lands back here.
 */

export type StackSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: StackSlots;
  onChange: (next: StackSlots) => void;
  connectedProviders: readonly string[];
  language: string;
  /** Stand-ins for the connect sheet's server actions, for the dev preview. */
  actions?: ConnectActions | undefined;
};

export function StackSheet({
  open,
  onOpenChange,
  value,
  onChange,
  connectedProviders,
  language,
  actions,
}: StackSheetProps) {
  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title="Models"
      description="What it listens with, thinks with and speaks with."
      side="end"
      width="wide"
    >
      <Stack gap="xl" grow className="p-4">
        <StackSection
          value={value}
          onChange={onChange}
          connectedProviders={connectedProviders}
          language={language}
          actions={actions}
        />
      </Stack>
      <SheetFooter>
        <Button variant="primary" onClick={() => onOpenChange(false)}>
          Done
        </Button>
      </SheetFooter>
    </Drawer>
  );
}
