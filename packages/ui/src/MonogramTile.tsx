import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * The first letter of a name in a small square, for a thing that has no mark of its own.
 *
 * `IconTile` holds a glyph or a letter at one size. This is the letter alone, set in the
 * display serif, at the three sizes a name appears at: beside a list entry, at the head
 * of a row, and as the identity of the panel that is about it. Drawn from the name
 * itself so a caller cannot pass a letter that disagrees with the label beside it.
 *
 * Decorative: the name always sits next to it.
 */

const tile = cva(
  [
    "inline-flex shrink-0 select-none items-center justify-center",
    "border border-border-default bg-background-sunken text-foreground",
    "font-display font-medium leading-none",
  ],
  {
    variants: {
      /** `sm` heads a group in a list, `md` leads a row, `lg` is the identity of a panel. */
      size: {
        sm: "size-5 rounded-xs text-xs",
        md: "size-9 rounded-md text-lg",
        lg: "size-14 rounded-lg text-2xl",
      },
      /** For an entry that cannot be used yet: present, and quieter than its neighbours. */
      dimmed: {
        true: "opacity-70",
        false: "",
      },
    },
    defaultVariants: { size: "md", dimmed: false },
  },
);

export type MonogramTileSize = NonNullable<VariantProps<typeof tile>["size"]>;

export type MonogramTileProps = {
  /** The name the letter is taken from. */
  name: string;
  size?: MonogramTileSize;
  dimmed?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function MonogramTile({ name, size, dimmed, className }: MonogramTileProps) {
  const [first] = Array.from(name.trim());
  return (
    <span aria-hidden="true" className={cn(tile({ size, dimmed }), className)}>
      {first?.toUpperCase() ?? ""}
    </span>
  );
}
