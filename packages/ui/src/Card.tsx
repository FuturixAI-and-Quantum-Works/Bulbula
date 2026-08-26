import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, shadow, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import type { ContainerProps } from "./style-props";

/**
 * A raised surface holding related content.
 *
 * Elevation comes from layered shadows rather than a border, because a border
 * used only to fake depth reads as a hard outline while a two-layer shadow
 * reads as an object sitting above the page. Cards that need a real edge (a
 * selected state, a danger tone) get a border because there the border carries
 * meaning.
 *
 * Padding and radius are chosen so nested corners stay concentric: a `md`
 * padded card at `radius.lg` (12px) holds an `sm` control at `radius.sm` (6px),
 * which lands close to the ideal 12 - 12 and reads correctly.
 */

const styles = stylex.create({
  root: {
    backgroundColor: color.surface,
    borderRadius: radius.lg,
    minWidth: 0,
  },

  paddingNone: { padding: 0 },
  paddingSm: { padding: space.md },
  paddingMd: { padding: space.lg },
  paddingLg: { padding: space.xl },

  /** Resting card. Barely off the page, which is right for a list of many. */
  elevationFlat: {
    boxShadow: shadow.none,
    borderWidth: border.thin,
    borderStyle: "solid",
    borderColor: color.border,
  },
  elevationLow: { boxShadow: shadow.sm },
  elevationMedium: { boxShadow: shadow.md },

  /** Recessed, for a well inside another card. */
  sunken: {
    backgroundColor: color.bgSunken,
    boxShadow: shadow.none,
    borderWidth: border.thin,
    borderStyle: "solid",
    borderColor: color.borderSubtle,
  },

  toneAccent: {
    backgroundColor: color.accentSubtle,
    borderWidth: border.thin,
    borderStyle: "solid",
    borderColor: color.accentBorder,
    boxShadow: shadow.none,
  },
  toneDanger: {
    backgroundColor: color.dangerSubtle,
    borderWidth: border.thin,
    borderStyle: "solid",
    borderColor: color.dangerBorder,
    boxShadow: shadow.none,
  },
  toneWarning: {
    backgroundColor: color.warningSubtle,
    borderWidth: border.thin,
    borderStyle: "solid",
    borderColor: color.warningBorder,
    boxShadow: shadow.none,
  },
  toneSuccess: {
    backgroundColor: color.successSubtle,
    borderWidth: border.thin,
    borderStyle: "solid",
    borderColor: color.successBorder,
    boxShadow: shadow.none,
  },

  /**
   * Hover lift for a card that is itself a link or button. Only the shadow
   * changes, never the position: a card that moves on hover shifts the
   * content around it and makes a dense list feel unstable.
   */
  interactive: {
    cursor: "pointer",
    transitionProperty: "box-shadow, border-color",
    transitionDuration: duration.instant,
    transitionTimingFunction: easing.out,
    boxShadow: {
      default: shadow.sm,
      ":hover": shadow.md,
    },
  },

  /** Selected in a list. The border does the work so it survives on any tone. */
  selected: {
    borderWidth: border.thin,
    borderStyle: "solid",
    borderColor: color.accent,
    boxShadow: shadow.sm,
  },
});

export type CardPadding = "none" | "sm" | "md" | "lg";
export type CardElevation = "flat" | "low" | "medium" | "sunken";
export type CardTone = "default" | "accent" | "success" | "warning" | "danger";

const paddingStyles = {
  none: styles.paddingNone,
  sm: styles.paddingSm,
  md: styles.paddingMd,
  lg: styles.paddingLg,
} satisfies Record<CardPadding, stylex.StyleXStyles>;

const elevationStyles = {
  flat: styles.elevationFlat,
  low: styles.elevationLow,
  medium: styles.elevationMedium,
  sunken: styles.sunken,
} satisfies Record<CardElevation, stylex.StyleXStyles>;

const toneStyles = {
  default: null,
  accent: styles.toneAccent,
  success: styles.toneSuccess,
  warning: styles.toneWarning,
  danger: styles.toneDanger,
} satisfies Record<CardTone, stylex.StyleXStyles | null>;

export type CardProps = ContainerProps & {
  as?: "div" | "section" | "article" | "aside" | "li";
  padding?: CardPadding;
  elevation?: CardElevation;
  /** A semantic tone. Overrides elevation styling, since tone implies a border. */
  tone?: CardTone;
  /** Add a hover lift. Only for a card that is genuinely clickable. */
  interactive?: boolean;
  selected?: boolean;
};

export function Card({
  as: Element = "div",
  padding = "md",
  elevation = "low",
  tone = "default",
  interactive = false,
  selected = false,
  style,
  children,
  ...rest
}: CardProps) {
  return (
    <Element
      {...rest}
      {...stylex.props(
        styles.root,
        elevationStyles[elevation],
        paddingStyles[padding],
        toneStyles[tone],
        interactive && styles.interactive,
        selected && styles.selected,
        style,
      )}
    >
      {children}
    </Element>
  );
}
