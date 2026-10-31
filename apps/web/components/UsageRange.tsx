"use client";

import { useRouter } from "next/navigation";
import { Row, SegmentedControl, Text } from "@voxai/ui";
import { RANGE_PRESETS, type RangePresetId } from "../lib/analytics-range";

/**
 * The window the Usage page is showing: the dates, and three presets to change them.
 *
 * The choice lives in the address (`?range=7d`), so the server re-queries and the view can
 * be shared. Changing it navigates rather than filtering in the browser, since every figure
 * on the page is summed in the database for that window.
 */

const OPTIONS = RANGE_PRESETS.map((preset) => ({
  value: preset.id,
  label: `${preset.days} days`,
}));

export type UsageRangeProps = {
  preset: RangePresetId;
  /** The first and last day shown, already formatted so server and browser agree. */
  dates: string;
};

export function UsageRange({ preset, dates }: UsageRangeProps) {
  const router = useRouter();
  return (
    <Row gap="md" align="center">
      <Text size="sm" tone="muted" mono>
        {dates}
      </Text>
      <SegmentedControl
        label="Range"
        options={OPTIONS}
        value={preset}
        onChange={(next) => router.push(`/settings/usage?range=${next}`)}
      />
    </Row>
  );
}
