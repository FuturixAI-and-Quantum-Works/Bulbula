import * as stylex from "@stylexjs/stylex";

/**
 * Typography. Sizes are a modular scale, not arbitrary values, so headings
 * relate to body text instead of merely being bigger than it.
 *
 * Line heights are unitless multipliers and get tighter as text gets larger:
 * a 32px heading at 1.5 looks like two unrelated lines, while 13px caption
 * text at 1.2 is hard to read. That inverse relationship is deliberate.
 */

export const font = stylex.defineVars({
  /**
   * Interface face. Sans first, with the platform UI stack behind it so text
   * renders correctly before the webfont loads.
   */
  sans: [
    "var(--font-sans)",
    "-apple-system",
    "BlinkMacSystemFont",
    "Segoe UI",
    "Roboto",
    "Helvetica Neue",
    "Arial",
    "sans-serif",
  ].join(", "),
  /**
   * Code, IDs, phone numbers, JSON payloads, and anything where character
   * shape matters more than reading speed.
   */
  mono: [
    "var(--font-mono)",
    "ui-monospace",
    "SFMono-Regular",
    "Menlo",
    "Consolas",
    "Liberation Mono",
    "monospace",
  ].join(", "),
});

/** Type sizes. ~1.2 ratio, rounded to whole pixels to avoid blurry rendering. */
export const fontSize = stylex.defineVars({
  /** Legal text, table meta, timestamps. Never for anything a user must read to act. */
  xxs: "11px",
  /** Captions, labels, badge text. */
  xs: "12px",
  /** Secondary body, table cells, dense UI. */
  sm: "13px",
  /** Default body and control text. */
  md: "14px",
  /** Emphasized body, card titles. */
  lg: "16px",
  /** Section headings. */
  xl: "20px",
  /** Page headings. */
  xxl: "24px",
  /** Screen titles. */
  xxxl: "32px",
  /** Display: empty states, marketing, big numbers. */
  display: "40px",
  /** Hero metric on a dashboard. */
  hero: "56px",
});

export const fontWeight = stylex.defineVars({
  regular: "400",
  medium: "500",
  semibold: "600",
  bold: "700",
});

/**
 * Line heights, unitless so they scale with the font size they are applied to.
 * `tight` is for display sizes, `relaxed` for long-form paragraphs.
 */
export const lineHeight = stylex.defineVars({
  /** Display and large headings. */
  tight: "1.15",
  /** Headings and single-line controls. */
  snug: "1.3",
  /** Default for UI text. */
  normal: "1.45",
  /** Paragraphs and long-form reading. */
  relaxed: "1.6",
  /** Text that must sit exactly on a control's height. */
  none: "1",
});

/**
 * Letter spacing. Large text needs negative tracking to avoid looking loose,
 * and small caps-y label text needs positive tracking to stay readable.
 */
export const letterSpacing = stylex.defineVars({
  tighter: "-0.02em",
  tight: "-0.01em",
  normal: "0",
  wide: "0.01em",
  /** Uppercase eyebrow labels only. */
  wider: "0.06em",
});
