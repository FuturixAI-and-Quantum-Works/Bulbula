import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing, transform } from "@voxai/tokens/motion.stylex";
import { font, fontSize, fontWeight, lineHeight } from "@voxai/tokens/type.stylex";
import { Spinner } from "./Spinner";
import type { PolymorphicProps } from "./style-props";

/**
 * The only primitive that renders a `<button>`, apart from `IconButton`.
 *
 * Variants describe intent rather than appearance: a caller asks for the
 * primary action on a screen, not for a blue button. That is what lets a theme
 * change the palette without a single component edit, and it keeps two
 * different developers from picking two different "important" buttons.
 */

const styles = stylex.create({
  root: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,

    // Buttons sit in text flow but must never inherit a paragraph's line
    // height, or their height stops matching the inputs beside them.
    fontFamily: font.sans,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.none,
    // Long button labels next to an icon should not wrap into two lines and
    // break the control height that the size scale guarantees.
    whiteSpace: "nowrap",

    borderRadius: radius.md,
    borderStyle: "solid",
    // Every variant declares a width so the box never changes size between
    // states. A bordered secondary and a solid primary must be the same height,
    // so the solid ones carry a transparent border rather than none.
    borderWidth: border.thin,
    borderColor: "transparent",

    cursor: "pointer",
    // A button's label is a control affordance, not content to select, and a
    // stray double-click should not highlight the word.
    userSelect: "none",
    // Removes the grey flash on tap on iOS, which reads as a rendering bug next
    // to the press animation this component defines itself.
    WebkitTapHighlightColor: "transparent",

    // Named properties rather than `all`: transitioning everything animates
    // layout on any incidental change and costs a paint on every frame.
    transitionProperty: "background-color, border-color, color, transform, box-shadow",
    transitionDuration: duration.instant,
    transitionTimingFunction: easing.out,

    // `position` and `overflow` are here for the loading spinner, which is
    // absolutely positioned over the label so the label can keep reserving its
    // own width.
    position: "relative",
    overflow: "hidden",

    outlineStyle: "none",

    ":focus-visible": {
      // Offset outward so the ring reads against both the button fill and the
      // page behind it, which a ring drawn inside the border cannot do on a
      // solid variant.
      outlineStyle: "solid",
      outlineWidth: border.thick,
      outlineColor: color.focusRing,
      outlineOffset: border.thick,
    },

    ":active": {
      // Exactly `transform.pressScale`. A shared token rather than a local
      // value so every pressable control in the product compresses identically.
      transform: `scale(${transform.pressScale})`,
      transitionDuration: duration.fast,
    },

    ":disabled": {
      cursor: "not-allowed",
      // A disabled control must still be readable: this is a state, not a
      // decoration, and a user needs to know what the button would have done.
      // Each variant supplies its own disabled colors below.
      transform: "none",
    },
  },

  // Heights come from the shared control scale so a button, an input, and a
  // select placed in one row agree to the pixel.
  sizeSm: {
    height: size.controlSm,
    paddingInline: space.md,
    fontSize: fontSize.sm,
    borderRadius: radius.sm,
  },
  sizeMd: {
    height: size.controlMd,
    paddingInline: space.lg,
    fontSize: fontSize.md,
  },
  sizeLg: {
    height: size.controlLg,
    paddingInline: space.xl,
    fontSize: fontSize.lg,
  },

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
      default: color.text,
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

  fullWidth: {
    width: "100%",
  },

  /**
   * Opts out of the press transform. For a button inside a row that is itself
   * animating, or one wrapping a media thumbnail, where a scale on press reads
   * as a glitch rather than as feedback.
   */
  static: {
    ":active": {
      transform: "none",
    },
  },

  /**
   * While loading the button must not fire again, but `disabled` would drop it
   * out of the tab order and move focus somewhere unpredictable mid-request.
   * Blocking pointer events and relying on `aria-busy` keeps focus where the
   * user left it.
   */
  loading: {
    cursor: "progress",
    pointerEvents: "none",
  },

  /**
   * The label stays in the DOM while loading so it keeps reserving its exact
   * width, and only its ink is hidden. Swapping the label out for a spinner
   * instead makes the button jump to a different size mid-click.
   */
  labelHidden: {
    visibility: "hidden",
  },

  spinnerLayer: {
    position: "absolute",
    // Centering via inset rather than a transform, because the button's own
    // press transform would otherwise compose with it.
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },

  icon: {
    display: "inline-flex",
    // An icon must not be squeezed when the label is long, and must not stretch
    // the button when it is short.
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
});

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const variantStyles = {
  primary: styles.primary,
  secondary: styles.secondary,
  ghost: styles.ghost,
  danger: styles.danger,
} satisfies Record<ButtonVariant, stylex.StyleXStyles>;

