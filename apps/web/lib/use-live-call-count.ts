"use client";

import { useEffect, useState } from "react";
import { onLiveCallsChanged } from "./live-call-signal";
import { liveCallsSchema } from "./shell-search-schema";

/**
 * The number of calls connected right now, kept current for the sidebar.
 *
 * Starts from the count the server rendered, then asks `/api/shell/live-calls` on a
 * timer. Polling rather than a push channel for the reason `AutoRefresh` gives: one
 * integer every few seconds does not justify a second connection to run and secure. It
 * skips ticks while the tab is hidden, so a dashboard left open overnight does not
 * query the database until morning, and asks once on return so the count is never
 * stale on arrival.
 *
 * A failed request leaves the last count in place. A wrong "0 live" after a network
 * blip is worse than a number a few seconds old.
 */

/** Gap between checks, in milliseconds. Matches the live pages' own refresh. */
const POLL_INTERVAL_MS = 10_000;

/** The second look after a call in this tab ends, once the engine has recorded the end. */
const SETTLE_DELAY_MS = 1500;

export function useLiveCallCount(initial: number): number {
  const [count, setCount] = useState(initial);

  // A new server value (the workspace changed and the layout rendered again) replaces
  // whatever the poll last saw.
  useEffect(() => {
    setCount(initial);
  }, [initial]);

  useEffect(() => {
    let controller: AbortController | null = null;

    async function refresh(): Promise<void> {
      if (document.visibilityState !== "visible") return;
      // One request in flight: a slow answer must not land after a newer one.
      controller?.abort();
      const current = new AbortController();
      controller = current;
      try {
        const response = await fetch("/api/shell/live-calls", {
          signal: current.signal,
          cache: "no-store",
        });
        if (!response.ok) return;
        // Parsed, not trusted: an expired session redirects to the sign-in page and
        // answers 200 with HTML, which is not JSON and not a count.
        const body = liveCallsSchema.safeParse(await response.json());
        if (body.success) setCount(body.data.count);
      } catch {
        // Aborted by a newer request, or the network or an HTML answer failed. The
        // count on screen stays, which is the right outcome in each case.
      }
    }

    const timer = setInterval(() => void refresh(), POLL_INTERVAL_MS);
    const handleVisibility = () => void refresh();
    document.addEventListener("visibilitychange", handleVisibility);

    // A call in this tab started or ended: ask now, and once more shortly after, since
    // the engine writes the call's end a moment after the browser hangs up.
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const stopListening = onLiveCallsChanged(() => {
      void refresh();
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => void refresh(), SETTLE_DELAY_MS);
    });

    return () => {
      clearInterval(timer);
      clearTimeout(settleTimer);
      stopListening();
      document.removeEventListener("visibilitychange", handleVisibility);
      controller?.abort();
    };
  }, []);

  return count;
}
