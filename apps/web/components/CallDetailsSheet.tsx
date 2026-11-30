"use client";

import { useRef, useState } from "react";
import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { Button, Drawer, Icon, SheetBody } from "@voxai/ui";

/**
 * The "Details" button on a call's page, and the panel it opens: the carrier's ids, the
 * reply-time figures, the prompt variables, the usage and the call id.
 *
 * These used to be three cards in a rail beside the transcript, always open, for facts
 * that matter on a support ticket and almost never otherwise. In a panel they are one
 * click away and the conversation gets the page. The content is rendered by the server
 * page and passed in, so the timezone-correct formatting stays on the server.
 */

export type CallDetailsSheetProps = {
  children: React.ReactNode;
};

export function CallDetailsSheet({ children }: CallDetailsSheetProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <Button
        ref={buttonRef}
        type="button"
        variant="secondary"
        size="sm"
        startIcon={<Icon icon={InformationCircleIcon} />}
        onClick={() => setOpen(true)}
      >
        Details
      </Button>
      <Drawer
        open={open}
        onOpenChange={setOpen}
        title="Call details"
        side="end"
        width="wide"
        restoreFocusTo={buttonRef}
      >
        <SheetBody>{children}</SheetBody>
      </Drawer>
    </>
  );
}
