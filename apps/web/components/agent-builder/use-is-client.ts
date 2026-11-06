import { useSyncExternalStore } from "react";

function subscribeToNothing(): () => void {
  return () => {};
}

/**
 * False while rendering on the server and during hydration, true after.
 *
 * A saved-at time renders in the viewer's locale and timezone, which the server does not
 * know, so it shows only once the page is on the client instead of mismatching.
 */
export function useIsClient(): boolean {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
}

/** A moment as the viewer reads it, such as "6 Nov, 14:05". */
export function formatSavedAt(moment: Date): string {
  return moment.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
