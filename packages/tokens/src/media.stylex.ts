import * as stylex from "@stylexjs/stylex";

/**
 * Breakpoints and media queries.
 *
 * These use `defineConsts` rather than `defineVars` because a media query
 * cannot be built from a CSS custom property: the browser needs the literal
 * width at parse time. `defineConsts` inlines the string at compile time, so
 * these work as conditional style keys while still living in one editable
 * place.
 *
 * ```ts
 * const styles = stylex.create({
 *   grid: { gridTemplateColumns: { default: "1fr", [media.lg]: "1fr 1fr" } },
 * });
 * ```
 *
 * Consts must be declared in a `.stylex.ts` file and imported directly from it.
 * Re-exporting them through a barrel file breaks the compiler's resolution.
 */

/** Mobile-first minimum-width queries. Prefer these over the `below*` set. */
export const media = stylex.defineConsts({
  /** Large phone, where a single column stops being enough. */
  sm: "@media (min-width: 640px)",
  /** Tablet portrait. Sidebars collapse below this. */
  md: "@media (min-width: 768px)",
  /** Tablet landscape and small laptop. */
  lg: "@media (min-width: 1024px)",
  /** Desktop. What most of the product is designed for. */
  xl: "@media (min-width: 1280px)",
  /** Wide desktop, where content needs a max width to stay readable. */
  xxl: "@media (min-width: 1536px)",

  /**
   * Maximum-width queries, for styles that apply to small screens only and
   * would be awkward to express as an override of a larger default.
   */
  belowSm: "@media (max-width: 639px)",
  belowMd: "@media (max-width: 767px)",
  belowLg: "@media (max-width: 1023px)",

  /** A user who has asked the OS for less animation. */
  reducedMotion: "@media (prefers-reduced-motion: reduce)",
  /** For the rare style that only makes sense once motion is allowed. */
  allowsMotion: "@media (prefers-reduced-motion: no-preference)",

  /** A pointer that cannot hover, so hover must never carry meaning alone. */
  touch: "@media (hover: none) and (pointer: coarse)",
  /** A real mouse or trackpad. */
  mouse: "@media (hover: hover) and (pointer: fine)",

  dark: "@media (prefers-color-scheme: dark)",
  light: "@media (prefers-color-scheme: light)",

  moreContrast: "@media (prefers-contrast: more)",

  print: "@media print",
});

/**
 * Raw breakpoint widths, for the rare case JavaScript needs the number itself,
 * such as a `matchMedia` listener or a virtualized list measuring its viewport.
 * Styles should use `media` above instead.
 */
export const breakpointPx = stylex.defineConsts({
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  xxl: 1536,
});
