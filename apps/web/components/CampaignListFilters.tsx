"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useTransition } from "react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { Button, Icon, Input, Label, Row, Select, Stack } from "@voxai/ui";
import { campaignStatuses } from "@voxai/core";
import { campaignStatusPresentation } from "../lib/campaign-status";
import { campaignSortLabels, campaignSorts } from "../lib/campaign-query";

/**
 * Search, status filter and sort above the campaign list.
 *
 * The address bar is the state. Every control writes its value to the query string and
 * the server page re-queries, so a filtered view can be shared, the back button steps
 * through changes, and no client copy of the rows can disagree with what the server
 * returned. Same approach as `CallFilterBar`.
 */

type Key = "q" | "status" | "sort";

export type CampaignListFiltersProps = {
  /** Whether any filter is set, which decides if "Clear" is offered. */
  hasFilters: boolean;
};

export function CampaignListFilters({ hasFilters }: CampaignListFiltersProps) {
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

  return (
    <Stack
      as="section"
      gap="md"
      aria-label="Filter campaigns"
      aria-busy={isPending || undefined}
      className={isPending ? "opacity-70 transition-opacity duration-fast" : ""}
    >
      {/* A form, so Enter submits the search and the page still works without JavaScript. */}
      <form method="get" action="/campaigns">
        <Row gap="md" align="end" wrap>
          <Stack gap="xs" className="min-w-0 grow basis-64">
            <Label htmlFor="campaign-search">Search</Label>
            <Input
              id="campaign-search"
              name="q"
              type="search"
              placeholder="Campaign name"
              defaultValue={searchParams.get("q") ?? ""}
              startAdornment={<Icon icon={Search01Icon} />}
              onBlur={(event) => {
                const value = event.currentTarget.value.trim();
                if (value !== (searchParams.get("q") ?? "")) apply("q", value);
              }}
            />
          </Stack>

          <Stack gap="xs" className="min-w-0 basis-44">
            <Label htmlFor="campaign-status">Status</Label>
            <Select
              id="campaign-status"
              name="status"
              value={searchParams.get("status") ?? ""}
              onChange={(event) => apply("status", event.currentTarget.value)}
            >
              <option value="">Any status</option>
              {campaignStatuses.map((status) => (
                <option key={status} value={status}>
                  {campaignStatusPresentation[status].label}
                </option>
              ))}
            </Select>
          </Stack>

          <Stack gap="xs" className="min-w-0 basis-44">
            <Label htmlFor="campaign-sort">Sort</Label>
            <Select
              id="campaign-sort"
              name="sort"
              value={searchParams.get("sort") ?? "newest"}
              onChange={(event) =>
                apply(
                  "sort",
                  event.currentTarget.value === "newest" ? "" : event.currentTarget.value,
                )
              }
            >
              {campaignSorts.map((sort) => (
                <option key={sort} value={sort}>
                  {campaignSortLabels[sort]}
                </option>
              ))}
            </Select>
          </Stack>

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
      </form>
    </Stack>
  );
}
