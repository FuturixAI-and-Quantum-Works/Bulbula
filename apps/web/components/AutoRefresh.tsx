"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Re-runs the surrounding server component on a timer, so a page of live figures
 * stays live without a websocket.
 *
 * Polling rather than a push channel because the readers (Overview, and the call list
 * and call detail while a call is live) show a few rows, and `router.refresh()`
 * re-renders on the server while keeping client state, scroll position and focus. A push channel would be a second
 * connection to run and secure for a few seconds' better freshness.
 *
 * It skips ticks while the tab is hidden: nobody is looking, and a dashboard left
 * open overnight should not query the database every ten seconds until morning.
 * It refreshes once on return, so the figures are never stale on arrival.
 */

/** Default gap between refreshes, in milliseconds. */
const DEFAULT_INTERVAL_MS = 10_000;

export type AutoRefreshProps = {
  /** Gap between refreshes, in milliseconds. */
  intervalMs?: number;
};

export function AutoRefresh({ intervalMs = DEFAULT_INTERVAL_MS }: AutoRefreshProps) {
  const router = useRouter();

  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };

    const timer = setInterval(refreshIfVisible, intervalMs);
    document.addEventListener("visibilitychange", refreshIfVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [router, intervalMs]);

  return null;
}
