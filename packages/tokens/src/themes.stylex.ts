import * as stylex from "@stylexjs/stylex";
import { color } from "./color.stylex";
import { alpha, amber, green, neutral, red, signal, violet } from "./palette.stylex";

/**
 * Themes. Each is a `createTheme` override of the same variable group the
 * components already read, so applying one re-colors the entire product
 * without a single component knowing a theme exists.
 *
 * `color.stylex.ts` already handles system light/dark via
 * `prefers-color-scheme`. These themes are for explicit user choice, which has
 * to beat the system preference, and for brand variants.
 *
 * Adding a brand theme means copying one of these blocks and changing the ramp
 * it pulls from. That is the whole extension story.
 */

/**
 * Explicit light. Needed because a user who picks light on a machine set to
 * dark must get light, and the media query alone cannot express that.
 */
export const lightTheme = stylex.createTheme(color, {
  bg: neutral.n50,
  bgSunken: neutral.n100,
  surface: neutral.n0,
  surfaceRaised: neutral.n0,
  surfaceOverlay: alpha.black40,
  surfaceHover: neutral.n100,
  surfaceActive: neutral.n200,
  surfaceSelected: signal.s50,

  text: neutral.n900,
  textMuted: neutral.n600,
  textSubtle: neutral.n500,
  textOnSolid: neutral.n0,
  textDisabled: neutral.n400,

  border: neutral.n200,
  borderStrong: neutral.n300,
  borderSubtle: neutral.n100,

  accent: signal.s600,
  accentHover: signal.s700,
  accentActive: signal.s800,
  accentSubtle: signal.s50,
  accentSubtleHover: signal.s100,
  accentBorder: signal.s300,
  accentText: signal.s700,

  success: green.g600,
  successSubtle: green.g50,
  successBorder: green.g300,
  successText: green.g700,

  warning: amber.a500,
  warningSubtle: amber.a50,
  warningBorder: amber.a300,
  warningText: amber.a700,

  danger: red.r600,
  dangerHover: red.r700,
  dangerSubtle: red.r50,
  dangerBorder: red.r300,
  dangerText: red.r700,

  info: violet.v600,
  infoSubtle: violet.v50,
  infoBorder: violet.v300,
  infoText: violet.v700,

  neutralSubtle: neutral.n100,
  neutralBorder: neutral.n300,
  neutralText: neutral.n700,

  focusRing: signal.s500,
  mediaOutline: alpha.black12,

  speakerAgent: signal.s600,
  speakerAgentSubtle: signal.s50,
  speakerUser: violet.v600,
  speakerUserSubtle: violet.v50,
  speakerSystem: neutral.n500,

  live: red.r500,
  listening: signal.s500,
  thinking: violet.v500,
  talking: green.g500,

  meterLow: green.g500,
  meterMid: amber.a400,
  meterHigh: red.r500,
  meterTrack: neutral.n200,
});

/**
 * Explicit dark. Surfaces get lighter as they rise, the inverse of light mode,
 * which is what makes elevation legible without a shadow doing all the work.
 */
export const darkTheme = stylex.createTheme(color, {
  bg: neutral.n1000,
  bgSunken: neutral.n975,
  surface: neutral.n950,
  surfaceRaised: neutral.n900,
  surfaceOverlay: alpha.black64,
  surfaceHover: alpha.white8,
  surfaceActive: alpha.white12,
  surfaceSelected: signal.s950,

  text: neutral.n50,
  textMuted: neutral.n400,
  textSubtle: neutral.n500,
  textOnSolid: neutral.n0,
  textDisabled: neutral.n600,

  border: alpha.white12,
  borderStrong: alpha.white24,
  borderSubtle: alpha.white8,

  accent: signal.s500,
  accentHover: signal.s400,
  accentActive: signal.s300,
  accentSubtle: signal.s950,
  accentSubtleHover: signal.s900,
  accentBorder: signal.s800,
  accentText: signal.s300,

  success: green.g500,
  successSubtle: green.g950,
  successBorder: green.g800,
  successText: green.g300,

  warning: amber.a500,
  warningSubtle: amber.a950,
  warningBorder: amber.a800,
  warningText: amber.a300,

  danger: red.r500,
  dangerHover: red.r400,
  dangerSubtle: red.r950,
  dangerBorder: red.r800,
  dangerText: red.r300,

  info: violet.v500,
  infoSubtle: violet.v950,
  infoBorder: violet.v800,
  infoText: violet.v300,

  neutralSubtle: neutral.n900,
  neutralBorder: neutral.n800,
  neutralText: neutral.n300,

  focusRing: signal.s400,
  mediaOutline: alpha.white16,

  speakerAgent: signal.s400,
  speakerAgentSubtle: signal.s950,
  speakerUser: violet.v400,
  speakerUserSubtle: violet.v950,
  speakerSystem: neutral.n500,

  live: red.r500,
  listening: signal.s400,
  thinking: violet.v400,
  talking: green.g400,

  meterLow: green.g400,
  meterMid: amber.a400,
  meterHigh: red.r500,
  meterTrack: neutral.n850,
});

/**
 * High contrast. Not a cosmetic variant: text goes to pure black on pure
 * white, every border becomes structural, and subtle tints are dropped in
 * favor of solid fills, so state survives on a low-quality display or for a
 * user who needs the extra separation.
 */
export const highContrastTheme = stylex.createTheme(color, {
  bg: neutral.n0,
  bgSunken: neutral.n50,
  surface: neutral.n0,
  surfaceRaised: neutral.n0,
  surfaceOverlay: alpha.black64,
  surfaceHover: neutral.n100,
  surfaceActive: neutral.n200,
  surfaceSelected: signal.s100,

  text: "oklch(0% 0 0)",
  textMuted: neutral.n800,
  textSubtle: neutral.n700,
  textOnSolid: neutral.n0,
  textDisabled: neutral.n500,

  border: neutral.n700,
  borderStrong: neutral.n900,
  borderSubtle: neutral.n400,

  accent: signal.s800,
  accentHover: signal.s900,
  accentActive: signal.s950,
  accentSubtle: signal.s100,
  accentSubtleHover: signal.s200,
  accentBorder: signal.s700,
  accentText: signal.s900,

  success: green.g800,
  successSubtle: green.g100,
  successBorder: green.g700,
  successText: green.g900,

  warning: amber.a800,
  warningSubtle: amber.a100,
  warningBorder: amber.a700,
  warningText: amber.a900,

  danger: red.r800,
  dangerHover: red.r900,
  dangerSubtle: red.r100,
  dangerBorder: red.r700,
  dangerText: red.r900,

  info: violet.v800,
  infoSubtle: violet.v100,
  infoBorder: violet.v700,
  infoText: violet.v900,

  neutralSubtle: neutral.n100,
  neutralBorder: neutral.n700,
  neutralText: neutral.n900,

  focusRing: signal.s800,
  mediaOutline: alpha.black24,

  speakerAgent: signal.s800,
  speakerAgentSubtle: signal.s100,
  speakerUser: violet.v800,
  speakerUserSubtle: violet.v100,
  speakerSystem: neutral.n700,

  live: red.r700,
  listening: signal.s700,
  thinking: violet.v700,
  talking: green.g700,

  meterLow: green.g700,
  meterMid: amber.a700,
  meterHigh: red.r700,
  meterTrack: neutral.n400,
});
