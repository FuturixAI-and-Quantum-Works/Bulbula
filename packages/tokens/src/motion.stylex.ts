import * as stylex from "@stylexjs/stylex";

/**
 * Motion. Durations are short on purpose: anything a user triggers many times
 * an hour has to feel instant, and the attention cost of an animation is paid
 * on every single trigger, not once.
 *
 * Use `duration.instant` for hover and focus, `fast` for presses and toggles,
 * `normal` for things entering and leaving, and `slow` only for a large
 * surface like a drawer that needs to be readable as it moves.
 */

export const duration = stylex.defineVars({
  /** Hover, focus, color changes. Fast enough to feel like no animation at all. */
  instant: "80ms",
  /** Press feedback, small toggles, icon swaps. */
  fast: "140ms",
  /** Popovers, menus, tooltips entering and leaving. */
  normal: "200ms",
  /** Dialogs, drawers, page-level transitions. */
  slow: "320ms",
  /** Deliberate, staged entrances. Rare. */
  slower: "480ms",
});

/**
 * Exit durations, paired with the entrances above.
 *
 * An exit should be faster than its entrance, always. An entrance introduces
 * something the user has to find and read, so it earns the time. An exit is
 * removing something they have already finished with, and matching the entrance
 * duration makes dismissing anything feel like the interface is arguing.
 *
 * Roughly 60 to 70 percent of the enter duration, which is where the asymmetry
 * stops being noticeable as a difference and starts just reading as responsive.
 *
 * ```ts
 * transitionDuration: { default: exit.normal, ":hover": duration.normal }
 * ```
 */
export const exit = stylex.defineVars({
  /** Paired with `duration.fast`. */
  fast: "100ms",
  /** Paired with `duration.normal`. Popovers, menus, dropdowns. */
  normal: "140ms",
  /** Paired with `duration.slow`. Dialogs and drawers. */
  slow: "220ms",
  /**
   * A tooltip, which is the one case where near-instant is right. It follows the
   * pointer, so a lingering tooltip trails behind the cursor and reads as lag.
   */
  tooltip: "50ms",
});

/**
 * Easing. `ease-out` for both enters and exits, because motion that
 * decelerates into place reads as an object settling, while `ease-in-out` on a
 * short duration mostly reads as lag.
 */
export const easing = stylex.defineVars({
  /** Default. Decelerates into rest. */
  out: "cubic-bezier(0.2, 0, 0, 1)",
  /** Leaving the screen, when the exit should feel driven rather than settled. */
  in: "cubic-bezier(0.4, 0, 1, 1)",
  /** Movement that starts and ends at rest, for larger surfaces. */
  inOut: "cubic-bezier(0.4, 0, 0.2, 1)",
  /** Slight overshoot for a control that should feel physical. Used sparingly. */
  spring: "cubic-bezier(0.34, 1.3, 0.64, 1)",
  linear: "linear",
});

/**
 * Transform values that must be identical everywhere they appear, so a press
 * feels the same on every control in the product.
 */
export const transform = stylex.defineVars({
  /**
   * Press feedback. Exactly 0.96: below 0.95 the control looks like it is
   * collapsing rather than being pushed.
   */
  pressScale: "0.96",
  /** Icon and badge entrance start scale, paired with a blur-to-zero. */
  enterScale: "0.25",
  /** Exit offset. A small fixed distance, never the element's full height. */
  exitOffset: "4px",
  /** Blur an icon animates in from. */
  enterBlur: "4px",
});

/**
 * Stagger delay for a staged entrance, where sequence communicates hierarchy.
 * Only for infrequent, deliberate reveals; never on a routine interaction.
 */
export const stagger = stylex.defineVars({
  step: "60ms",
  stepSlow: "100ms",
});

/**
 * Durations for animations that loop rather than transition between two states.
 *
 * These are much longer than the interaction durations above, and separate from
 * them, because they measure a full cycle rather than a change. A spinner that
 * completed a rotation in 200ms would read as a blur.
 */
export const loop = stylex.defineVars({
  /** One full rotation of a spinner. Fast enough to feel active, slow enough to track. */
  spin: "700ms",
  /** A pulse cycle, for a live indicator or a skeleton placeholder. */
  pulse: "1600ms",
  /** A shimmer sweep across a skeleton. */
  shimmer: "1800ms",
});
