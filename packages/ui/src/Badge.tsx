import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, space } from "@voxai/tokens/space.stylex";
import { font, fontSize, fontWeight, lineHeight } from "@voxai/tokens/type.stylex";
import type { PolymorphicProps } from "./style-props";

/**
 * A small label for status, counts, and categories.
 *
 * Every tone pairs a tinted background with a border and darker text rather
 * than relying on fill color alone. That is not decoration: a call status
 * badge is often the only signal distinguishing a completed call from a failed
 * one in a long list, and color alone fails for a colorblind user and on a
 * washed-out display. Callers should still pass distinct text per status.
 */

const styles = stylex.create({
  root: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    fontFamily: font.sans,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.none,
    borderWidth: border.thin,
    borderStyle: "solid",
    whiteSpace: "nowrap",
    // Keeps a badge from stretching to fill a flex parent.
    flexShrink: 0,
  },

  sm: {
    fontSize: fontSize.xxs,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderRadius: radius.xs,
  },
  md: {
    fontSize: fontSize.xs,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderRadius: radius.sm,
  },

  /** Pill shape, for counts and tags rather than status. */
  pill: { borderRadius: radius.full },

  toneNeutral: {
    backgroundColor: color.neutralSubtle,
    borderColor: color.neutralBorder,
    color: color.neutralText,
  },
  toneAccent: {
    backgroundColor: color.accentSubtle,
    borderColor: color.accentBorder,
    color: color.accentText,
  },
  toneSuccess: {
    backgroundColor: color.successSubtle,
    borderColor: color.successBorder,
    color: color.successText,
  },
  toneWarning: {
    backgroundColor: color.warningSubtle,
    borderColor: color.warningBorder,
    color: color.warningText,
  },
  toneDanger: {
    backgroundColor: color.dangerSubtle,
    borderColor: color.dangerBorder,
    color: color.dangerText,
  },
  toneInfo: {
    backgroundColor: color.infoSubtle,
    borderColor: color.infoBorder,
    color: color.infoText,
  },

  /** Solid fill, for a badge that has to win attention against a busy row. */
  solid: {
    borderColor: "transparent",
    color: color.textOnSolid,
  },
  solidNeutral: { backgroundColor: color.textMuted },
  solidAccent: { backgroundColor: color.accent },
  solidSuccess: { backgroundColor: color.success },
  solidWarning: { backgroundColor: color.warning },
  solidDanger: { backgroundColor: color.danger },
  solidInfo: { backgroundColor: color.info },
});

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";
export type BadgeSize = "sm" | "md";

const sizeStyles = {
  sm: styles.sm,
  md: styles.md,
} satisfies Record<BadgeSize, stylex.StyleXStyles>;

const subtleToneStyles = {
  neutral: styles.toneNeutral,
  accent: styles.toneAccent,
  success: styles.toneSuccess,
  warning: styles.toneWarning,
  danger: styles.toneDanger,
  info: styles.toneInfo,
} satisfies Record<BadgeTone, stylex.StyleXStyles>;

const solidToneStyles = {
  neutral: styles.solidNeutral,
  accent: styles.solidAccent,
  success: styles.solidSuccess,
  warning: styles.solidWarning,
  danger: styles.solidDanger,
  info: styles.solidInfo,
} satisfies Record<BadgeTone, stylex.StyleXStyles>;

export type BadgeProps = PolymorphicProps<"span"> & {
  tone?: BadgeTone;
  size?: BadgeSize;
  /** Solid fill instead of a subtle tint. */
  solid?: boolean;
  /** Fully rounded. For counts and tags, not status. */
  pill?: boolean;
  /** An icon or dot rendered before the label. */
  startIcon?: React.ReactNode;
};

export function Badge({
  tone = "neutral",
  size = "md",
  solid = false,
  pill = false,
  startIcon,
  style,
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      {...rest}
      {...stylex.props(
        styles.root,
        sizeStyles[size],
        solid ? styles.solid : subtleToneStyles[tone],
        solid && solidToneStyles[tone],
        pill && styles.pill,
        style,
      )}
    >
      {startIcon}
      {children}
    </span>
  );
}
