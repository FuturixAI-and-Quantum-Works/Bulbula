"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ButtonLink, Form, Input, Label, Row, Stack } from "@voxai/ui";
import { RANGE_PRESETS, type RangePresetId } from "../../../lib/analytics-range";

/**
 * The range controls: three presets and a custom window.
 *
 * Everything lives in the address (`?range=7d` or `?from=...&to=...`), so the server
 * re-queries and every panel follows, and a view can be bookmarked or shared. The
 * presets are plain links, so they work without JavaScript and open in a new tab. The
 * custom form is the only part that needs the client, to turn two dates into a URL.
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
    <Row gap="md" align="end" wrap>
      <Row gap="xs" align="center" wrap={false} role="group" aria-label="Date range presets">
        {RANGE_PRESETS.map((option) => (
          <ButtonLink
            key={option.id}
            as={Link}
            href={`/analytics?range=${option.id}`}
            size="sm"
            variant={preset === option.id ? "primary" : "secondary"}
            aria-current={preset === option.id ? "true" : undefined}
          >
            {option.label}
          </ButtonLink>
        ))}
      </Row>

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
        <Button type="submit" size="sm" variant={preset === null ? "primary" : "secondary"}>
          Apply
        </Button>
      </Form>
    </Row>
  );
}
