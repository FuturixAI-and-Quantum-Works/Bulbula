import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A responsive grid whose columns drop away as the space narrows.
 *
 * Exists because a row of tiles, or two halves of a form, has to be one column on a
 * phone and several on a desktop, and `Row` can only wrap items to their own width, which
 * leaves a ragged last line. `Grid` gives every cell the same width instead: it fits as
 * many columns as the container holds at the chosen minimum, then shares what is left.
 *
 * `columns` names the narrowest a cell may be, by what it holds, not by a pixel width.
 * Each is a `--spacing-column-*` token read through `min(100%, …)`, so a minimum wider
 * than the screen shrinks to the screen. A bare `minmax(28rem, 1fr)` overflows a 390px
 * phone and puts a horizontal scrollbar on the whole page.
 *
 * The class strings are written out in full. The Tailwind scanner reads source text, so a
 * class assembled from a variable would emit no CSS (AGENTS.md section 3).
 */

const grid = cva("grid min-w-0", {
  variants: {
    columns: {
      /** A stat tile. */
      xs: "grid-cols-[repeat(auto-fit,minmax(min(100%,var(--spacing-column-xs)),1fr))]",
      /** Two short fields side by side. */
      sm: "grid-cols-[repeat(auto-fit,minmax(min(100%,var(--spacing-column-sm)),1fr))]",
      /** A tile with a title, a line and a badge. */
      md: "grid-cols-[repeat(auto-fit,minmax(min(100%,var(--spacing-column-md)),1fr))]",
      /** A list card, or one half of a form. */
      lg: "grid-cols-[repeat(auto-fit,minmax(min(100%,var(--spacing-column-lg)),1fr))]",
      /** A card holding a list of rows. */
      xl: "grid-cols-[repeat(auto-fit,minmax(min(100%,var(--spacing-column-xl)),1fr))]",
    },
    gap: {
      sm: "gap-2",
      md: "gap-3",
      lg: "gap-4",
      xl: "gap-6",
      xxl: "gap-8",
    },
    align: {
      /** Cells keep their own height, so a short card is not stretched to its neighbour. */
      start: "items-start",
      stretch: "items-stretch",
    },
  },
  defaultVariants: { gap: "lg", align: "stretch" },
});

export type GridColumns = NonNullable<VariantProps<typeof grid>["columns"]>;
export type GridGap = NonNullable<VariantProps<typeof grid>["gap"]>;

/**
 * Attributes are typed against `HTMLElement` rather than a concrete element so `as`
 * stays sound, since handler parameters are checked contravariantly.
 */
export type GridProps = Omit<React.HTMLAttributes<HTMLElement>, "className" | "color"> &
  Omit<VariantProps<typeof grid>, "columns"> & {
    /** The narrowest a cell may be. Required: a grid with no minimum has no columns. */
    columns: GridColumns;
    /**
     * `ul` and `ol` for a grid of items that is really a list, so a screen reader
     * announces the count. The caller then needs `list-none m-0 p-0` and `li` children.
     */
    as?: "div" | "section" | "ul" | "ol";
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function Grid({
  as: Element = "div",
  columns,
  gap,
  align,
  className,
  children,
  ...rest
}: GridProps) {
  return (
    <Element {...rest} className={cn(grid({ columns, gap, align }), className)}>
      {children}
    </Element>
  );
}
