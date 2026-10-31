"use client";

import { useEffect, useState, useTransition } from "react";
import { AlertCircleIcon, TelephoneIcon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  Divider,
  EmptyState,
  Icon,
  Row,
  Stack,
  Text,
  type BadgeTone,
} from "@voxai/ui";
import { importNumbers, listCarrierNumbers } from "../app/(dashboard)/numbers/actions";
import { formatPhoneNumber } from "../lib/format";
import type { ImportableCarrier, ImportCandidate, ImportOutcome } from "../lib/number-routing";
import { AnsweredByField } from "./AnsweredByField";

type Load =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "ok"; readonly numbers: readonly ImportCandidate[] };

const ROUTE = {
  engine: { tone: "success", text: "Points at Bulbula" },
  elsewhere: { tone: "warning", text: "Points elsewhere" },
  none: { tone: "neutral", text: "Not set up" },
  trunk: { tone: "warning", text: "On a SIP trunk" },
} satisfies Record<ImportCandidate["route"], { tone: BadgeTone; text: string }>;

const UNAVAILABLE = {
  in_this_workspace: "Already added",
  in_another_workspace: "Used by another workspace",
} satisfies Record<Exclude<ImportCandidate["availability"], "available">, string>;

export type CarrierNumberListProps = {
  carrier: ImportableCarrier;
  agents: readonly { readonly id: string; readonly name: string }[];
  onDone: (results: readonly ImportOutcome[]) => void;
};

/**
 * The numbers on a carrier account that Bulbula can read, as a checklist to import from.
 *
 * Lives inline in the "Connect a carrier number" section, so it keeps its own loading,
 * error and empty states rather than borrowing a dialog's.
 */
export function CarrierNumberList({ carrier, agents, onDone }: CarrierNumberListProps) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [agentId, setAgentId] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let current = true;
    setLoad({ status: "loading" });
    void listCarrierNumbers({ provider: carrier.id }).then((result) => {
      if (current) setLoad(result);
    });
    return () => {
      current = false;
    };
  }, [carrier.id, attempt]);

  if (load.status === "loading") {
    return (
      <EmptyState
        compact
        variant="processing"
        title={`Reading your ${carrier.name} numbers`}
        description="This takes a few seconds."
      />
    );
  }

  if (load.status === "error") {
    return (
      <EmptyState
        compact
        variant="error"
        icon={<Icon icon={AlertCircleIcon} size="lg" />}
        title={`Couldn't read your ${carrier.name} numbers`}
        description={load.message}
        action={
          <Button variant="secondary" onClick={() => setAttempt((count) => count + 1)}>
            Retry
          </Button>
        }
      />
    );
  }

  if (load.numbers.length === 0) {
    return (
      <EmptyState
        compact
        icon={<Icon icon={TelephoneIcon} size="lg" />}
        title={`No numbers on this ${carrier.name} account`}
        description={`Buy one in the ${carrier.name} console, then come back and import it. Bulbula doesn't buy numbers.`}
        action={
          <Button variant="secondary" onClick={() => setAttempt((count) => count + 1)}>
            Check again
          </Button>
        }
      />
    );
  }

  const { numbers } = load;
  const selectable = numbers.filter((number) => number.availability === "available");
  const allSelected =
    selectable.length > 0 && selectable.every((n) => selected.has(n.providerNumberId));
  const count = selected.size;

  function toggle(id: string, on: boolean): void {
    setSelected((previous) => {
      const next = new Set(previous);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function submit(): void {
    setFailure(null);
    startTransition(async () => {
      const result = await importNumbers({
        provider: carrier.id,
        providerNumberIds: [...selected],
        agentId,
      });
      if (result.status === "error") {
        setFailure(result.message);
        return;
      }
      setSelected(new Set());
      onDone(result.results);
    });
  }

  return (
    <Stack gap="lg">
      <Stack gap="xs">
        <Row justify="between" gap="md">
          <Text size="sm" weight="medium">
            Choose from your {carrier.name} account
          </Text>
          {selectable.length > 1 ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setSelected(
                  allSelected
                    ? new Set()
                    : new Set(selectable.map((number) => number.providerNumberId)),
                )
              }
            >
              {allSelected ? "Clear selection" : "Select all"}
            </Button>
          ) : null}
        </Row>
        <Text size="xs" tone="subtle">
          Numbers already added, or in use in another workspace, can't be picked.
        </Text>
      </Stack>

      <Card padding="md">
        <Stack
          as="ul"
          gap="md"
          className="list-none m-0 p-0"
          aria-label={`Numbers on your ${carrier.name} account`}
        >
          {numbers.map((number, index) => {
            const formatted = formatPhoneNumber(number.e164) ?? number.e164;
            const isAvailable = number.availability === "available";
            return (
              <Stack as="li" key={number.providerNumberId} gap="md">
                {index === 0 ? null : <Divider subtle />}
                <Row gap="md" wrap={false}>
                  <Checkbox
                    size="sm"
                    labelHidden
                    label={`Select ${formatted}`}
                    disabled={!isAvailable}
                    checked={selected.has(number.providerNumberId)}
                    onChange={(event) => toggle(number.providerNumberId, event.target.checked)}
                  />
                  <Stack gap="none" grow>
                    <Text size="sm" mono tone={isAvailable ? "default" : "subtle"}>
                      {formatted}
                    </Text>
                    {number.label === null ? null : (
                      <Text size="xs" tone="subtle">
                        {number.label}
                      </Text>
                    )}
                  </Stack>
                  {number.availability === "available" ? (
                    <Badge tone={ROUTE[number.route].tone}>{ROUTE[number.route].text}</Badge>
                  ) : (
                    <Text size="xs" tone="subtle">
                      {UNAVAILABLE[number.availability]}
                    </Text>
                  )}
                </Row>
              </Stack>
            );
          })}
        </Stack>
      </Card>

      <AnsweredByField
        agents={agents}
        value={agentId}
        onChange={setAgentId}
        hint="Optional. Applies to every number you pick, and you can change it later."
      />

      <Text size="xs" tone="muted">
        {carrier.id === "twilio"
          ? "Bulbula points each number you import at this install. This replaces the number's current voice application in Twilio."
          : `Bulbula points each number you import at this install through your ${carrier.name} account.`}
      </Text>

      {failure === null ? null : (
        <Callout tone="danger" title="Couldn't import" live>
          {failure}
        </Callout>
      )}

      <Row>
        <Button variant="primary" loading={isPending} disabled={count === 0} onClick={submit}>
          {count === 0
            ? "Import numbers"
            : count === 1
              ? "Import 1 number"
              : `Import ${count} numbers`}
        </Button>
      </Row>
    </Stack>
  );
}
