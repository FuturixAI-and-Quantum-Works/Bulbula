import * as stylex from "@stylexjs/stylex";
import type { PolymorphicProps } from "./style-props";

/**
 * The lowest primitive: a styled block with no appearance of its own.
 *
 * Everything else in the system is built on `Box` or on one of the layout
 * primitives that wrap it. Its only job is to exist so that no feature file
 * ever has to write a bare `<div>`, which is the rule in AGENTS.md that keeps
 * layout out of product code.
 *
 * `Box` deliberately has no visual props. A box with a `padding` prop and a
 * `background` prop is just inline styles with extra steps, and it drifts
 * away from the token scales. Use `Stack`, `Row`, `Card`, or `Surface` when you
 * want an opinion; use `Box` when you need a plain positioning context.
 */

const styles = stylex.create({
  root: {
    // A box that can't accidentally overflow its parent. The single most
    // common layout bug in a flex or grid child is a long unbreakable string
    // forcing the track wider than its container.
    minWidth: 0,
  },
});

export type BoxProps = PolymorphicProps<"div"> & {
  /**
   * The element to render. Use this to keep markup semantic without a second
   * primitive: a `Box` that wraps a page region should be a `section`, and one
   * that groups list items should be a `ul`.
   */
  as?: "div" | "section" | "article" | "aside" | "header" | "footer" | "main" | "nav" | "span";
};

export function Box({ as: Element = "div", style, children, ...rest }: BoxProps) {
  return (
    <Element {...rest} {...stylex.props(styles.root, style)}>
      {children}
    </Element>
  );
}
