"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Form, Input, Label, Row, SegmentedControl, Stack } from "@voxai/ui";
import { RANGE_PRESETS, type RangePresetId } from "../../../lib/analytics-range";

/**
 * The range controls: three presets and a custom window.
 *
 * Everything lives in the address (`?range=7d` or `?from=...&to=...`), so the server
 * re-queries and every panel follows, and a view can be bookmarked or shared. Both
 * controls turn their choice into that URL, which is why this is a client component.
 */
export function RangePicker({
  preset,
  fromDay,
  toDay,
}: {
  preset: RangePresetId | null;
  fromDay: string;
  toDay: string;
}) {
  const router = useRouter();
  const [from, setFrom] = useState(fromDay);
  const [to, setTo] = useState(toDay);

  return (
    <Row gap="lg" align="end" justify="end" wrap>
      <SegmentedControl<RangePresetId | "custom">
        label="Date range presets"
        options={RANGE_PRESETS.map((option) => ({ value: option.id, label: option.label }))}
        // A custom window matches no preset, so nothing is pressed.
        value={preset ?? "custom"}
        onChange={(value) => {
          if (value !== "custom") router.push(`/analytics?range=${value}`);
        }}
      />

      <Form
        aria-label="Custom date range"
        className="flex-row items-end gap-2"
        onSubmit={() => {
          if (from === "" || to === "") return;
          router.push(`/analytics?from=${from}&to=${to}`);
        }}
      >
        <Stack gap="xs">
          <Label htmlFor="analytics-from">From</Label>
          <Input
            id="analytics-from"
            type="date"
            size="sm"
            value={from}
            max={to === "" ? undefined : to}
            onChange={(event) => setFrom(event.currentTarget.value)}
          />
        </Stack>
        <Stack gap="xs">
          <Label htmlFor="analytics-to">To</Label>
          <Input
            id="analytics-to"
            type="date"
            size="sm"
            value={to}
            min={from === "" ? undefined : from}
            onChange={(event) => setTo(event.currentTarget.value)}
          />
        </Stack>
        <Button type="submit" size="sm" variant="secondary">
          Apply
        </Button>
      </Form>
    </Row>
  );
}
