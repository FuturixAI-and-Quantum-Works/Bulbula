"use client";

import { useState, useTransition } from "react";
import { Button, Callout, Card, Field, Form, Input, Row, Stack, Text } from "@voxai/ui";
import { addNumberManually } from "../app/(dashboard)/numbers/actions";
import { formatPhoneNumber } from "../lib/format";
import type { ImportableCarrier } from "../lib/number-routing";
import { AnsweredByField } from "./AnsweredByField";
import { CarrierSetupInstructions } from "./CarrierSetupInstructions";

/** E.164: a plus, a non-zero country digit, then up to 14 more digits. */
const E164 = /^\+[1-9]\d{6,14}$/;

/** Drops the spaces, dashes and brackets people type, so "+91 22 4012 3456" validates. */
function normalise(raw: string): string {
  return raw.replace(/[\s\-().]/g, "");
}

export type ManualNumberFormProps = {
  carrier: ImportableCarrier;
  agents: readonly { readonly id: string; readonly name: string }[];
  onBack: (() => void) | undefined;
  onClose: () => void;
  onAdded: (formattedNumber: string) => void;
};

export function ManualNumberForm({
  carrier,
  agents,
  onBack,
  onClose,
  onAdded,
}: ManualNumberFormProps) {
  const [number, setNumber] = useState("");
  const [label, setLabel] = useState("");
  const [agentId, setAgentId] = useState<string | null>(null);
  const [numberError, setNumberError] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function submit(): void {
    setFailure(null);
    const e164 = normalise(number);
    if (!E164.test(e164)) {
      setNumberError("Enter the number with its country code, like +912240123456.");
      return;
    }
    setNumberError(undefined);

    startTransition(async () => {
      const trimmed = label.trim();
      const base = { provider: carrier.id, e164, agentId };
      const result = await addNumberManually(trimmed === "" ? base : { ...base, label: trimmed });
      if (result.status === "error") {
        setFailure(result.message);
        return;
      }
      onAdded(formatPhoneNumber(e164) ?? e164);
    });
  }

  return (
    <Form onSubmit={submit}>
      <Stack gap="sm">
        <Text size="sm" weight="medium">
          1. Set up {carrier.name}
        </Text>
        <Card variant="sunken" padding="md">
          <CarrierSetupInstructions carrier={carrier} />
        </Card>
      </Stack>

      <Stack gap="md">
        <Text size="sm" weight="medium">
          2. Tell Bulbula the number
        </Text>
        <Field label="Number" required error={numberError} hint="With its country code.">
          {(field) => (
            <Input
              {...field}
              type="tel"
              autoComplete="off"
              placeholder="+912240123456"
              value={number}
              onChange={(event) => setNumber(event.target.value)}
            />
          )}
        </Field>
        <Field label="Label" hint="Optional. A name to tell it apart in the list.">
          {(field) => (
            <Input
              {...field}
              placeholder="Mumbai desk"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
          )}
        </Field>
        <AnsweredByField
          agents={agents}
          value={agentId}
          onChange={setAgentId}
          hint="Optional. You can change it later."
        />
      </Stack>

      {failure === null ? null : (
        <Callout tone="danger" title="Couldn't add the number">
          {failure}
        </Callout>
      )}

      <Row justify="end" gap="sm">
        {onBack === undefined ? null : (
          <Button variant="ghost" onClick={onBack} disabled={isPending}>
            Back
          </Button>
        )}
        <Button variant="secondary" onClick={onClose} disabled={isPending}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={isPending}>
          Add number
        </Button>
      </Row>
    </Form>
  );
}
