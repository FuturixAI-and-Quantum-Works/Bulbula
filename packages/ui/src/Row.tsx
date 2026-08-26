import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * Horizontal layout. The counterpart to `Stack`, and the reason no feature file
 * ever needs to write `display: flex` by hand.
 *
 * `wrap` defaults to true. An unwrapped row is the most common source of
 * horizontal overflow on a narrow screen, and a row of controls that wraps onto
 * a second line is nearly always better than one that gets cut off. Opt out
 * explicitly when the row genuinely must stay on one line.
 */

const row = cva("flex flex-row min-w-0", {
  variants: {
    gap: {
      none: "gap-0",
      xs: "gap-1",
      sm: "gap-2",
      md: "gap-3",
      lg: "gap-4",
      xl: "gap-6",
      xxl: "gap-8",
    },
    align: {
      start: "items-start",
      center: "items-center",
      end: "items-end",
      stretch: "items-stretch",
      /** Align to the text baseline, for a label sitting next to a large number. */
      baseline: "items-baseline",
    },
    justify: {
      start: "justify-start",
      center: "justify-center",
      end: "justify-end",
      between: "justify-between",
    },
    wrap: {
      true: "flex-wrap",
      false: "flex-nowrap",
    },
    grow: {
      true: "grow",
      false: "",
    },
    /**
     * Collapse to a column on narrow screens. A toolbar of three controls side
     * by side at 1200px has to become a stack at 380px, and doing it here keeps
     * that decision out of every call site.
     */
    stackOnMobile: {
      true: "max-md:flex-col max-md:items-stretch",
      false: "",
    },
  },
  defaultVariants: {
    gap: "md",
    align: "center",
    wrap: true,
    grow: false,
    stackOnMobile: false,
  },
});

export type RowGap = NonNullable<VariantProps<typeof row>["gap"]>;
export type RowAlign = NonNullable<VariantProps<typeof row>["align"]>;
export type RowJustify = NonNullable<VariantProps<typeof row>["justify"]>;

/**
 * Attributes are typed against `HTMLElement` rather than a concrete element so
 * `as` stays sound, since handler parameters are checked contravariantly.
 */
export type RowProps = Omit<React.HTMLAttributes<HTMLElement>, "className" | "color"> &
  VariantProps<typeof row> & {
    as?: "div" | "section" | "header" | "footer" | "nav" | "span";
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function Row({
  as: Element = "div",
  gap,
  align,
  justify,
  wrap,
  grow,
  stackOnMobile,
  className,
  children,
  ...rest
}: RowProps) {
  return (
    <Element
      {...rest}
      className={cn(row({ gap, align, justify, wrap, grow, stackOnMobile }), className)}
    >
      {children}
    </Element>
  );
}
