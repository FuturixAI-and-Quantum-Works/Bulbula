import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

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