const sizeStyles = {
  sm: styles.sizeSm,
  md: styles.sizeMd,
  lg: styles.sizeLg,
} satisfies Record<ButtonSize, stylex.StyleXStyles>;

export type ButtonProps = Omit<PolymorphicProps<"button">, "type"> & {
  /** What the action means, not what it looks like. Defaults to `secondary`. */
  variant?: ButtonVariant;
  /** Height from the shared control scale. Defaults to `md`. */
  size?: ButtonSize;
  /**
   * An action is in flight. Keeps the button's width, announces busy state, and
   * stops further presses without disturbing focus.
   */
  loading?: boolean;
  /** Stretch to the container's width, for stacked buttons in a narrow column. */
  fullWidth?: boolean;
  /** Icon before the label. Decorative: the label carries the meaning. */
  startIcon?: React.ReactNode;
  /** Icon after the label, for a control that opens or expands something. */
  endIcon?: React.ReactNode;
  /**
   * Disables the press-scale animation, for a button whose container is already
   * moving.
   */
  static?: boolean;
  /**
   * Defaults to `button`. Explicit because the HTML default is `submit`, which
   * silently submits the nearest form and is almost never what a caller wants.
   */
  type?: "button" | "submit" | "reset";
  /**
   * Replaces the default spinner shown while `loading`. Pass this only when a
   * button needs something other than a spinner, such as a progress percentage.
   */
  loadingIndicator?: React.ReactNode;
};

export function Button({
  variant = "secondary",
  size: controlSize = "md",
  loading = false,
  fullWidth = false,
  startIcon,
  endIcon,
  static: isStatic = false,
  type = "button",
  disabled = false,
  loadingIndicator,
  style,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled}
      // `aria-busy` rather than `aria-disabled`: the control still exists and
      // will work again shortly, which is a different thing from unavailable.
      aria-busy={loading || undefined}
      {...stylex.props(
        styles.root,
        sizeStyles[controlSize],
        variantStyles[variant],
        fullWidth && styles.fullWidth,
        isStatic && styles.static,
        loading && styles.loading,
        style,
      )}
    >
      {startIcon === undefined ? null : (
        <span aria-hidden="true" {...stylex.props(styles.icon, loading && styles.labelHidden)}>
          {startIcon}
        </span>
      )}
      <span {...stylex.props(loading && styles.labelHidden)}>{children}</span>
      {endIcon === undefined ? null : (
        <span aria-hidden="true" {...stylex.props(styles.icon, loading && styles.labelHidden)}>
          {endIcon}
        </span>
      )}
      {loading ? (
        <span aria-hidden="true" {...stylex.props(styles.spinnerLayer)}>
          {/*
            A spinner by default rather than only when a caller supplies one.
            Without it, `loading` hid the label and rendered nothing in its
            place, so the button went blank at the exact moment it most needed
            to show it was working. The spinner is decorative because the
            button already carries `aria-busy`.
          */}
          {loadingIndicator ?? <Spinner size={controlSize === "lg" ? "md" : "sm"} decorative />}
        </span>
      ) : null}
    </button>
  );
}
