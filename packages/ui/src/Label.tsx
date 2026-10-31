import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * The accessible name for a control.
 *
 * Always rendered as a real `<label>` with `htmlFor` rather than as styled text,
 * because a real label also expands the control's hit area: clicking the word
 * "Temperature" focuses the slider next to it.
 */

const label = cva(
  [
    // Baseline-ish alignment for the required marker without a magic offset.
    "inline-flex items-center gap-1",
    // Muted rather than full ink: the label names the control and the value inside
    // it is the thing to read.
    "text-muted-foreground",
    // Medium rather than regular so a label is distinguishable from the help
    // text below it at a glance, without shouting like semibold does.
    "font-medium",
    // A label sits directly above its control, so it should not stretch the row
    // it is in.
    "self-start",
  ],
  {
    variants: {
      size: {
        sm: "text-caption",
        md: "text-body-dense",
        lg: "text-body",
      },
    },
    defaultVariants: { size: "md" },
  },
);

export type LabelSize = NonNullable<VariantProps<typeof label>["size"]>;

export type LabelProps = Omit<React.ComponentPropsWithRef<"label">, "className"> &
  VariantProps<typeof label> & {
    /** The `id` of the control this names. */
    htmlFor?: string | undefined;
    /**
     * Marks the control as required. Renders an asterisk for sighted users and
     * the word "required" for screen readers, because an asterisk alone is a
     * convention rather than an accessible cue, and color alone is never enough.
     */
    required?: boolean;
    className?: string;
  };

export function Label({
  htmlFor,
  required = false,
  size,
  className,
  children,
  ...rest
}: LabelProps) {
  return (
    <label {...rest} htmlFor={htmlFor} className={cn(label({ size }), className)}>
      {children}
      {required ? (
        <>
          {/*
            Danger tone draws the eye, but the adjacent visually hidden word is
            what actually conveys the requirement, so this is decoration only.
            `select-none` keeps the glyph out of a copied selection, since it is
            punctuation rather than content.
          */}
          <span aria-hidden="true" className="text-danger-foreground select-none leading-none">
            *
          </span>
          <VisuallyHidden>(required)</VisuallyHidden>
        </>
      ) : null}
    </label>
  );
}
