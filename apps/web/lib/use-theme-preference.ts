"use client";

import { useSyncExternalStore } from "react";
import {
  parseThemePreference,
  THEME_CHANGE_EVENT,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from "./theme";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(THEME_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(THEME_CHANGE_EVENT, onChange);
  };
}

function getSnapshot(): ThemePreference {
  try {
    return parseThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    // Storage is blocked, so nothing could have been saved: the page is following the OS.
    return "system";
  }
}

// The server cannot read `localStorage`. "system" is also what the page renders
// as before the init script has run, so the first client render agrees with it.
function getServerSnapshot(): ThemePreference {
  return "system";
}

/**
 * Writes a preference and tells the init script to apply it.
 *
 * Returns whether it was saved. A browser that blocks storage cannot remember the
 * choice, and the caller should say so rather than let the control look broken.
 */
export function saveThemePreference(next: ThemePreference): boolean {
  try {
    if (next === "system") {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    }
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  return true;
}

/** The stored preference, kept in sync across components and tabs. */
export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
