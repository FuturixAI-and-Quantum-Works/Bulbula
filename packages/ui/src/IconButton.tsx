import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size } from "@voxai/tokens/space.stylex";
import { duration, easing, transform } from "@voxai/tokens/motion.stylex";
import type { PolymorphicProps } from "./style-props";

/**
 * A square button carrying an icon and no visible text.
 *
 * `label` is required rather than optional. An icon-only control with no
 * accessible name is announced as "button" and is unusable with a screen
 * reader, and a required prop is the only way to make that impossible to ship
 * rather than merely discouraged.
 */

const styles = stylex.create({
  root: {
    // `inline-flex` centers the icon without the caller needing to know the
    // icon's intrinsic size.
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",

    // Square: width tracks height so the control stays a circle or a rounded
    // square rather than an oval as the size changes.
    aspectRatio: "1",
    padding: 0,

    borderRadius: radius.md,
    borderStyle: "solid",
    borderWidth: border.thin,
    borderColor: "transparent",

    cursor: "pointer",
    userSelect: "none",
    WebkitTapHighlightColor: "transparent",

    transitionProperty: "background-color, border-color, color, transform",
    transitionDuration: duration.instant,
    transitionTimingFunction: easing.out,

    // The hit-area pseudo-element below is positioned against this.
    position: "relative",
    outlineStyle: "none",

    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: border.thick,
      outlineColor: color.focusRing,
      outlineOffset: border.thick,
    },

    ":active": {
      transform: `scale(${transform.pressScale})`,
      transitionDuration: duration.fast,
    },

    ":disabled": {
      cursor: "not-allowed",
      transform: "none",
    },

    /**
     * Extends the touch target to the 44px minimum without changing the visual
     * box. A dense toolbar needs 32px buttons visually, but a finger still needs
     * 44px to hit reliably, and growing the padding instead would push the icons
     * apart and break the toolbar's rhythm.
     *
     * `min-width`/`min-height` rather than a fixed size, so a button that is
     * already larger than the minimum is not shrunk by this.
     */
    "::after": {
      content: "",
      position: "absolute",
      // Centered on the button regardless of which is bigger, the visual box or
      // the target.
      top: "50%",
      left: "50%",
      translate: "-50% -50%",
      minWidth: size.touchTarget,
      minHeight: size.touchTarget,
      width: "100%",
      height: "100%",
    },
  },

  // Only the visual box changes with size; the hit area above stays at least
  // 44px in every one.
  sizeSm: { height: size.controlSm, borderRadius: radius.sm },
  sizeMd: { height: size.controlMd },
  sizeLg: { height: size.controlLg },

  primary: {
    backgroundColor: {
      default: color.accent,
      ":hover:not(:disabled)": color.accentHover,
      ":active:not(:disabled)": color.accentActive,
      ":disabled": color.neutralSubtle,
    },
    color: {
      default: color.textOnSolid,
      ":disabled": color.textDisabled,
    },
  },

  secondary: {
    backgroundColor: {
      default: color.surface,
      ":hover:not(:disabled)": color.surfaceHover,
      ":active:not(:disabled)": color.surfaceActive,
      ":disabled": color.bgSunken,
    },
    color: {
      default: color.text,
      ":disabled": color.textDisabled,
    },
    borderColor: {
      default: color.border,
      ":hover:not(:disabled)": color.borderStrong,
      ":disabled": color.borderSubtle,
    },
  },

  ghost: {
    backgroundColor: {
      default: "transparent",
      ":hover:not(:disabled)": color.surfaceHover,
      ":active:not(:disabled)": color.surfaceActive,
      ":disabled": "transparent",
    },
    color: {
      default: color.textMuted,
      // Darkens toward primary text on hover, so the affordance is carried by
      // contrast as well as by the background tint.
      ":hover:not(:disabled)": color.text,
      ":disabled": color.textDisabled,
    },
  },

  danger: {
    backgroundColor: {
      default: color.danger,
      ":hover:not(:disabled)": color.dangerHover,
      ":active:not(:disabled)": color.dangerHover,
      ":disabled": color.neutralSubtle,
    },
    color: {
      default: color.textOnSolid,
      ":disabled": color.textDisabled,
    },
  },

  round: {
    borderRadius: radius.full,
  },

  static: {
    ":active": {
      transform: "none",
    },
  },

  loading: {
    cursor: "progress",
    pointerEvents: "none",
  },

  icon: {
    display: "inline-flex",
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
    // Keeps the icon above the hit-area pseudo-element, which would otherwise
    // paint over it.
    position: "relative",
  },
});

export type IconButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type IconButtonSize = "sm" | "md" | "lg";

const variantStyles = {
  primary: styles.primary,
  secondary: styles.secondary,
  ghost: styles.ghost,
  danger: styles.danger,
} satisfies Record<IconButtonVariant, stylex.StyleXStyles>;

const sizeStyles = {
  sm: styles.sizeSm,
  md: styles.sizeMd,
  lg: styles.sizeLg,
} satisfies Record<IconButtonSize, stylex.StyleXStyles>;

export type IconButtonProps = Omit<
  PolymorphicProps<"button">,
  "type" | "aria-label" | "children"
> & {
  /**
   * The control's accessible name, for example "Delete agent". Required, and
   * becomes `aria-label`. Describe the action, not the glyph: "Close", never
   * "X icon".
   */
  label: string;
  /** The glyph. Marked decorative, since `label` is the accessible name. */
  icon: React.ReactNode;
  /** Defaults to `ghost`, the right default for a toolbar or a card action. */
  variant?: IconButtonVariant;
  /** Visual size. The hit area stays at least 44px regardless. Defaults to `md`. */
  size?: IconButtonSize;
  /** Fully round, for a floating action or an avatar-adjacent control. */
  round?: boolean;
  /** An action is in flight. Blocks presses and announces busy state. */
  loading?: boolean;
  /** Disables the press-scale animation. */
  static?: boolean;
  /** Defaults to `button`, since the HTML default of `submit` is rarely intended. */
  type?: "button" | "submit" | "reset";
};

export function IconButton({
  label,
  icon,
  variant = "ghost",
  size: controlSize = "md",
  round = false,
  loading = false,
  static: isStatic = false,
  type = "button",
  disabled = false,
  style,
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled}
      aria-label={label}
      aria-busy={loading || undefined}
      {...stylex.props(
        styles.root,
        sizeStyles[controlSize],
        variantStyles[variant],
        round && styles.round,
        isStatic && styles.static,
        loading && styles.loading,
        style,
      )}
    >
      <span aria-hidden="true" {...stylex.props(styles.icon)}>
        {icon}
      </span>
    </button>
  );
}
