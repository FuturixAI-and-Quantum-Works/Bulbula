import { cn } from "./cn";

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
 * away from the token scales. Use `Stack`, `Row`, or `Card` when you want an
 * opinion; use `Box` when you need a plain positioning context.
 */

/**
 * Attributes are typed against `HTMLElement` rather than a concrete element,
 * and that is what makes `as` sound: an `onCopy` typed for `HTMLDivElement` is
 * not assignable to the `li` or `span` that `as` might render, because handler
 * parameters are checked contravariantly. The base `HTMLElement` is assignable
 * to all of them.
 *
 * `color` is omitted because the HTML attribute of that name is long deprecated
 * and would shadow a far more useful prop name.
 */
export type BoxProps = Omit<React.HTMLAttributes<HTMLElement>, "className" | "color"> & {
  /**
   * The element to render. Use this to keep markup semantic without a second
   * primitive: a `Box` that wraps a page region should be a `section`, and one
   * that groups list items should be a `ul`.
   */
  as?: "div" | "section" | "article" | "aside" | "header" | "footer" | "main" | "nav" | "span";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Box({ as: Element = "div", className, children, ...rest }: BoxProps) {
  return (
    // A box that can't accidentally overflow its parent. The single most common
    // layout bug in a flex or grid child is a long unbreakable string forcing
    // the track wider than its container.
    <Element {...rest} className={cn("min-w-0", className)}>
      {children}
    </Element>
  );
}
