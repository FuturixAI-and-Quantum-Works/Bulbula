import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * Vertical layout. The workhorse primitive: most of a page is a `Stack` of
 * sections, each a `Stack` of rows.
 *
 * Gap is a token scale rather than a free number, so vertical rhythm stays
 * consistent across screens built by different people at different times. If a
 * layout seems to need a gap between two steps, the answer is almost always one
 * of the two existing steps, not a new value.
 */

const stack = cva("flex flex-col min-w-0", {
  variants: {
    gap: {
      none: "gap-0",
      xs: "gap-1",
      sm: "gap-2",
      md: "gap-3",
      lg: "gap-4",
      xl: "gap-6",
      xxl: "gap-8",
      xxxl: "gap-12",
    },
    align: {
      start: "items-start",
      center: "items-center",
      end: "items-end",
      stretch: "items-stretch",
    },
    justify: {
      start: "justify-start",
      center: "justify-center",
      end: "justify-end",
      between: "justify-between",
    },
    /** Fill the available main-axis space. Common enough to deserve a prop. */
    grow: {
      true: "grow",
      false: "",
    },
  },
  defaultVariants: { gap: "md", grow: false },
});

export type StackGap = NonNullable<VariantProps<typeof stack>["gap"]>;
export type StackAlign = NonNullable<VariantProps<typeof stack>["align"]>;
export type StackJustify = NonNullable<VariantProps<typeof stack>["justify"]>;

/**
 * Attributes are typed against `HTMLElement` rather than a concrete element so
 * `as` stays sound: an `onCopy` typed for `HTMLDivElement` is not assignable to
 * every element `as` might render, because handler parameters are checked
 * contravariantly.
 */
export type StackProps = Omit<React.HTMLAttributes<HTMLElement>, "className" | "color"> &
  VariantProps<typeof stack> & {
    /**
     * The element to render, so markup stays semantic without a second
     * primitive. A `form` needs its own primitive because its event handlers
     * and attributes genuinely differ.
     *
     * `ul`, `ol`, and `li` are here because a vertical stack of items is very
     * often a real list — a chart legend, a set of statuses — and marking one up
     * as divs costs a screen reader user the item count and list navigation. A
     * caller using them is responsible for the nesting: `li` only inside `ul` or
     * `ol`. Note that a list rendered this way needs `list-none m-0 p-0` from the
     * caller to drop the browser's default marker and indent.
     */
    as?:
      | "div"
      | "section"
      | "article"
      | "aside"
      | "header"
      | "footer"
      | "main"
      | "nav"
      | "ul"
      | "ol"
      | "li";
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function Stack({
  as: Element = "div",
  gap,
  align,
  justify,
  grow,
  className,
  children,
  ...rest
}: StackProps) {
  return (
    <Element {...rest} className={cn(stack({ gap, align, justify, grow }), className)}>
      {children}
    </Element>
  );
}
