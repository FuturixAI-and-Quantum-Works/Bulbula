"use client";

import { useEffect, useState, useTransition } from "react";
import { AlertCircleIcon, TelephoneIcon } from "@hugeicons/core-free-icons";
import {
  Button,
  Callout,
  Card,
  Checkbox,
  EmptyState,
  Icon,
  Row,
  Stack,
  Status,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  type StatusTone,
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
} satisfies Record<ImportCandidate["route"], { tone: StatusTone; text: string }>;

const UNAVAILABLE = {
  in_this_workspace: "Already added",
  in_another_workspace: "Used by another workspace",
} satisfies Record<Exclude<ImportCandidate["availability"], "available">, string>;

export type CarrierNumberListProps = {
  carrier: ImportableCarrier;
  agents: readonly { readonly id: string; readonly name: string }[];
  onBack: (() => void) | undefined;
  onClose: () => void;
  onDone: (results: readonly ImportOutcome[]) => void;
};

export function CarrierNumberList({
  carrier,
  agents,
  onBack,
  onClose,
  onDone,
}: CarrierNumberListProps) {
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

  const backButton =
    onBack === undefined ? null : (
      <Button variant="ghost" onClick={onBack} disabled={isPending}>
        Back
      </Button>
    );

  if (load.status === "loading") {
    return (
      <Stack gap="lg">
        <EmptyState
          compact
          variant="processing"
          title={`Reading your ${carrier.name} numbers`}
          description="This takes a few seconds."
        />
        <Row justify="end">{backButton}</Row>
      </Stack>
    );
  }

  if (load.status === "error") {
    return (
      <Stack gap="lg">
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
        <Row justify="end" gap="sm">
          {backButton}
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </Row>
      </Stack>
    );
  }

  if (load.numbers.length === 0) {
    return (
      <Stack gap="lg">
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
        <Row justify="end" gap="sm">
          {backButton}
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </Row>
      </Stack>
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
      onDone(result.results);
    });
  }

  return (
    <Stack gap="lg">
      <Card padding="none" className="overflow-hidden">
        <Table caption={`Numbers on your ${carrier.name} account`} stickyHeader>
          <TableHead>
            <TableRow>
              <TableHeaderCell>
                <Checkbox
                  size="sm"
                  labelHidden
                  label="Select all available numbers"
                  disabled={selectable.length === 0}
                  checked={allSelected}
                  indeterminate={count > 0 && !allSelected}
                  onChange={(event) =>
                    setSelected(
                      event.target.checked
                        ? new Set(selectable.map((number) => number.providerNumberId))
                        : new Set(),
                    )
                  }
                />
              </TableHeaderCell>
              <TableHeaderCell>Number</TableHeaderCell>
              <TableHeaderCell>Where calls go today</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {numbers.map((number) => {
              const formatted = formatPhoneNumber(number.e164) ?? number.e164;
              const isAvailable = number.availability === "available";
              return (
                <TableRow key={number.providerNumberId}>
                  <TableCell>
                    <Checkbox
                      size="sm"
                      labelHidden
                      label={`Select ${formatted}`}
                      disabled={!isAvailable}
                      checked={selected.has(number.providerNumberId)}
                      onChange={(event) => toggle(number.providerNumberId, event.target.checked)}
                    />
                  </TableCell>
                  <TableCell nowrap>
                    <Stack gap="none">
                      <Text size="sm" mono tone={isAvailable ? "default" : "muted"}>
                        {formatted}
                      </Text>
                      {number.label === null ? null : (
                        <Text size="xs" tone="muted">
                          {number.label}
                        </Text>
                      )}
                    </Stack>
                  </TableCell>
                  <TableCell nowrap>
                    {number.availability === "available" ? (
                      <Status size="sm" tone={ROUTE[number.route].tone}>
                        {ROUTE[number.route].text}
                      </Status>
                    ) : (
                      <Text size="xs" tone="muted">
                        {UNAVAILABLE[number.availability]}
                      </Text>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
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
        <Callout tone="danger" title="Couldn't import">
          {failure}
        </Callout>
      )}

      <Row justify="end" gap="sm">
        {backButton}
        <Button variant="secondary" onClick={onClose} disabled={isPending}>
          Cancel
        </Button>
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
