import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { font, fontSize, fontWeight, letterSpacing, lineHeight } from "@voxai/tokens/type.stylex";
import type { ContainerProps } from "./style-props";

/**
 * All body text. The only primitive allowed to render `<p>` or `<span>` for
 * prose, which is what keeps font sizes and colors out of feature files.
 *
 * `tone` and `size` are separate axes on purpose. "Muted" is a semantic role
 * that reads differently at 12px than at 16px, and collapsing the two into a
 * single `variant="caption"` prop means every new combination needs a new
 * variant name.
 */

const styles = stylex.create({
  root: {
    margin: 0,
    fontFamily: font.sans,
    // Long agent IDs, phone numbers, and URLs appear throughout this product
    // and will otherwise push a flex parent wider than the viewport.
    overflowWrap: "anywhere",
  },

  xxs: { fontSize: fontSize.xxs, lineHeight: lineHeight.normal },
  xs: { fontSize: fontSize.xs, lineHeight: lineHeight.normal },
  sm: { fontSize: fontSize.sm, lineHeight: lineHeight.normal },
  md: { fontSize: fontSize.md, lineHeight: lineHeight.normal },
  lg: { fontSize: fontSize.lg, lineHeight: lineHeight.relaxed },

  regular: { fontWeight: fontWeight.regular },
  medium: { fontWeight: fontWeight.medium },
  semibold: { fontWeight: fontWeight.semibold },

  toneDefault: { color: color.text },
  toneMuted: { color: color.textMuted },
  toneSubtle: { color: color.textSubtle },
  toneAccent: { color: color.accentText },
  toneSuccess: { color: color.successText },
  toneWarning: { color: color.warningText },
  toneDanger: { color: color.dangerText },
  toneOnSolid: { color: color.textOnSolid },
  /** Inherit from the parent, for text inside an already-colored surface. */
  toneInherit: { color: "inherit" },

  /** Long-form reading. Caps the measure so lines stay scannable. */
  prose: { lineHeight: lineHeight.relaxed, maxWidth: "68ch" },

  /**
   * IDs, phone numbers, costs, durations, and code. Tabular figures matter
   * here: proportional digits make a column of numbers ragged and make a live
   * timer visibly jitter as it counts.
   */
  mono: {
    fontFamily: font.mono,
    fontVariantNumeric: "tabular-nums",
    letterSpacing: letterSpacing.normal,
  },

  /** Numeric text that must not shift width as digits change. */
  tabular: { fontVariantNumeric: "tabular-nums" },

  /** Uppercase eyebrow label above a section heading. */
  eyebrow: {
    textTransform: "uppercase",
    letterSpacing: letterSpacing.wider,
    fontWeight: fontWeight.semibold,
  },

  /**
   * Clamp to a single line with an ellipsis. Needs an explicit `minWidth: 0`
   * from the flex parent to actually take effect, which `Row` and `Stack`
   * already set.
   */
  truncate: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },

  /** Clamp to a fixed number of lines. Used for descriptions in list rows. */
  clamp2: {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 2,
    overflow: "hidden",
  },
  clamp3: {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 3,
    overflow: "hidden",
  },
});

export type TextSize = "xxs" | "xs" | "sm" | "md" | "lg";
export type TextWeight = "regular" | "medium" | "semibold";
export type TextTone =
  | "default"
  | "muted"
  | "subtle"
  | "accent"
  | "success"
  | "warning"
  | "danger"
  | "onSolid"
  | "inherit";

const sizeStyles = {
  xxs: styles.xxs,
  xs: styles.xs,
  sm: styles.sm,
  md: styles.md,
  lg: styles.lg,
} satisfies Record<TextSize, stylex.StyleXStyles>;

const weightStyles = {
  regular: styles.regular,
  medium: styles.medium,
  semibold: styles.semibold,
} satisfies Record<TextWeight, stylex.StyleXStyles>;

const toneStyles = {
  default: styles.toneDefault,
  muted: styles.toneMuted,
  subtle: styles.toneSubtle,
  accent: styles.toneAccent,
  success: styles.toneSuccess,
  warning: styles.toneWarning,
  danger: styles.toneDanger,
  onSolid: styles.toneOnSolid,
  inherit: styles.toneInherit,
} satisfies Record<TextTone, stylex.StyleXStyles>;

export type TextProps = ContainerProps & {
  /**
   * `span` when the text sits inline inside other content, `p` for a
   * standalone paragraph, `div` when it wraps block content. Defaults to `p`.
   */
  as?: "p" | "span" | "div" | "dd" | "dt" | "li" | "figcaption";
  size?: TextSize;
  weight?: TextWeight;
  tone?: TextTone;
  /** Relaxed line height and a capped measure, for paragraphs. */
  prose?: boolean;
  /** Monospace with tabular figures. For IDs, numbers, and code. */
  mono?: boolean;
  /** Tabular figures without switching to monospace. */
  tabular?: boolean;
  /** Uppercase section eyebrow. */
  eyebrow?: boolean;
  /** Single line with an ellipsis. */
  truncate?: boolean;
  /** Clamp to 2 or 3 lines. */
  clamp?: 2 | 3;
};

export function Text({
  as: Element = "p",
  size = "md",
  weight = "regular",
  tone = "default",
  prose = false,
  mono = false,
  tabular = false,
  eyebrow = false,
  truncate = false,
  clamp,
  style,
  children,
  ...rest
}: TextProps) {
  return (
    <Element
      {...rest}
      {...stylex.props(
        styles.root,
        sizeStyles[size],
        weightStyles[weight],
        toneStyles[tone],
        prose && styles.prose,
        mono && styles.mono,
        tabular && styles.tabular,
        eyebrow && styles.eyebrow,
        truncate && styles.truncate,
        clamp === 2 && styles.clamp2,
        clamp === 3 && styles.clamp3,
        style,
      )}
    >
      {children}
    </Element>
  );
}
