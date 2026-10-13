/**
 * Theme preference: system, light, or dark.
 *
 * The theme is a class on `<html>` (`dark`), which `theme.css` turns into the
 * dark token set. Deciding that class has to happen before first paint or a dark
 * user sees a white flash on every load, and React has not hydrated by then. So
 * the decision lives in `THEME_INIT_SCRIPT`, an inline script the root layout
 * emits in `<head>`, and everything else (the menu, `useThemePreference`) only
 * writes the preference and tells the script to re-apply it.
 *
 * Persisted in `localStorage` under one key. "system" is the absence of a stored
 * value, so a user who never touches the control follows their OS, including when
 * it flips at sunset.
 */

export const THEME_PREFERENCES = ["system", "light", "dark"] as const;

export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export const THEME_STORAGE_KEY = "voxai-theme";

/** Dispatched on `window` after a preference is written, so the init script re-applies it. */
export const THEME_CHANGE_EVENT = "voxai-theme-change";

/**
 * The canvas color per theme, for the browser's own chrome (`theme-color`).
 *
 * These mirror `--background` in `theme.css` (`neutral-50` and `neutral-975`).
 * They are literals because a `<meta>` cannot read a custom property. Change a
 * canvas there and change it here.
 */
export const THEME_CANVAS = { light: "#f4f0e8", dark: "#0f0e0b" } as const;

/** Narrows a stored string to a preference. Anything unrecognised is "system". */
export function parseThemePreference(stored: string | null): ThemePreference {
  return stored === "light" || stored === "dark" ? stored : "system";
}

/**
 * Applies the stored preference and keeps it applied.
 *
 * Plain ES5 on purpose: it runs unprocessed, before anything else on the page, and
 * has to survive a `localStorage` that throws (blocked cookies, private mode) by
 * falling back to the OS setting. It re-runs when the OS scheme changes, when
 * another tab writes the preference, and when this tab dispatches the change event.
 *
 * The `theme-color` metas are rewritten for an explicit choice and restored to
 * their media-query values for "system". The original value is parked on a data
 * attribute so the restore does not depend on the server markup surviving.
 */
export const THEME_INIT_SCRIPT = `(function(){
var d=document.documentElement,m=matchMedia("(prefers-color-scheme: dark)"),k=${JSON.stringify(THEME_STORAGE_KEY)},c=${JSON.stringify(THEME_CANVAS)};
function read(){try{var v=localStorage.getItem(k);return v==="light"||v==="dark"?v:"system"}catch(e){return"system"}}
function apply(){
var p=read(),dark=p==="dark"||(p==="system"&&m.matches);
d.classList.toggle("dark",dark);
d.setAttribute("data-theme",p);
document.querySelectorAll('meta[name="theme-color"]').forEach(function(e){
if(!e.hasAttribute("data-system-color"))e.setAttribute("data-system-color",e.getAttribute("content")||"");
e.setAttribute("content",p==="system"?e.getAttribute("data-system-color"):c[p]);
});
}
apply();
document.addEventListener("DOMContentLoaded",apply);
m.addEventListener("change",apply);
addEventListener("storage",apply);
addEventListener(${JSON.stringify(THEME_CHANGE_EVENT)},apply);
})();`;
