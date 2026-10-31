"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { Box, Button, Form, Icon, Input, Row } from "@voxai/ui";

/**
 * A search box above a list that the server filters.
 *
 * The address bar is the state, as it is for the campaign list: the value goes to `?q=`
 * and the server page re-queries, so a search can be shared and the back button steps
 * through it. A form, so Enter submits.
 */

export type ListSearchProps = {
  /** Names the search for assistive technology: "Search contact lists". */
  label: string;
  placeholder: string;
  /** Whether a search is set, which decides if the clear button is offered. */
  hasFilters: boolean;
  /** The clear button's text: "Clear search". */
  clearLabel: string;
};

export function ListSearch({ label, placeholder, hasFilters, clearLabel }: ListSearchProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  function search(value: string): void {
    const trimmed = value.trim();
    if (trimmed === (searchParams.get("q") ?? "")) return;
    startTransition(() => {
      router.push(trimmed === "" ? pathname : `${pathname}?q=${encodeURIComponent(trimmed)}`, {
        scroll: false,
      });
    });
  }

  return (
    <Form
      role="search"
      aria-label={label}
      aria-busy={isPending || undefined}
      className={isPending ? "opacity-70 transition-opacity duration-fast" : ""}
      onSubmit={(event) => {
        search(new FormData(event.currentTarget).get("q")?.toString() ?? "");
      }}
    >
      <Row gap="md" align="center" wrap>
        <Box className="grow basis-56 max-w-80">
          <Input
            name="q"
            type="search"
            aria-label={label}
            placeholder={placeholder}
            defaultValue={searchParams.get("q") ?? ""}
            startAdornment={<Icon icon={Search01Icon} />}
            onBlur={(event) => search(event.currentTarget.value)}
          />
        </Box>
        {hasFilters ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => startTransition(() => router.push(pathname, { scroll: false }))}
          >
            {clearLabel}
          </Button>
        ) : null}
      </Row>
    </Form>
  );
}
