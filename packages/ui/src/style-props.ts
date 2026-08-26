import type * as stylex from "@stylexjs/stylex";

/**
 * The single escape hatch every primitive exposes.
 *
 * A primitive owns its own appearance, but a caller still has to be able to
 * place it: the margin between this button and the next one is the parent's
 * business, not the button's. Rather than each component inventing its own
 * `className`/`spacing`/`fullWidth` props, every primitive accepts `style` and
 * spreads it last, so a caller can layer StyleX rules on top.
 *
 * Because this is a StyleX style array rather than a class name or a raw style
 * object, callers still cannot smuggle in a hardcoded hex or pixel value
 * without it being visible in review as a `stylex.create` call in a feature
 * file, which AGENTS.md restricts to genuinely one-off layout.
 */
export type StyleProp = stylex.StyleXStyles;

/**
 * Props shared by every primitive.
 *
 * `style` is intentionally the only visual prop here. Anything else that looks
 * universal (size, tone, spacing) belongs to the specific primitives where it
 * has a real meaning, because a "size" that means height on a button and font
 * size on a heading is two different props wearing one name.
 */
export type BaseProps = {
  /**
   * StyleX styles layered on top of the primitive's own. Applied last, so it
   * wins on any conflicting property.
   */
  style?: StyleProp;
  /** Escape hatch for tests and analytics selectors. */
  "data-testid"?: string;
};

/**
 * Props for a primitive that renders a DOM element, minus the ones the
 * primitive controls itself.
 *
 * `className` and `style` are removed from the underlying element's props on
 * purpose: allowing either would let a caller bypass StyleX entirely and
 * hardcode values, which is the exact thing the design system exists to
 * prevent. `style` is re-added by `BaseProps` as a StyleX style array.
 */
export type PolymorphicProps<Element extends keyof React.JSX.IntrinsicElements> = Omit<
  React.ComponentPropsWithoutRef<Element>,
  "className" | "style" | "color"
> &
  BaseProps;
