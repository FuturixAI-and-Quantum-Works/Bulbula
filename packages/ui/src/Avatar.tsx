import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A person's or a workspace's initial in a small tile.
 *
 * Neutral on purpose: saffron means the agent is speaking, so an avatar that wore it
 * would put a voice signal on the account menu. A person is a charcoal circle; a
 * workspace is a rounded square on the selected surface, so the two never read as
 * the same kind of thing side by side.
 */

const avatar = cva(
  [
    "inline-flex shrink-0 items-center justify-center select-none",
    "font-sans font-medium leading-none",
  ],
  {
    variants: {
      size: {
        sm: "size-6 text-2xs",
        md: "size-7 text-caption",
        /** A workspace's tile at the head of a summary card. */
        lg: "size-10 text-lg",
      },
      subject: {
        person: "rounded-full bg-accent-solid text-on-accent",
        workspace: "rounded-sm border border-border-default bg-surface-selected text-foreground",
      },
    },
    defaultVariants: { size: "md", subject: "person" },
  },
);

export type AvatarProps = Omit<React.HTMLAttributes<HTMLSpanElement>, "className" | "children"> &
  VariantProps<typeof avatar> & {
    /** The person or workspace. Only its first letter is drawn. */
    name: string;
    /**
     * The name already appears beside the avatar, so a screen reader should skip
     * the tile rather than read the name twice.
     */
    decorative?: boolean;
    className?: string;
  };

export function Avatar({
  name,
  size,
  subject,
  decorative = false,
  className,
  ...rest
}: AvatarProps) {
  const initial = name.trim().charAt(0).toLocaleUpperCase() || "?";
  return (
    <span
      {...rest}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      className={cn(avatar({ size, subject }), className)}
    >
      {initial}
    </span>
  );
}
