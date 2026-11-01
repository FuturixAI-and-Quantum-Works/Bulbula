"use client";

import { useEffect, useRef } from "react";
import { toast } from "@voxai/ui";

/**
 * Tells the person how something they just did elsewhere ended, once, when the page opens.
 *
 * For a result that arrives with a page load, such as coming back from a provider's sign-in
 * page, where nothing on this page was clicked and so nothing can call `toast` from a
 * handler. It renders no element: the toast is the whole message.
 *
 * ## Once
 *
 * The outcome waits in a cookie that lives for a minute, so a reload within that minute would
 * show it again. `onShown` is a server action that deletes the cookie; it runs right after the
 * toast fires, which is the cookie equivalent of removing a query parameter with
 * `router.replace`. The ref keeps React's strict-mode remount in development from firing the
 * toast twice.
 *
 * It stays until dismissed: the person did not click anything to cause it, and the text may be
 * a provider's reason for refusing or a next step, which a timer would take away unread.
 */

export type OutcomeToastProps = {
  tone: "success" | "error";
  title: string;
  description: string;
  /** Forgets the outcome on the server, so a reload does not announce it again. */
  onShown: () => Promise<void>;
};

export function OutcomeToast({ tone, title, description, onShown }: OutcomeToastProps) {
  const hasFired = useRef(false);

  useEffect(() => {
    if (hasFired.current) return;
    hasFired.current = true;
    const options = { description, duration: Infinity };
    if (tone === "success") toast.success(title, options);
    else toast.error(title, options);
    // A failed delete only means a reload announces it once more.
    void onShown().catch(() => undefined);
  }, [tone, title, description, onShown]);

  return null;
}
