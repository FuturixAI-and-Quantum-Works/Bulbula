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
 * object, a caller still cannot smuggle in a hardcoded hex or pixel value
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
 * Props for a primitive that always renders one specific element.
 *
 * Use this when the element is fixed and has real attributes of its own:
 * `button` has `type` and `disabled`, `input` has `value` and `checked`, `a`
 * has `href`. Those need the exact element's prop types.
 *
 * `className` and `style` are omitted on purpose. Allowing either would let a
 * caller bypass StyleX and hardcode values, which is the exact thing the token
 * layer exists to prevent. `style` is reintroduced by `BaseProps` as a StyleX
 * style array. `color` is omitted because the HTML attribute of that name is
 * long deprecated and would shadow a far more useful prop name.
 */
export type PolymorphicProps<Element extends keyof React.JSX.IntrinsicElements> = Omit<
  React.ComponentPropsWithoutRef<Element>,
  "className" | "style" | "color"
> &
  BaseProps;

/**
 * Props for a layout primitive whose element varies by an `as` prop.
 *
 * Attributes and event handlers are typed against `HTMLElement` rather than a
 * specific element like `HTMLDivElement`, and that is what makes `as` sound: an
 * `onCopy` typed for `HTMLDivElement` is not assignable to the `li` or `p` that
 * `as` might render, because handler parameters are checked contravariantly.
 * Typing against the base `HTMLElement` is assignable to all of them.
 */
export type ContainerProps = Omit<
  React.HTMLAttributes<HTMLElement>,
  "className" | "style" | "color"
> &
  BaseProps;
