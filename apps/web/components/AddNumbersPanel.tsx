"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, Heading, SegmentedControl, Stack, Text, toast } from "@voxai/ui";
import type { ImportableCarrier, ImportOutcome } from "../lib/number-routing";
import { CarrierNumberList } from "./CarrierNumberList";
import { ImportResultList } from "./ImportResultList";
import { ManualNumberForm } from "./ManualNumberForm";

/**
 * The "Connect a carrier number" section: pick a connected carrier, then either choose
 * from the numbers on its account or type one in, depending on whether the carrier lets
 * Bulbula read them.
 *
 * It sits on the page rather than in a dialog because the choice has three parts (which
 * carrier, which numbers, which agent) and the table above is the thing the user is
 * adding to. The header's action scrolls here.
 */

export type AddNumbersPanelProps = {
  carriers: readonly ImportableCarrier[];
  agents: readonly { readonly id: string; readonly name: string }[];
};

export function AddNumbersPanel({ carriers, agents }: AddNumbersPanelProps) {
  const router = useRouter();
  const [carrierId, setCarrierId] = useState(carriers[0]?.id ?? "");
  const [results, setResults] = useState<readonly ImportOutcome[] | null>(null);
  // Bumped after an import so the list is read again and shows the new numbers as added.
  const [round, setRound] = useState(0);

  const carrier = carriers.find((candidate) => candidate.id === carrierId) ?? carriers[0];
  if (carrier === undefined) return null;

  function finish(outcomes: readonly ImportOutcome[]): void {
    const imported = outcomes.filter((outcome) => outcome.outcome !== "skipped").length;
    if (imported > 0) {
      toast.success(imported === 1 ? "Imported 1 number." : `Imported ${imported} numbers.`);
    }
    setResults(outcomes);
    router.refresh();
  }

  return (
    <Card as="section" id="add" aria-labelledby="add-numbers-heading" padding="lg">
      <Stack gap="xl">
        <Stack gap="xs">
          <Heading level={2} size="md" id="add-numbers-heading">
            Connect a carrier number
          </Heading>
          <Text size="sm" tone="muted">
            Numbers stay on your carrier account. Bulbula never buys or releases them.
          </Text>
        </Stack>

        {carriers.length > 1 ? (
          <SegmentedControl
            label="Carrier"
            value={carrier.id}
            options={carriers.map((option) => ({ value: option.id, label: option.name }))}
            onChange={(next) => {
              setCarrierId(next);
              setResults(null);
            }}
          />
        ) : null}

        {results !== null ? (
          <ImportResultList
            results={results}
            onDone={() => {
              setResults(null);
              setRound((count) => count + 1);
            }}
          />
        ) : carrier.mode === "list" ? (
          <CarrierNumberList
            key={`${carrier.id}-${round}`}
            carrier={carrier}
            agents={agents}
            onDone={finish}
          />
        ) : (
          <ManualNumberForm
            key={carrier.id}
            carrier={carrier}
            agents={agents}
            onAdded={(formatted) => {
              toast.success(`Added ${formatted}.`);
              router.refresh();
            }}
          />
        )}
      </Stack>
    </Card>
  );
}
