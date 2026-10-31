import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";
import { Icon } from "./Icon";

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
    "text-caption m-0",
  ],
  {
    variants: {
      tone: {
        muted: "text-subtle-foreground",
        // An alert glyph and a heavier weight join the color, and the control
        // itself gets a thicker border, so an error is never carried by hue alone.
        error: "flex items-center gap-1 font-medium text-danger-foreground",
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
      {tone === "error" ? (
        <>
          <Icon icon={AlertCircleIcon} size="sm" />
          <span className="min-w-0">{children}</span>
        </>
      ) : (
        children
      )}
    </p>
  );
}
