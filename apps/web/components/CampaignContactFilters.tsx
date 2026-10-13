"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useTransition } from "react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { Button, Icon, Input, Label, Row, Select, Stack } from "@voxai/ui";
import { contactStatuses, type CampaignProgress, type ContactStatus } from "@voxai/core";
import { contactStatusPresentation } from "../lib/campaign-status";

/**
 * Search and state filter above a campaign's contact table.
 *
 * The address bar is the state, as in `CampaignListFilters`. A change drops `page`:
 * page 4 of the unfiltered list means nothing in a result set of nine rows.
 */

type Key = "q" | "state";

/** Which count in the progress figures belongs to which contact state. */
function countFor(progress: CampaignProgress, state: ContactStatus): number {
  return progress[state];
}

export type CampaignContactFiltersProps = {
  progress: CampaignProgress;
  hasFilters: boolean;
};

export function CampaignContactFilters({ progress, hasFilters }: CampaignContactFiltersProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const go = useCallback(
    (next: URLSearchParams) => {
      next.delete("page");
      const query = next.toString();
      startTransition(() => {
        router.push(query === "" ? pathname : `${pathname}?${query}`, { scroll: false });
      });
    },
    [pathname, router],
  );

  const apply = useCallback(
    (key: Key, value: string) => {
      const next = new URLSearchParams(searchParams.toString());
      if (value === "") next.delete(key);
      else next.set(key, value);
      go(next);
    },
    [go, searchParams],
  );

  return (
    <form
      method="get"
      action={pathname}
      aria-label="Filter contacts"
      aria-busy={isPending || undefined}
      className={isPending ? "opacity-70 transition-opacity duration-fast" : ""}
    >
      <Row gap="md" align="end" wrap>
        <Stack gap="xs" className="min-w-0 grow basis-56">
          <Label htmlFor="contact-search">Search</Label>
          <Input
            id="contact-search"
            name="q"
            type="search"
            placeholder="Number or name"
            defaultValue={searchParams.get("q") ?? ""}
            startAdornment={<Icon icon={Search01Icon} />}
            onBlur={(event) => {
              const value = event.currentTarget.value.trim();
              if (value !== (searchParams.get("q") ?? "")) apply("q", value);
            }}
          />
        </Stack>

        <Stack gap="xs" className="min-w-0 basis-48">
          <Label htmlFor="contact-state">State</Label>
          <Select
            id="contact-state"
            name="state"
            value={searchParams.get("state") ?? ""}
            onChange={(event) => apply("state", event.currentTarget.value)}
          >
            <option value="">All contacts ({progress.total.toLocaleString("en-US")})</option>
            {contactStatuses.map((state) => (
              <option key={state} value={state}>
                {contactStatusPresentation[state].label} (
                {countFor(progress, state).toLocaleString("en-US")})
              </option>
            ))}
          </Select>
        </Stack>

        {hasFilters ? (
          <Button type="button" variant="ghost" onClick={() => go(new URLSearchParams())}>
            Clear filters
          </Button>
        ) : null}
      </Row>
    </form>
  );
}
