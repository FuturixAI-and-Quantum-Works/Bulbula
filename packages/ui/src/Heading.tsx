import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { font, fontSize, fontWeight, letterSpacing, lineHeight } from "@voxai/tokens/type.stylex";
import { media } from "@voxai/tokens/media.stylex";
import type { ContainerProps } from "./style-props";

/**
 * Headings. The only primitive that renders `h1` through `h6`.
 *
 * `level` and `size` are separate props, which matters for accessibility: the
 * heading level has to follow the document outline so a screen reader can
 * navigate by structure, while the visual size follows the layout. A subsection
 * heading that needs to look small is still an `h3`, and a page title inside a
 * dialog is still visually large even though it may be an `h2`.
 *
 * Larger sizes get tighter line height and negative tracking, because display
 * text set at body-copy metrics looks loose and unfinished.
 */

const styles = stylex.create({
  root: {
    margin: 0,
    fontFamily: font.sans,
    color: color.text,
    overflowWrap: "anywhere",
    // Avoid a heading breaking with one short word alone on the last line.
    textWrap: "balance",
  },

  sm: {
    fontSize: fontSize.lg,
    lineHeight: lineHeight.snug,
    letterSpacing: letterSpacing.normal,
  },
  md: {
    fontSize: fontSize.xl,
    lineHeight: lineHeight.snug,
    letterSpacing: letterSpacing.tight,
  },
  lg: {
    fontSize: { default: fontSize.xl, [media.md]: fontSize.xxl },
    lineHeight: lineHeight.snug,
    letterSpacing: letterSpacing.tight,
  },
  xl: {
    fontSize: { default: fontSize.xxl, [media.md]: fontSize.xxxl },
    lineHeight: lineHeight.tight,
    letterSpacing: letterSpacing.tighter,
  },
  display: {
    fontSize: { default: fontSize.xxxl, [media.md]: fontSize.display },
    lineHeight: lineHeight.tight,
    letterSpacing: letterSpacing.tighter,
  },

  medium: { fontWeight: fontWeight.medium },
  semibold: { fontWeight: fontWeight.semibold },
  bold: { fontWeight: fontWeight.bold },

  toneDefault: { color: color.text },
  toneMuted: { color: color.textMuted },
  toneInherit: { color: "inherit" },

  truncate: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;
export type HeadingSize = "sm" | "md" | "lg" | "xl" | "display";
export type HeadingWeight = "medium" | "semibold" | "bold";
export type HeadingTone = "default" | "muted" | "inherit";

const sizeStyles = {
  sm: styles.sm,
  md: styles.md,
  lg: styles.lg,
  xl: styles.xl,
  display: styles.display,
} satisfies Record<HeadingSize, stylex.StyleXStyles>;

const weightStyles = {
  medium: styles.medium,
  semibold: styles.semibold,
  bold: styles.bold,
} satisfies Record<HeadingWeight, stylex.StyleXStyles>;

const toneStyles = {
  default: styles.toneDefault,
  muted: styles.toneMuted,
  inherit: styles.toneInherit,
} satisfies Record<HeadingTone, stylex.StyleXStyles>;

/**
 * Default visual size per level, so `<Heading level={2}>` looks right without
 * a size prop. Override `size` when the layout needs something else, and the
 * document outline stays intact either way.
 */
const defaultSizeForLevel = {
  1: "xl",
  2: "lg",
  3: "md",
  4: "sm",
  5: "sm",
  6: "sm",
} satisfies Record<HeadingLevel, HeadingSize>;

export type HeadingProps = Omit<ContainerProps, "children"> & {
  /** Document outline position. Pick this from the page structure, not the look. */
  level: HeadingLevel;
  /** Visual size. Defaults to the conventional size for the level. */
  size?: HeadingSize;
  weight?: HeadingWeight;
  tone?: HeadingTone;
  truncate?: boolean;
  children: React.ReactNode;
};

export function Heading({
  level,
  size,
  weight = "semibold",
  tone = "default",
  truncate = false,
  style,
  children,
  ...rest
}: HeadingProps) {
  const Element = `h${level}` as const;
  const resolvedSize = size ?? defaultSizeForLevel[level];

  return (
    <Element
      {...rest}
      {...stylex.props(
        styles.root,
        sizeStyles[resolvedSize],
        weightStyles[weight],
        toneStyles[tone],
        truncate && styles.truncate,
        style,
      )}
    >
      {children}
    </Element>
  );
}
