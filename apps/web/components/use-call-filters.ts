"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useTransition } from "react";

/**
 * The call log's filters, read from and written to the address.
 *
 * Shared by the controls that sit in different parts of the page (the date range beside
 * the quick views, the search and selects beneath them), so every one of them changes the
 * same URL the same way. Nothing here holds the filtered rows: a filtered view is
 * linkable, the back button steps through filter changes, and the server re-queries.
 */

/**
 * Filter keys, so a change can clear the cursor without naming every parameter.
 *
 * `cursor` is deliberately absent and deliberately dropped on every change. A cursor
 * is a position in one particular result set: keep it across a filter change and the
 * new query resumes from a row that is no longer in it, which shows an empty page for
 * a filter that matches hundreds of calls.
 */
export const FILTER_KEYS = [
  "status",
  "direction",
  "agentId",
  "range",
  "from",
  "to",
  "search",
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

export function useCallFilters() {
  const router = useRouter();
  const searchParams = useSearchParams();
  /**
   * `useTransition` so the controls stay interactive while the server re-queries.
   * Without it a select is frozen from the click until the new rows arrive, which on
   * a slow query reads as the control being broken.
   */
  const [isPending, startTransition] = useTransition();

  const update = useCallback(
    (patch: Partial<Record<FilterKey, string>>) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (value === "") {
          next.delete(key);
        } else {
          next.set(key, value);
        }
      }
      // Always dropped. See the note on `FILTER_KEYS`.
      next.delete("cursor");

      const query = next.toString();
      startTransition(() => {
        // `scroll: false` so changing a filter does not throw the user back to the
        // top of the page. They are looking at the controls, which are already at
        // the top, and a jump on every keystroke of a search is disorienting.
        router.push(query === "" ? "/calls" : `/calls?${query}`, { scroll: false });
      });
    },
    [router, searchParams],
  );

  const clear = useCallback(() => {
    startTransition(() => {
      router.push("/calls", { scroll: false });
    });
  }, [router]);

  return { searchParams, update, clear, isPending };
}
