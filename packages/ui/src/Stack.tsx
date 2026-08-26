import * as stylex from "@stylexjs/stylex";
import { space } from "@voxai/tokens/space.stylex";
import type { PolymorphicProps } from "./style-props";

/**
 * Vertical layout. The workhorse primitive: most of a page is a `Stack` of
 * sections, each a `Stack` of rows.
 *
 * Gap is a token scale rather than a free number, so vertical rhythm stays
 * consistent across screens built by different people at different times. If a
 * layout seems to need a gap between two steps, the answer is almost always one
 * of the two existing steps, not a new value.
 */

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
  },
  gapNone: { gap: 0 },
  gapXs: { gap: space.xs },
  gapSm: { gap: space.sm },
  gapMd: { gap: space.md },
  gapLg: { gap: space.lg },
  gapXl: { gap: space.xl },
  gapXxl: { gap: space.xxl },
  gapXxxl: { gap: space.xxxl },

  alignStart: { alignItems: "flex-start" },
  alignCenter: { alignItems: "center" },
  alignEnd: { alignItems: "flex-end" },
  alignStretch: { alignItems: "stretch" },

  justifyStart: { justifyContent: "flex-start" },
  justifyCenter: { justifyContent: "center" },
  justifyEnd: { justifyContent: "flex-end" },
  justifyBetween: { justifyContent: "space-between" },

  /** Fill the available cross-axis space. Common enough to deserve a prop. */
  grow: { flexGrow: 1 },
});

export type StackGap = "none" | "xs" | "sm" | "md" | "lg" | "xl" | "xxl" | "xxxl";
export type StackAlign = "start" | "center" | "end" | "stretch";
export type StackJustify = "start" | "center" | "end" | "between";

/**
 * Variant name to style. `satisfies` rather than an annotation, so the exact
 * style type of each entry survives inference while a missing or misspelled
 * variant is still a compile error.
 */
const gapStyles = {
  none: styles.gapNone,
  xs: styles.gapXs,
  sm: styles.gapSm,
  md: styles.gapMd,
  lg: styles.gapLg,
  xl: styles.gapXl,
  xxl: styles.gapXxl,
  xxxl: styles.gapXxxl,
} satisfies Record<StackGap, stylex.StyleXStyles>;

const alignStyles = {
  start: styles.alignStart,
  center: styles.alignCenter,
  end: styles.alignEnd,
  stretch: styles.alignStretch,
} satisfies Record<StackAlign, stylex.StyleXStyles>;

const justifyStyles = {
  start: styles.justifyStart,
  center: styles.justifyCenter,
  end: styles.justifyEnd,
  between: styles.justifyBetween,
} satisfies Record<StackJustify, stylex.StyleXStyles>;

export type StackProps = PolymorphicProps<"div"> & {
  /**
   * The element to render, so markup stays semantic without a second
   * primitive. Limited to elements whose props are compatible with a `div`:
   * a `form` needs its own primitive because its event handlers and attributes
   * genuinely differ.
   */
  as?: "div" | "section" | "article" | "aside" | "header" | "footer" | "main" | "nav";
  /** Space between children, from the spacing scale. Defaults to `md`. */
  gap?: StackGap;
  /** Cross-axis alignment. Defaults to the browser's `stretch`. */
  align?: StackAlign;
  /** Main-axis distribution. */
  justify?: StackJustify;
  /** Grow to fill the parent's main axis. */
  grow?: boolean;
};

export function Stack({
  as: Element = "div",
  gap = "md",
  align,
  justify,
  grow = false,
  style,
  children,
  ...rest
}: StackProps) {
  return (
    <Element
      {...rest}
      {...stylex.props(
        styles.root,
        gapStyles[gap],
        align && alignStyles[align],
        justify && justifyStyles[justify],
        grow && styles.grow,
        style,
      )}
    >
      {children}
    </Element>
  );
}
