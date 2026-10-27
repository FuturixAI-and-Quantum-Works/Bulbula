"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Add01Icon } from "@hugeicons/core-free-icons";
import { Button, Dialog, Icon, Row, Stack, Text, toast } from "@voxai/ui";
import type { ImportableCarrier, ImportOutcome } from "../lib/number-routing";
import { CarrierNumberList } from "./CarrierNumberList";
import { ImportResultList } from "./ImportResultList";
import { ManualNumberForm } from "./ManualNumberForm";

/**
 * Brings numbers that already live on the user's carrier account into Bulbula.
 *
 * Which step shows is one value, so a view that needs a carrier cannot exist without
 * one. With a single connected carrier the picker is skipped.
 */

type View =
  | { readonly kind: "pick" }
  | { readonly kind: "list"; readonly carrier: ImportableCarrier }
  | { readonly kind: "manual"; readonly carrier: ImportableCarrier }
  | { readonly kind: "result"; readonly results: readonly ImportOutcome[] };

function firstView(carriers: readonly ImportableCarrier[]): View {
  const [only] = carriers;
  if (carriers.length === 1 && only !== undefined) {
    return only.mode === "list"
      ? { kind: "list", carrier: only }
      : { kind: "manual", carrier: only };
  }
  return { kind: "pick" };
}

const STAYS_ON_CARRIER = "Numbers stay on your carrier account. Bulbula never buys or releases them.";

const TITLES = {
  pick: "Import numbers",
  list: "Import numbers",
  manual: "Add a number",
  result: "Import finished",
} as const satisfies Record<View["kind"], string>;

export type ImportNumbersDialogProps = {
  carriers: readonly ImportableCarrier[];
  agents: readonly { readonly id: string; readonly name: string }[];
  variant?: "primary" | "secondary";
  /** The trigger's label. */
  label?: string;
};

export function ImportNumbersDialog({
  carriers,
  agents,
  variant = "primary",
  label = "Import numbers",
}: ImportNumbersDialogProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>(() => firstView(carriers));

  const canGoBack = carriers.length > 1;

  function handleOpenChange(next: boolean): void {
    setOpen(next);
    if (next) setView(firstView(carriers));
  }

  function pick(carrier: ImportableCarrier): void {
    setView(carrier.mode === "list" ? { kind: "list", carrier } : { kind: "manual", carrier });
  }

  function finish(results: readonly ImportOutcome[]): void {
    const imported = results.filter((result) => result.outcome !== "skipped").length;
    if (imported > 0) {
      toast.success(imported === 1 ? "Imported 1 number." : `Imported ${imported} numbers.`);
    }
    setView({ kind: "result", results });
    router.refresh();
  }

  const back = canGoBack ? () => setView({ kind: "pick" }) : undefined;

  return (
    <>
      <Button
        variant={variant}
        startIcon={<Icon icon={Add01Icon} />}
        onClick={() => handleOpenChange(true)}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        onOpenChange={handleOpenChange}
        title={TITLES[view.kind]}
        {...(view.kind === "result" ? {} : { description: STAYS_ON_CARRIER })}
      >
        {view.kind === "pick" ? (
          <Stack gap="md">
            {carriers.map((carrier) => (
              <Row key={carrier.id} justify="between" align="center" wrap={false} gap="lg">
                <Stack gap="none">
                  <Text size="sm" weight="medium">
                    {carrier.name}
                  </Text>
                  <Text size="xs" tone="muted">
                    {carrier.mode === "list" ? "Choose from your account" : "Type the number in"}
                  </Text>
                </Stack>
                <Button size="sm" variant="secondary" onClick={() => pick(carrier)}>
                  Choose
                </Button>
              </Row>
            ))}
          </Stack>
        ) : null}

        {view.kind === "list" ? (
          <CarrierNumberList
            key={view.carrier.id}
            carrier={view.carrier}
            agents={agents}
            onBack={back}
            onClose={() => handleOpenChange(false)}
            onDone={finish}
          />
        ) : null}

        {view.kind === "manual" ? (
          <ManualNumberForm
            key={view.carrier.id}
            carrier={view.carrier}
            agents={agents}
            onBack={back}
            onClose={() => handleOpenChange(false)}
            onAdded={(e164) => {
              toast.success(`Added ${e164}.`);
              handleOpenChange(false);
              router.refresh();
            }}
          />
        ) : null}

        {view.kind === "result" ? (
          <ImportResultList results={view.results} onDone={() => handleOpenChange(false)} />
        ) : null}
      </Dialog>
    </>
  );
}
