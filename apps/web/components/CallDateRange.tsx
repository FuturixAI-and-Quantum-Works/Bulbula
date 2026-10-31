"use client";

import { useEffect, useState } from "react";
import { Input, Row, SegmentedControl } from "@voxai/ui";
import { callRanges, type CallRange } from "../lib/date-range";
import { useCallFilters } from "./use-call-filters";

/**
 * The date range above the call table: a preset, or two dates of the user's own.
 *
 * Writes the address like every other filter on the page, so a range is linkable and
 * the back button steps through it. A preset and typed dates cannot both apply, so
 * choosing either one clears the other and the address never holds a pair that disagree.
 */

const RANGE_LABELS = {
  today: "Today",
  "7d": "7 days",
  "30d": "30 days",
} as const satisfies Record<CallRange, string>;

type RangeChoice = "any" | "custom" | CallRange;

const RANGE_OPTIONS = [
  { value: "any", label: "Any time" },
  ...callRanges.map((range) => ({ value: range, label: RANGE_LABELS[range] })),
  { value: "custom", label: "Custom" },
] as const satisfies readonly { value: RangeChoice; label: string }[];

function isRange(value: string | null): value is CallRange {
  return callRanges.some((range) => range === value);
}

export type CallDateRangeProps = {
  /** Whether any filter is set. When none is, Custom closes: "Clear filters" resets it. */
  hasFilters: boolean;
};

export function CallDateRange({ hasFilters }: CallDateRangeProps) {
  const { searchParams, update, isPending } = useCallFilters();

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
    <Row
      gap="sm"
      aria-busy={isPending || undefined}
      className={isPending ? "opacity-70 transition-opacity duration-fast" : ""}
    >
      {customOpen ? (
        <Row gap="sm" wrap={false}>
          <Input
            aria-label="From date"
            type="date"
            size="sm"
            value={searchParams.get("from") ?? ""}
            onChange={(event) => update({ from: event.currentTarget.value, range: "" })}
          />
          <Input
            aria-label="To date"
            type="date"
            size="sm"
            value={searchParams.get("to") ?? ""}
            onChange={(event) => update({ to: event.currentTarget.value, range: "" })}
          />
        </Row>
      ) : null}

      <SegmentedControl
        label="Date range"
        options={RANGE_OPTIONS}
        value={rangeChoice}
        onChange={(choice) => {
          if (choice === "custom") {
            setCustomChosen(true);
            // A preset and typed dates cannot both apply, so opening Custom drops the
            // preset and leaves the dates for the user to enter.
            if (rangeParam !== null) update({ range: "" });
            return;
          }
          setCustomChosen(false);
          update({ range: choice === "any" ? "" : choice, from: "", to: "" });
        }}
      />
    </Row>
  );
}
