import { cn } from "./cn";

/**
 * Text that is available to a screen reader but not painted on screen.
 *
 * This exists because `display: none` and `visibility: hidden` remove content
 * from the accessibility tree as well as from the page, so neither can carry a
 * label. The clip-rect technique keeps the element rendered, and therefore
 * announced, while collapsing it to a point.
 *
 * Used wherever a control's meaning is carried by something other than text:
 * the real `<input>` behind a `Checkbox` or `Switch`, the group name on a
 * `RadioGroup`, and the "required" cue on a `Label`.
 */

/**
 * Tailwind's own `sr-only` is exactly this technique, and it compiles to the
 * same declarations the StyleX version wrote by hand: a 1px box rather than zero
 * size, because some screen readers skip an element with no layout box at all;
 * `clip-path: inset(50%)` to hide it; `white-space: nowrap` so a long label is
 * not collapsed to one character per line and announced letter by letter; and
 * `margin: -1px` so a clipped element that still participates in layout cannot
 * push its siblings apart and add a stray gap to a flex row.
 *
 * The legacy `clip` rect is added on top, because `sr-only` omits it and older
 * assistive technology still honours it.
 */
const visuallyHidden = "sr-only [clip:rect(0_0_0_0)]";

/**
 * `ComponentPropsWithoutRef` rather than `WithRef`, unlike the other primitives:
 * this one renders three different elements, and a `ref` typed for one of them is
 * not assignable to the others. A caller needing a ref should wrap the content in
 * its own element.
 */
export type VisuallyHiddenProps = Omit<React.ComponentPropsWithoutRef<"span">, "className"> & {
  /**
   * The element to render. `span` suits inline label text; `div` is for the
   * rare block-level case such as a hidden live region.
   */
  as?: "span" | "div" | "legend";
  className?: string;
};

export function VisuallyHidden({
  as: Element = "span",
  className,
  children,
  ...rest
}: VisuallyHiddenProps) {
  return (
    <Element {...rest} className={cn(visuallyHidden, className)}>
      {children}
    </Element>
  );
}
