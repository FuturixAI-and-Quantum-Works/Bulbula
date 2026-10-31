import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * One calm column, centred in the space it is given.
 *
 * For a step in a short wizard, where the page is one decision at a time and the
 * eye should have a single line to follow down it. A full-width form on a wide
 * monitor puts the label and its field a screen apart. The column fills the space
 * on a phone and stops growing at its measure on a desktop.
 *
 * `form` is the narrow measure of a sign-in or a dialog body; `column` is the roomier
 * one for a list of choices.
 */

const column = cva("flex flex-col w-full min-w-0 mx-auto", {
  variants: {
    size: {
      form: "max-w-(--container-form)",
      column: "max-w-(--container-column)",
    },
    gap: {
      md: "gap-3",
      lg: "gap-4",
      xl: "gap-6",
    },
  },
  defaultVariants: { size: "column", gap: "lg" },
});

export type CenteredColumnProps = Omit<React.HTMLAttributes<HTMLElement>, "className" | "color"> &
  VariantProps<typeof column> & {
    as?: "div" | "section" | "main";
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function CenteredColumn({
  as: Element = "div",
  size,
  gap,
  className,
  children,
  ...rest
}: CenteredColumnProps) {
  return (
    <Element {...rest} className={cn(column({ size, gap }), className)}>
      {children}
    </Element>
  );
}
