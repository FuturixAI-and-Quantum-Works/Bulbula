import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * Secondary text under a control: a hint about what to enter, or the reason a
 * value was rejected.
 *
 * `HelpText` never wires itself to a control. Association is `Field`'s job,
 * which owns the generated ids and passes `aria-describedby` to the input, so a
 * hint rendered on its own cannot silently become unannounced text.
 */

const helpText = cva(
  [
    // Smaller than body text so it reads as subordinate to the control's label
    // without needing a second color to say so.
    "text-xs m-0",
  ],
  {
    variants: {
      tone: {
        muted: "text-muted-foreground",
        // Paired with the thicker border on the control itself, so the error is
        // never carried by this color alone.
        error: "text-danger-foreground",
      },
    },
    defaultVariants: { tone: "muted" },
  },
);

export type HelpTextTone = NonNullable<VariantProps<typeof helpText>["tone"]>;

export type HelpTextProps = Omit<React.ComponentPropsWithRef<"p">, "className"> &
  VariantProps<typeof helpText> & {
    className?: string;
  };

export function HelpText({ tone, className, children, ...rest }: HelpTextProps) {
  return (
    <p {...rest} className={cn(helpText({ tone }), className)}>
      {children}
    </p>
  );
}
