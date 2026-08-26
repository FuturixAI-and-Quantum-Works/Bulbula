import * as stylex from "@stylexjs/stylex";
import type { PolymorphicProps } from "./style-props";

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

const styles = stylex.create({
  root: {
    // A 1px box rather than zero size: some screen readers skip elements with
    // no layout box at all, and clipping handles the visual removal.
    position: "absolute",
    width: 1,
    height: 1,
    // `clip-path` is what actually hides it in current browsers; the legacy
    // `clip` rect stays for older assistive technology that still honours it.
    clipPath: "inset(50%)",
    clip: "rect(0 0 0 0)",
    overflow: "hidden",
    // Without this, a long label collapses to one character per line and some
    // readers announce it letter by letter.
    whiteSpace: "nowrap",
    // A clipped element still participates in layout, so it can otherwise push
    // its siblings apart by a pixel and add a stray gap to a flex row.
    margin: -1,
    padding: 0,
    borderWidth: 0,
  },
});

export type VisuallyHiddenProps = PolymorphicProps<"span"> & {
  /**
   * The element to render. `span` suits inline label text; `div` is for the
   * rare block-level case such as a hidden live region.
   */
  as?: "span" | "div" | "legend";
};

export function VisuallyHidden({
  as: Element = "span",
  style,
  children,
  ...rest
}: VisuallyHiddenProps) {
  return (
    <Element {...rest} {...stylex.props(styles.root, style)}>
      {children}
    </Element>
  );
}
