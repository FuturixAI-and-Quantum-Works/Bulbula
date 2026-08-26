/**
 * Breakpoints, as plain string constants rather than StyleX variables.
 *
 * A media query cannot be built from a CSS custom property, so these must be
 * literals the compiler can inline. Keeping them here means a component writes
 * `[media.md]: ...` instead of retyping a pixel width, and changing a
 * breakpoint stays a one-line edit.
 *
 * This file is deliberately not a `.stylex.ts` file: those may only contain
 * `defineVars`/`defineConsts` exports, and these are neither.
 */

/** Raw widths, for the rare case a component needs the number itself. */
export const breakpoint = {
  /** Large phone, and the point where a single column stops being enough. */
  sm: 640,
  /** Tablet portrait. Sidebars collapse below this. */
  md: 768,
  /** Tablet landscape and small laptop. */
  lg: 1024,
  /** Desktop. The layout most of the product is designed for. */
  xl: 1280,
  /** Wide desktop, where content needs a max width to stay readable. */
  xxl: 1536,
} as const;

export type Breakpoint = keyof typeof breakpoint;

/**
 * Mobile-first media queries. Use these as keys in a StyleX conditional value:
 *
 * ```ts
 * const styles = stylex.create({
 *   grid: {
 *     gridTemplateColumns: { default: "1fr", [media.lg]: "1fr 1fr" },
 *   },
 * });
 * ```
 */
export const media = {
  sm: `@media (min-width: ${breakpoint.sm}px)`,
  md: `@media (min-width: ${breakpoint.md}px)`,
  lg: `@media (min-width: ${breakpoint.lg}px)`,
  xl: `@media (min-width: ${breakpoint.xl}px)`,
  xxl: `@media (min-width: ${breakpoint.xxl}px)`,

  /**
   * Max-width queries. Prefer the min-width set above; reach for these only
   * when a style genuinely applies to small screens *only* and would be
   * awkward to express as an override.
   */
  belowSm: `@media (max-width: ${breakpoint.sm - 1}px)`,
  belowMd: `@media (max-width: ${breakpoint.md - 1}px)`,
  belowLg: `@media (max-width: ${breakpoint.lg - 1}px)`,

  /** Respect a user who has asked the OS for less animation. */
  reducedMotion: "@media (prefers-reduced-motion: reduce)",
  /** For the rare style that only makes sense with motion enabled. */
  allowsMotion: "@media (prefers-reduced-motion: no-preference)",

  /** A pointer that cannot hover, so hover styles must not carry meaning. */
  touch: "@media (hover: none) and (pointer: coarse)",
  /** A real mouse or trackpad. */
  mouse: "@media (hover: hover) and (pointer: fine)",

  dark: "@media (prefers-color-scheme: dark)",
  light: "@media (prefers-color-scheme: light)",

  moreContrast: "@media (prefers-contrast: more)",

  print: "@media print",
} as const;
