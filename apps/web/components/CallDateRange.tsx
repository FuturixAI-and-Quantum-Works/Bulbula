"use client";

import { useEffect, useState } from "react";
import { Field, Input, Row, Select, Stack } from "@voxai/ui";
import { callRanges, type CallRange } from "../lib/date-range";
import { useCallFilters } from "./use-call-filters";

/**
 * The date range in the call log's filters: a preset, or two dates of the user's own.
 *
 * Writes the address like every other filter on the page, so a range is linkable and
 * the back button steps through it. A preset and typed dates cannot both apply, so
 * choosing either one clears the other and the address never holds a pair that disagree.
 *
 * A labelled select rather than a row of segments, because it lives in the filters panel
 * now, where five segments would not fit a phone's width.
 */

const RANGE_LABELS = {
  today: "Today",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
} as const satisfies Record<CallRange, string>;

type RangeChoice = "any" | "custom" | CallRange;

const RANGE_OPTIONS = [
  { value: "any", label: "Any time" },
  ...callRanges.map((range) => ({ value: range, label: RANGE_LABELS[range] })),
  { value: "custom", label: "Between dates" },
] as const satisfies readonly { value: RangeChoice; label: string }[];

function isRangeChoice(value: string): value is RangeChoice {
  return RANGE_OPTIONS.some((option) => option.value === value);
}

function isRange(value: string | null): value is CallRange {
  return callRanges.some((range) => range === value);
}

export type CallDateRangeProps = {
  /** Whether any filter is set. When none is, custom dates close: "Clear filters" resets it. */
  hasFilters: boolean;
};

export function CallDateRange({ hasFilters }: CallDateRangeProps) {
  const { searchParams, update } = useCallFilters();

  const rangeParam = searchParams.get("range");
  const hasCustomDates = searchParams.has("from") || searchParams.has("to");
  // Custom is a mode the user can be in before any date is typed, so the choice is
  // local state beside what the address says.
  const [customChosen, setCustomChosen] = useState(false);
  useEffect(() => {
    if (!hasFilters) setCustomChosen(false);
  }, [hasFilters]);
  const customOpen = hasCustomDates || customChosen;

  const rangeChoice: RangeChoice = customOpen ? "custom" : isRange(rangeParam) ? rangeParam : "any";

  return (
    <Stack gap="sm">
      <Field label="When">
        {(control) => (
          <Select
            {...control}
            size="md"
            value={rangeChoice}
            onChange={(event) => {
              const choice = event.currentTarget.value;
              if (!isRangeChoice(choice)) return;
              if (choice === "custom") {
                setCustomChosen(true);
                // Typed dates replace the preset, and are left for the user to enter.
                if (rangeParam !== null) update({ range: "" });
                return;
              }
              setCustomChosen(false);
              update({ range: choice === "any" ? "" : choice, from: "", to: "" });
            }}
          >
            {RANGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        )}
      </Field>

      {customOpen ? (
        <Row gap="sm" wrap={false}>
          <Input
            aria-label="From date"
            type="date"
            size="md"
            value={searchParams.get("from") ?? ""}
            onChange={(event) => update({ from: event.currentTarget.value, range: "" })}
            wrapperClassName="flex-1"
          />
          <Input
            aria-label="To date"
            type="date"
            size="md"
            value={searchParams.get("to") ?? ""}
            onChange={(event) => update({ to: event.currentTarget.value, range: "" })}
            wrapperClassName="flex-1"
          />
        </Row>
      ) : null}
    </Stack>
  );
}
