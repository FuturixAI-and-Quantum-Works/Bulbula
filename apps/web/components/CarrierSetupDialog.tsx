"use client";

import { useState } from "react";
import { Button, Dialog, DialogClose } from "@voxai/ui";
import type { ImportableCarrier } from "../lib/number-routing";
import { CarrierSetupInstructions } from "./CarrierSetupInstructions";

/** A row-level button that opens the steps for a carrier Bulbula cannot configure itself. */
export function CarrierSetupDialog({ carrier }: { carrier: ImportableCarrier }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button size="sm" variant="ghost" className="-ms-3" onClick={() => setOpen(true)}>
        Show steps
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={`Set up ${carrier.name}`}
        description={`${carrier.name} settings can't be read from here, so these are changed in its console.`}
        footer={
          <DialogClose asChild>
            <Button variant="secondary">Done</Button>
          </DialogClose>
        }
      >
        <CarrierSetupInstructions carrier={carrier} />
      </Dialog>
    </>
  );
}
