import * as stylex from "@stylexjs/stylex";
import { space } from "@voxai/tokens/space.stylex";
import { media } from "@voxai/tokens/media.stylex";
import type { ContainerProps } from "./style-props";

/**
 * Horizontal layout. The counterpart to `Stack`, and the reason no feature file
 * ever needs to write `display: flex` by hand.
 *
 * `wrap` defaults to true. An unwrapped row is the most common source of
 * horizontal overflow on a narrow screen, and a row of controls that wraps onto
 * a second line is nearly always better than one that gets cut off. Opt out
 * explicitly when the row genuinely must stay on one line.
 */

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "row",
    minWidth: 0,
  },
  wrap: { flexWrap: "wrap" },
  nowrap: { flexWrap: "nowrap" },

  gapNone: { gap: 0 },
  gapXs: { gap: space.xs },
  gapSm: { gap: space.sm },
  gapMd: { gap: space.md },
  gapLg: { gap: space.lg },
  gapXl: { gap: space.xl },
  gapXxl: { gap: space.xxl },

  alignStart: { alignItems: "flex-start" },
  alignCenter: { alignItems: "center" },
  alignEnd: { alignItems: "flex-end" },
  alignStretch: { alignItems: "stretch" },
  /** Align to the text baseline, for a label sitting next to a large number. */
  alignBaseline: { alignItems: "baseline" },

  justifyStart: { justifyContent: "flex-start" },
  justifyCenter: { justifyContent: "center" },
  justifyEnd: { justifyContent: "flex-end" },
  justifyBetween: { justifyContent: "space-between" },

  grow: { flexGrow: 1 },

  /**
   * Collapse to a column on narrow screens. A toolbar of three controls side
   * by side at 1200px has to become a stack at 380px, and doing it here keeps
   * that decision out of every call site.
   */
  stackOnMobile: {
    flexDirection: { default: "row", [media.belowMd]: "column" },
    alignItems: { default: null, [media.belowMd]: "stretch" },
  },
});

export type RowGap = "none" | "xs" | "sm" | "md" | "lg" | "xl" | "xxl";
export type RowAlign = "start" | "center" | "end" | "stretch" | "baseline";
export type RowJustify = "start" | "center" | "end" | "between";

const gapStyles = {
  none: styles.gapNone,
  xs: styles.gapXs,
  sm: styles.gapSm,
  md: styles.gapMd,
  lg: styles.gapLg,
  xl: styles.gapXl,
  xxl: styles.gapXxl,
} satisfies Record<RowGap, stylex.StyleXStyles>;

const alignStyles = {
  start: styles.alignStart,
  center: styles.alignCenter,
  end: styles.alignEnd,
  stretch: styles.alignStretch,
  baseline: styles.alignBaseline,
} satisfies Record<RowAlign, stylex.StyleXStyles>;

const justifyStyles = {
  start: styles.justifyStart,
  center: styles.justifyCenter,
  end: styles.justifyEnd,
  between: styles.justifyBetween,
} satisfies Record<RowJustify, stylex.StyleXStyles>;

export type RowProps = ContainerProps & {
  as?: "div" | "section" | "header" | "footer" | "nav" | "span";
  /** Space between children. Defaults to `md`. */
  gap?: RowGap;
  /** Cross-axis alignment. Defaults to `center`, which is right for most rows of controls. */
  align?: RowAlign;
  justify?: RowJustify;
  /** Allow children onto a second line. Defaults to true. */
  wrap?: boolean;
  grow?: boolean;
  /** Become a vertical stack below the `md` breakpoint. */
  stackOnMobile?: boolean;
};

export function Row({
  as: Element = "div",
  gap = "md",
  align = "center",
  justify,
  wrap = true,
  grow = false,
  stackOnMobile = false,
  style,
  children,
  ...rest
}: RowProps) {
  return (
    <Element
      {...rest}
      {...stylex.props(
        styles.root,
        wrap ? styles.wrap : styles.nowrap,
        gapStyles[gap],
        alignStyles[align],
        justify && justifyStyles[justify],
        grow && styles.grow,
        stackOnMobile && styles.stackOnMobile,
        style,
      )}
    >
      {children}
    </Element>
  );
}
