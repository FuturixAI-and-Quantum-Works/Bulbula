import * as stylex from "@stylexjs/stylex";
import { alpha, amber, green, neutral, red, signal, violet } from "./palette.stylex";

/**
 * Semantic color tokens. This is the only color surface components are allowed
 * to touch.
 *
 * Each token answers "what is this for", never "what color is it". A component
 * asks for `color.textMuted`; it never learns that muted text is `n500` in
 * light mode and `n400` in dark. That is what makes a theme swap a one-file
 * change instead of a hunt through every component.
 *
 * Light is the `default`; dark is supplied via `prefers-color-scheme` so the
 * app is correct before any JavaScript runs. `createTheme` overrides in
 * `themes.stylex.ts` layer on top for explicit user choice and brand themes.
 */

const DARK = "@media (prefers-color-scheme: dark)";

export const color = stylex.defineVars({
  // Canvas. `bg` is the page, `bgSunken` is a well, `surface` is a card
  // lifted off the page, `surfaceRaised` is a popover above that.
  bg: { default: neutral.n50, [DARK]: neutral.n1000 },
  bgSunken: { default: neutral.n100, [DARK]: neutral.n975 },
  surface: { default: neutral.n0, [DARK]: neutral.n950 },
  surfaceRaised: { default: neutral.n0, [DARK]: neutral.n900 },
  surfaceOverlay: { default: alpha.black40, [DARK]: alpha.black64 },

  // Interactive surface states, for hover and press on otherwise bare
  // controls. Kept separate from `surface` so a ghost button can tint
  // without inventing a color.
  surfaceHover: { default: neutral.n100, [DARK]: alpha.white8 },
  surfaceActive: { default: neutral.n200, [DARK]: alpha.white12 },
  surfaceSelected: { default: signal.s50, [DARK]: signal.s950 },

  // Text. Four weights is enough; a fifth always turns out to be one of these.
  text: { default: neutral.n900, [DARK]: neutral.n50 },
  textMuted: { default: neutral.n600, [DARK]: neutral.n400 },
  textSubtle: { default: neutral.n500, [DARK]: neutral.n500 },
  textOnSolid: { default: neutral.n0, [DARK]: neutral.n0 },
  textDisabled: { default: neutral.n400, [DARK]: neutral.n600 },

  // Borders. `border` is structural, `borderStrong` is for emphasis and
  // dividers that must survive a busy background, `borderSubtle` is a hairline.
  border: { default: neutral.n200, [DARK]: alpha.white12 },
  borderStrong: { default: neutral.n300, [DARK]: alpha.white24 },
  borderSubtle: { default: neutral.n100, [DARK]: alpha.white8 },

  // Accent. `accent` is the solid fill, `accentHover`/`accentActive` its
  // states, `accentSubtle` a tinted background, `accentText` accent-colored
  // text that stays legible on the canvas.
  accent: { default: signal.s600, [DARK]: signal.s500 },
  accentHover: { default: signal.s700, [DARK]: signal.s400 },
  accentActive: { default: signal.s800, [DARK]: signal.s300 },
  accentSubtle: { default: signal.s50, [DARK]: signal.s950 },
  accentSubtleHover: { default: signal.s100, [DARK]: signal.s900 },
  accentBorder: { default: signal.s300, [DARK]: signal.s800 },
  accentText: { default: signal.s700, [DARK]: signal.s300 },

  // Status. Each gets the same four shapes so status is interchangeable in
  // any component that renders it.
  success: { default: green.g600, [DARK]: green.g500 },
  successSubtle: { default: green.g50, [DARK]: green.g950 },
  successBorder: { default: green.g300, [DARK]: green.g800 },
  successText: { default: green.g700, [DARK]: green.g300 },

  warning: { default: amber.a500, [DARK]: amber.a500 },
  warningSubtle: { default: amber.a50, [DARK]: amber.a950 },
  warningBorder: { default: amber.a300, [DARK]: amber.a800 },
  warningText: { default: amber.a700, [DARK]: amber.a300 },

  danger: { default: red.r600, [DARK]: red.r500 },
  dangerHover: { default: red.r700, [DARK]: red.r400 },
  dangerSubtle: { default: red.r50, [DARK]: red.r950 },
  dangerBorder: { default: red.r300, [DARK]: red.r800 },
  dangerText: { default: red.r700, [DARK]: red.r300 },

  info: { default: violet.v600, [DARK]: violet.v500 },
  infoSubtle: { default: violet.v50, [DARK]: violet.v950 },
  infoBorder: { default: violet.v300, [DARK]: violet.v800 },
  infoText: { default: violet.v700, [DARK]: violet.v300 },

  // Neutral status, for "draft" and "idle" states that must not read as a
  // warning. Muted on purpose.
  neutralSubtle: { default: neutral.n100, [DARK]: neutral.n900 },
  neutralBorder: { default: neutral.n300, [DARK]: neutral.n800 },
  neutralText: { default: neutral.n700, [DARK]: neutral.n300 },

  // Focus ring. Always visible against both canvas and accent fills, which
  // is why it is a mid-step rather than the accent itself.
  focusRing: { default: signal.s500, [DARK]: signal.s400 },

  // Image and media outlines. Pure black/white by design: a tinted outline
  // picks up the surface behind it and reads as dirt on the image edge.
  mediaOutline: { default: alpha.black12, [DARK]: alpha.white16 },

  // Voice-specific roles. A call UI needs a stable vocabulary for who is
  // speaking and what the agent is doing, and those must not be borrowed
  // from status colors, which mean something else on the same screen.
  speakerAgent: { default: signal.s600, [DARK]: signal.s400 },
  speakerAgentSubtle: { default: signal.s50, [DARK]: signal.s950 },
  speakerUser: { default: violet.v600, [DARK]: violet.v400 },
  speakerUserSubtle: { default: violet.v50, [DARK]: violet.v950 },
  speakerSystem: { default: neutral.n500, [DARK]: neutral.n500 },

  /** A live call, and the recording dot. Reads as "on air". */
  live: { default: red.r500, [DARK]: red.r500 },
  /** Agent is listening for the caller. */
  listening: { default: signal.s500, [DARK]: signal.s400 },
  /** Agent is running the LLM turn. */
  thinking: { default: violet.v500, [DARK]: violet.v400 },
  /** Agent is speaking. */
  talking: { default: green.g500, [DARK]: green.g400 },

  // Audio level meter bands, low to clipping. Named by meaning so a meter
  // never hardcodes the ramp.
  meterLow: { default: green.g500, [DARK]: green.g400 },
  meterMid: { default: amber.a400, [DARK]: amber.a400 },
  meterHigh: { default: red.r500, [DARK]: red.r500 },
  /** Unfilled portion of a meter or waveform. */
  meterTrack: { default: neutral.n200, [DARK]: neutral.n850 },
});
