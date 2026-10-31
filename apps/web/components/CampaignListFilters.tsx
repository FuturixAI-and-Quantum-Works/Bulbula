"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useTransition } from "react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import {
  Box,
  Button,
  Form,
  Icon,
  Input,
  Label,
  Row,
  SegmentedControl,
  Select,
} from "@voxai/ui";
import { campaignStatuses, type CampaignStatus } from "@voxai/core";
import { campaignStatusPresentation } from "../lib/campaign-status";
import { campaignSortLabels, campaignSorts } from "../lib/campaign-query";
import type { CampaignStatusCounts } from "../lib/queries/campaigns-overview";

/**
 * Search, state tabs and sort above the campaign list.
 *
 * The address bar is the state. Every control writes its value to the query string and
 * the server page re-queries, so a filtered view can be shared, the back button steps
 * through changes, and no client copy of the rows can disagree with what the server
 * returned. Same approach as `CallFilterBar`.
 *
 * The state tabs carry their counts, so "Paused 1" says whether pressing it is worth a
 * round trip. The counts are the workspace's, not the current search's: they say what
 * exists, and the table says what matched.
 */

type Key = "q" | "status" | "sort";

/** The value of the "all" tab. Not a status, so it cannot collide with one. */
const ALL = "all";

type StatusTab = CampaignStatus | typeof ALL;

/** The tabs read in the order a campaign moves through its life, not alphabetically. */
const tabOrder = [
  "running",
  "scheduled",
  "paused",
  "draft",
  "completed",
  "aborted",
] as const satisfies readonly CampaignStatus[];

export type CampaignListFiltersProps = {
  counts: CampaignStatusCounts;
  /** Whether any filter is set, which decides if "Clear" is offered. */
  hasFilters: boolean;
};

export function CampaignListFilters({ counts, hasFilters }: CampaignListFiltersProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const apply = useCallback(
    (key: Key, value: string) => {
      const next = new URLSearchParams(searchParams.toString());
      if (value === "") next.delete(key);
      else next.set(key, value);

      const query = next.toString();
      startTransition(() => {
        router.push(query === "" ? "/campaigns" : `/campaigns?${query}`, { scroll: false });
      });
    },
    [router, searchParams],
  );

  const currentStatus = searchParams.get("status");
  const selected: StatusTab = campaignStatuses.find((status) => status === currentStatus) ?? ALL;

  const tabs = [
    { value: ALL, label: `All ${counts.all}` },
    ...tabOrder.map((status) => ({
      value: status,
      label: `${campaignStatusPresentation[status].label} ${counts[status]}`,
    })),
  ] satisfies readonly { value: StatusTab; label: string }[];

  return (
    // A form, so Enter submits the search.
    <Form
      role="search"
      aria-label="Filter campaigns"
      aria-busy={isPending || undefined}
      className={isPending ? "opacity-70 transition-opacity duration-fast" : ""}
      onSubmit={(event) => {
        apply("q", (new FormData(event.currentTarget).get("q")?.toString() ?? "").trim());
      }}
    >
      {/*
        Search, tabs and sort share a line at desktop width. The search and the sort are
        sized to leave room for the seven tabs; narrower, the row wraps and the sort goes
        right on its own line.
      */}
      <Row gap="md" align="center" wrap>
        <Box className="grow basis-48 max-w-72">
          <Input
            name="q"
            type="search"
            aria-label="Search campaigns"
            placeholder="Campaign name"
            defaultValue={searchParams.get("q") ?? ""}
            startAdornment={<Icon icon={Search01Icon} />}
            onBlur={(event) => {
              const value = event.currentTarget.value.trim();
              if (value !== (searchParams.get("q") ?? "")) apply("q", value);
            }}
          />
        </Box>

        {/* Seven tabs are wider than a phone, so the row scrolls inside its own box. */}
        <Box className="max-w-full overflow-x-auto">
          <SegmentedControl<StatusTab>
            label="Status"
            options={tabs}
            value={selected}
            onChange={(value) => apply("status", value === ALL ? "" : value)}
          />
        </Box>

        <Row gap="sm" align="center" className="ms-auto">
          <Label htmlFor="campaign-sort">Sort</Label>
          <Select
            id="campaign-sort"
            name="sort"
            wrapperClassName="w-36"
            value={searchParams.get("sort") ?? "newest"}
            onChange={(event) =>
              apply("sort", event.currentTarget.value === "newest" ? "" : event.currentTarget.value)
            }
          >
            {campaignSorts.map((sort) => (
              <option key={sort} value={sort}>
                {campaignSortLabels[sort]}
              </option>
            ))}
          </Select>
        </Row>

        {hasFilters ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => startTransition(() => router.push("/campaigns", { scroll: false }))}
          >
            Clear filters
          </Button>
        ) : null}
      </Row>
    </Form>
  );
}
