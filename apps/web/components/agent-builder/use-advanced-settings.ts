"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Whether the builder shows its advanced settings, remembered in this browser.
 *
 * Off by default, so a business user sees what an agent says and does, not which
 * speech provider it runs on. A per-person preference rather than a saved agent
 * setting, because it changes what the screen shows, not how the agent behaves.
 * Storage can be unavailable (a private window, blocked site data), so every access
 * is guarded and the switch still works for the visit.
 */

const STORAGE_KEY = "voxai.builder.advanced";

export function useAdvancedSettings(): readonly [boolean, (next: boolean) => void] {
  const [isAdvanced, setIsAdvanced] = useState(false);

  // Read after mount: the server cannot know the preference, and rendering it
  // before hydration would mismatch.
  useEffect(() => {
    try {
      setIsAdvanced(window.localStorage.getItem(STORAGE_KEY) === "1");
    } catch {
      // Storage unavailable: start with the simple view.
    }
  }, []);

  const set = useCallback((next: boolean) => {
    setIsAdvanced(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Storage unavailable: the choice lasts until the page is left.
    }
  }, []);

  return [isAdvanced, set] as const;
}
