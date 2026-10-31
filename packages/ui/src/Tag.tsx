import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A flat pill naming one thing: a column of a contact list, an answer a call can
 * collect, a short fact about a setting.
 *
 * Distinct from `Badge`, which is a raised pill that labels a state. A tag has no
 * tone and no shadow: a row of six of them beside a heading should read as a list of
 * names rather than six competing statuses. `mono` is for a token the user types back
 * somewhere, such as a column written `{name}`, where the exact characters matter.
 */

const tag = cva(
  [
    "inline-flex items-center gap-1 shrink-0 max-w-full",
    "rounded-pill border bg-surface text-foreground whitespace-nowrap",
    "[&_svg]:size-3.5 [&_svg]:shrink-0",
  ],
  {
    variants: {
      /** `sm` is 24px, for a row of facts. `md` is 28px, for a name the user will reuse. */
      size: {
        sm: "h-6 px-2 border-border-default",
        md: "h-7 px-3 border-border-strong",
      },
      mono: {
        true: "font-mono text-caption",
        false: "font-sans text-caption font-medium",
      },
    },
    defaultVariants: { size: "sm", mono: false },
  },
);

export type TagSize = NonNullable<VariantProps<typeof tag>["size"]>;

export type TagProps = Omit<React.HTMLAttributes<HTMLSpanElement>, "className" | "color"> &
  VariantProps<typeof tag> & {
    /** An icon before the label. Decorative. */
    startIcon?: React.ReactNode;
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function Tag({ size, mono, startIcon, className, children, ...rest }: TagProps) {
  return (
    <span {...rest} className={cn(tag({ size, mono }), className)}>
      {startIcon === undefined ? null : <span aria-hidden="true">{startIcon}</span>}
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}
