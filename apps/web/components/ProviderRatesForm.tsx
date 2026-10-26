"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { rateKindUnits, type ProviderRate, type RateKind } from "@voxai/core";
import {
  Button,
  Callout,
  Field,
  Form,
  Input,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  toast,
} from "@voxai/ui";
import { saveRates } from "../app/(dashboard)/settings/costs/actions";

/**
 * What the workspace pays each provider, per unit, so calls can be priced.
 *
 * One row per provider and kind of usage, each with its unit spelled out, since a rate is
 * meaningless without one: per minute of audio, per million tokens, per thousand
 * characters, per minute of call. A rate left empty is not applied, and a call using that
 * provider is shown with its usage and an incomplete cost rather than as free.
 */

export type RateRow = {
  readonly provider: string;
  readonly providerName: string;
  readonly kind: RateKind;
};

export type ProviderRatesFormProps = {
  rows: readonly RateRow[];
  rates: readonly ProviderRate[];
  currency: string;
  currencies: readonly string[];
};

const KIND_LABELS = {
  stt: "Speech to text",
  llm_input: "Language model, input",
  llm_output: "Language model, output",
  tts: "Voice",
  telephony: "Phone line",
} satisfies Record<RateKind, string>;

/** A row's key, for the amounts held while editing. */
function rowKey(row: { readonly provider: string; readonly kind: RateKind }): string {
  return `${row.provider}:${row.kind}`;
}

export function ProviderRatesForm({ rows, rates, currency, currencies }: ProviderRatesFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [chosenCurrency, setChosenCurrency] = useState(currency);
  const [amounts, setAmounts] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(rates.map((rate) => [rowKey(rate), String(rate.amount)])),
  );
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(): void {
    setError(null);
    const filled = rows.flatMap((row): ProviderRate[] => {
      const text = (amounts[rowKey(row)] ?? "").trim();
      if (text === "") return [];
      return [{ provider: row.provider, kind: row.kind, amount: Number(text) }];
    });
    if (filled.some((rate) => !Number.isFinite(rate.amount) || rate.amount < 0)) {
      setError("A rate must be a number of zero or more.");
      return;
    }
    startTransition(async () => {
      const result = await saveRates({ currency: chosenCurrency, rates: filled });
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      toast.success("Rates saved", { description: "Call and campaign costs use them now." });
      router.refresh();
    });
  }

  return (
    <Form onSubmit={handleSubmit}>
      <Field label="Currency" hint="The currency every rate below is in." className="max-w-48">
        {(control) => (
          <Select
            {...control}
            value={chosenCurrency}
            onChange={(event) => setChosenCurrency(event.target.value)}
          >
            {currencies.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Table caption="Rates per provider">
        <TableHead>
          <TableRow>
            <TableHeaderCell>Provider</TableHeaderCell>
            <TableHeaderCell>For</TableHeaderCell>
            <TableHeaderCell>Rate</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={rowKey(row)}>
              <TableCell>
                <Text size="sm" weight="medium">
                  {row.providerName}
                </Text>
              </TableCell>
              <TableCell>
                <Text size="sm">{KIND_LABELS[row.kind]}</Text>
              </TableCell>
              <TableCell>
                {/* The row's provider and kind are its name; the table header says what it is. */}
                <Input
                  aria-label={`${row.providerName}, ${KIND_LABELS[row.kind]}, ${chosenCurrency} ${rateKindUnits[row.kind]}`}
                  type="number"
                  min={0}
                  step="any"
                  placeholder="Not set"
                  wrapperClassName="max-w-40"
                  value={amounts[rowKey(row)] ?? ""}
                  onChange={(event) => setAmounts({ ...amounts, [rowKey(row)]: event.target.value })}
                />
                <Text size="xs" tone="muted">
                  {chosenCurrency} {rateKindUnits[row.kind]}
                </Text>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      {error === null ? null : (
        <Callout tone="danger" title="The rates were not saved" live>
          {error}
        </Callout>
      )}

      <Button type="submit" variant="primary" loading={isPending}>
        Save rates
      </Button>
    </Form>
  );
}
