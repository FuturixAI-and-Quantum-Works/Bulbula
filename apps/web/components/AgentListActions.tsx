"use client";

import { useState } from "react";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import { Button, Icon } from "@voxai/ui";
import { CreateAgentDialog } from "./CreateAgentDialog";

/**
 * The "New agent" button and the dialog it opens.
 *
 * A tiny client component so the list page itself stays a server component. The
 * dialog needs state, and lifting that state to the page would turn the whole
 * screen — including its three database queries — into client code.
 */

export type AgentListActionsProps = {
  /**
   * A secondary button instead of the primary one, for the copy inside an empty
   * state where the page header's button is already the primary action.
   */
  variant?: "primary" | "secondary";
  children?: React.ReactNode;
};

export function AgentListActions({ variant = "primary", children }: AgentListActionsProps) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <Button
        variant={variant}
        startIcon={<Icon icon={PlusSignIcon} />}
        onClick={() => setIsOpen(true)}
      >
        {children ?? "New agent"}
      </Button>
      <CreateAgentDialog open={isOpen} onOpenChange={setIsOpen} />
    </>
  );
}
