import * as stylex from "@stylexjs/stylex";

/**
 * Raw color ramps. These are the only place literal color values exist in the
 * entire codebase.
 *
 * Never reference a palette ramp from a component. Components use the semantic
 * tokens in `color.stylex.ts`, which map meaning ("the canvas", "danger text")
 * onto these steps. That indirection is what lets a theme change every surface
 * without touching a single component.
 *
 * Values are OKLCH so that a step number means the same perceived lightness in
 * every hue: `neutral700` and `signal700` read as equally dark, which is not
 * true of the equivalent hex ramps.
 */

/** Cool-neutral gray. Carries a faint blue cast so it sits under the accent without looking muddy. */
export const neutral = stylex.defineVars({
  n0: "oklch(100% 0 0)",
  n25: "oklch(98.8% 0.002 259)",
  n50: "oklch(97.3% 0.004 259)",
  n100: "oklch(94.5% 0.006 259)",
  n200: "oklch(89.5% 0.008 259)",
  n300: "oklch(82% 0.011 259)",
  n400: "oklch(70.5% 0.014 259)",
  n500: "oklch(60% 0.016 259)",
  n600: "oklch(50.5% 0.017 259)",
  n700: "oklch(42% 0.018 259)",
  n800: "oklch(32% 0.018 259)",
  n850: "oklch(25.5% 0.017 259)",
  n900: "oklch(20.5% 0.016 259)",
  n950: "oklch(15.5% 0.014 259)",
  n975: "oklch(11% 0.012 259)",
  n1000: "oklch(7% 0.01 259)",
});

/**
 * Accent. A teal-cyan chosen for its association with live audio, and because
 * it stays legible against both the light and dark canvas at the 600-700 steps
 * where solid fills land.
 */
export const signal = stylex.defineVars({
  s50: "oklch(97.5% 0.02 200)",
  s100: "oklch(94% 0.045 200)",
  s200: "oklch(88% 0.08 200)",
  s300: "oklch(80% 0.11 200)",
  s400: "oklch(72% 0.13 200)",
  s500: "oklch(65% 0.14 200)",
  s600: "oklch(57% 0.135 202)",
  s700: "oklch(48% 0.115 204)",
  s800: "oklch(39% 0.09 206)",
  s900: "oklch(31% 0.07 208)",
  s950: "oklch(22% 0.05 210)",
});

/** Success, and the healthy end of an audio level meter. */
export const green = stylex.defineVars({
  g50: "oklch(97.5% 0.02 150)",
  g100: "oklch(94% 0.05 150)",
  g200: "oklch(88% 0.09 150)",
  g300: "oklch(80% 0.13 150)",
  g400: "oklch(72% 0.15 150)",
  g500: "oklch(64% 0.16 150)",
  g600: "oklch(56% 0.15 151)",
  g700: "oklch(47% 0.125 152)",
  g800: "oklch(38% 0.1 153)",
  g900: "oklch(30% 0.075 154)",
  g950: "oklch(21% 0.05 155)",
});

/** Warning, and the loud-but-not-clipping band of a level meter. */
export const amber = stylex.defineVars({
  a50: "oklch(98% 0.022 85)",
  a100: "oklch(95.5% 0.055 85)",
  a200: "oklch(91% 0.1 82)",
  a300: "oklch(85% 0.14 78)",
  a400: "oklch(79% 0.16 72)",
  a500: "oklch(72% 0.165 65)",
  a600: "oklch(63% 0.16 58)",
  a700: "oklch(53% 0.135 52)",
  a800: "oklch(43% 0.11 50)",
  a900: "oklch(34% 0.085 50)",
  a950: "oklch(24% 0.06 50)",
});

/** Danger, failed calls, and the recording indicator. */
export const red = stylex.defineVars({
  r50: "oklch(97.5% 0.015 20)",
  r100: "oklch(94.5% 0.035 20)",
  r200: "oklch(89% 0.07 20)",
  r300: "oklch(81% 0.115 22)",
  r400: "oklch(72% 0.16 24)",
  r500: "oklch(64% 0.19 25)",
  r600: "oklch(56% 0.195 26)",
  r700: "oklch(47% 0.17 27)",
  r800: "oklch(38% 0.14 27)",
  r900: "oklch(30% 0.11 27)",
  r950: "oklch(21% 0.075 27)",
});

/** The second speaker in a two-party transcript, and informational accents. */
export const violet = stylex.defineVars({
  v50: "oklch(97.5% 0.015 290)",
  v100: "oklch(94.5% 0.035 290)",
  v200: "oklch(89% 0.065 290)",
  v300: "oklch(81% 0.105 290)",
  v400: "oklch(72% 0.145 290)",
  v500: "oklch(64% 0.175 290)",
  v600: "oklch(56% 0.19 290)",
  v700: "oklch(47% 0.17 291)",
  v800: "oklch(38% 0.14 292)",
  v900: "oklch(30% 0.11 293)",
  v950: "oklch(21% 0.075 294)",
});

/**
 * Pure black and white at fixed alphas, for overlays, scrims, and image
 * outlines. These must not be tinted: a neutral-tinted outline picks up the
 * surface color behind it and reads as dirt on the edge of an image.
 */
export const alpha = stylex.defineVars({
  black4: "oklch(0% 0 0 / 0.04)",
  black8: "oklch(0% 0 0 / 0.08)",
  black12: "oklch(0% 0 0 / 0.12)",
  black16: "oklch(0% 0 0 / 0.16)",
  black24: "oklch(0% 0 0 / 0.24)",
  black40: "oklch(0% 0 0 / 0.4)",
  black64: "oklch(0% 0 0 / 0.64)",
  white4: "oklch(100% 0 0 / 0.04)",
  white8: "oklch(100% 0 0 / 0.08)",
  white12: "oklch(100% 0 0 / 0.12)",
  white16: "oklch(100% 0 0 / 0.16)",
  white24: "oklch(100% 0 0 / 0.24)",
  white40: "oklch(100% 0 0 / 0.4)",
  white64: "oklch(100% 0 0 / 0.64)",
});
