import * as stylex from "@stylexjs/stylex";

/**
 * Spacing scale. A 4px base, growing roughly geometrically so that adjacent
 * steps are visibly different. Steps that are only 2px apart force a judgement
 * call every time they are used, so the scale skips them.
 *
 * Named by t-shirt size rather than by pixel count, because the point of a
 * scale is that components ask for a relative amount of room, not an exact
 * measurement. `space.md` stays correct if the base ever changes; `space.12`
 * would not.
 */
export const space = stylex.defineVars({
  /** Hairline gaps: between an icon and its label. */
  xs: "4px",
  /** Tight: inside a chip, between stacked lines of a caption. */
  sm: "8px",
  /** Default gap between related controls. */
  md: "12px",
  /** Padding inside a card, gap between fields in a form. */
  lg: "16px",
  /** Gap between distinct groups inside a section. */
  xl: "24px",
  /** Gap between sections on a page. */
  xxl: "32px",
  /** Major page rhythm, top of a page body. */
  xxxl: "48px",
  /** Hero and empty-state breathing room. */
  huge: "64px",
});

/**
 * Border radii. Nested corners must be concentric: an inner radius plus the
 * padding between the two surfaces equals the outer radius, or the inner
 * surface looks pinched at the corners.
 *
 * The scale is built so the common pairings work out: a `lg` card with `md`
 * padding holds an `sm` control (8 + 12 = 20, close enough to 16 that the eye
 * accepts it), and a `xl` panel with `lg` padding holds an `md` card.
 */
export const radius = stylex.defineVars({
  /** Inputs inside a tight control, tags. */
  xs: "4px",
  /** Small buttons, chips, table cell highlights. */
  sm: "6px",
  /** Default control radius: buttons, inputs, selects. */
  md: "8px",
  /** Cards and panels. */
  lg: "12px",
  /** Dialogs, popovers, large surfaces. */
  xl: "16px",
  /** Sheets and full-bleed containers. */
  xxl: "24px",
  /** Pills, avatars, and anything that should read as a circle. */
  full: "9999px",
});

/**
 * Elevation. Two layered shadows rather than a single blur, because one shadow
 * reads as a drop shadow while two read as an object above the page. Each pair
 * is a tight contact shadow plus a wider, fainter ambient one, both under 0.12
 * alpha so stacked cards do not muddy the canvas.
 *
 * These are for depth. A border that communicates structure or state stays a
 * border.
 */
export const shadow = stylex.defineVars({
  /** Resting card, barely off the page. */
  sm: "0 1px 2px oklch(0% 0 0 / 0.05), 0 1px 3px oklch(0% 0 0 / 0.06)",
  /** Hovered card, small dropdown. */
  md: "0 2px 4px oklch(0% 0 0 / 0.05), 0 4px 8px oklch(0% 0 0 / 0.07)",
  /** Popover, menu, tooltip. */
  lg: "0 4px 8px oklch(0% 0 0 / 0.05), 0 12px 24px oklch(0% 0 0 / 0.09)",
  /** Dialog, command palette. */
  xl: "0 8px 16px oklch(0% 0 0 / 0.06), 0 24px 48px oklch(0% 0 0 / 0.12)",
  /** Pressed or inset control. */
  inset: "inset 0 1px 2px oklch(0% 0 0 / 0.08)",
  none: "none",
});

/** Stacking order. Named layers stop the `z-index: 9999` arms race. */
export const layer = stylex.defineVars({
  base: "0",
  raised: "10",
  sticky: "100",
  header: "200",
  drawer: "300",
  overlay: "400",
  dialog: "500",
  popover: "600",
  tooltip: "700",
  toast: "800",
});

/**
 * Sizes for things that must line up across unrelated components: control
 * heights, icon sizes, and the shared page measures.
 *
 * Control heights are a real scale, because a button next to an input next to
 * a select must agree to the pixel or the row looks broken.
 */
export const size = stylex.defineVars({
  /** Compact control: table row actions, dense toolbars. */
  controlSm: "32px",
  /** Default control height. */
  controlMd: "40px",
  /** Prominent control: primary page action, search. */
  controlLg: "48px",

  /** Minimum touch target. Never ship an interactive element smaller. */
  touchTarget: "44px",

  iconXs: "12px",
  iconSm: "16px",
  iconMd: "20px",
  iconLg: "24px",
  iconXl: "32px",

  /**
   * Switch track and thumb. These are their own scale rather than borrowed icon
   * sizes: a switch is a distinct control shape, and its proportion is the ratio
   * between these two values. Sizing it from the icon scale would silently
   * restyle every switch in the product the next time icons were rescaled.
   *
   * Track width is twice the height, which gives the thumb a full diameter of
   * travel and makes the on and off states unmistakable at a glance.
   */
  switchTrackSmW: "32px",
  switchTrackSmH: "20px",
  switchThumbSm: "16px",
  switchTrackMdW: "40px",
  switchTrackMdH: "24px",
  switchThumbMd: "20px",
  switchTrackLgW: "52px",
  switchTrackLgH: "32px",
  switchThumbLg: "28px",

  /**
   * Slider track and thumb. Also their own scale, for the same reason: the
   * thumb has to be centered on the track, and deriving that offset from
   * unrelated spacing tokens encodes a coupling that breaks when either moves.
   */
  sliderTrack: "6px",
  sliderThumb: "20px",

  /**
   * The voice orb, at the three places it appears: beside a status line, on a
   * call panel, and as the hero of a web-call screen.
   *
   * Its own scale rather than the page measures it first borrowed. An orb sized
   * from `measureForm` would change diameter the next time someone retuned how
   * wide a form should be, which has nothing to do with it.
   */
  orbSm: "160px",
  orbMd: "280px",
  orbLg: "420px",

  /** Comfortable measure for long-form text, ~70 characters. */
  measureText: "68ch",
  /**
   * Measure for a chat or transcript bubble, ~45 characters.
   *
   * Much narrower than `measureText` on purpose. A bubble is read in short
   * bursts while something else is happening, and its ragged right edge is part
   * of how a reader tracks turn boundaries, so it wants roughly half the measure
   * of a paragraph rather than the full one.
   */
  measureBubble: "44ch",
  /**
   * Measure for an inline annotation between turns, ~52 characters.
   *
   * A step wider than a bubble because a system note is centred, and a centred
   * line reads as a label rather than as speech only if it is visibly a
   * different width from the bubbles above and below it.
   */
  measureNote: "52ch",
  /** Max width of a centered form or dialog body. */
  measureForm: "480px",
  /** Max width of a page's content column. */
  measurePage: "1280px",

  /** Left navigation, expanded and collapsed. */
  sidebar: "248px",
  sidebarCollapsed: "56px",
  /** Application header. */
  header: "56px",
});

/** Border widths. Three is all that is ever needed. */
export const border = stylex.defineVars({
  /** Hairline: dividers, input outlines. */
  thin: "1px",
  /** Emphasis: focus ring, selected state. */
  thick: "2px",
  /** Marker: the active edge of a tab or nav item. */
  marker: "3px",
});
