import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * `twMerge`, taught the theme's named type sizes.
 *
 * Out of the box it knows only Tailwind's own steps (`text-sm`, `text-3xl`), so it
 * reads `text-title` as a text colour, and a `text-foreground` later in the same list
 * then "overrides" it and the size is dropped from the output. That bug shipped once:
 * every page title rendered at body size. Naming the sizes here puts them in the
 * font-size group, where they belong.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["2xs", "caption", "body", "section", "title", "display"] }],
    },
  },
});

/**
 * Merges class names, with later Tailwind utilities winning over earlier ones.
 *
 * `clsx` handles the conditional and array forms; `twMerge` resolves conflicts,
 * so a caller passing `p-6` overrides a component's own `p-4` instead of both
 * landing in the class list and the cascade picking arbitrarily.
 *
 * Every primitive ends its class list with `cn(..., className)`, which is how a
 * caller adjusts layout without the component exposing a prop for every
 * possible margin.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
