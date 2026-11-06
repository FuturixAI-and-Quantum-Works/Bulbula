"use client";

import { useEffect, useState } from "react";

/**
 * Stops a stray click from losing ten minutes of editing.
 *
 * There are two guards, because no single one covers both ways out of this page:
 *
 * - `beforeunload` catches a closed tab, a reload, and a link to another site. The
 *   browser shows its own dialog; the message cannot be customised.
 * - A click-capture listener catches in-app navigation, which `beforeunload` never
 *   fires for. Next's client router does not expose a navigation-blocking hook, so the
 *   link is intercepted before the router sees it, and the editor asks first.
 *
 * Returns the destination a click was held back from, and a way to let it go. The editor
 * shows the "Leave without saving?" dialog while there is one.
 */

export type UnsavedGuard = {
  readonly blockedHref: string | null;
  readonly release: () => void;
};

export function useUnsavedGuard(agentId: string, dirtyRef: React.RefObject<boolean>): UnsavedGuard {
  const [blockedHref, setBlockedHref] = useState<string | null>(null);

  useEffect(() => {
    function handleBeforeUnload(event: BeforeUnloadEvent): void {
      if (!dirtyRef.current) {
        return;
      }
      // Both lines are required for cross-browser coverage: `preventDefault` is the
      // standard, and assigning `returnValue` is what older WebKit honours. The
      // string itself is never shown, since browsers replaced custom messages with
      // their own years ago to stop the dialog being used for scams.
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [dirtyRef]);

  useEffect(() => {
    /**
     * Intercepts an in-app link click while the draft is dirty.
     *
     * In the capture phase, so it runs before Next's router picks the click up: once the
     * router has started the navigation there is no supported way to stop it. Only plain
     * left clicks are held. A modifier or middle click opens a new tab and leaves this page
     * intact, so blocking those would be obstruction rather than protection.
     */
    function handleClick(event: MouseEvent): void {
      if (!dirtyRef.current || event.defaultPrevented) {
        return;
      }
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }

      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }

      const anchor = target.closest("a");
      if (anchor === null) {
        return;
      }

      const href = anchor.getAttribute("href");
      // Same-page anchors and external links are left alone: the first does not
      // unmount anything, and the second is already covered by `beforeunload`.
      if (href === null || href.startsWith("#") || anchor.target === "_blank") {
        return;
      }
      if (href.startsWith(`/agents/${agentId}`)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      setBlockedHref(href);
    }

    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, [agentId, dirtyRef]);

  return { blockedHref, release: () => setBlockedHref(null) };
}
