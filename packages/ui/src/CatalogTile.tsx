import { cn } from "./cn";
import { IconTile } from "./IconTile";

/**
 * One choice in a catalog of many: a glyph, a name, a short note on how it is set up, and
 * a two-line description. Pressing it picks it.
 *
 * A button with `aria-pressed`, not a link and not a radio: picking one opens the form for
 * it beside the catalog without leaving the page, and pressing another swaps the form. The
 * picked tile also differs in fill and border, so the state is not colour alone.
 */

export type CatalogTileProps = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "className" | "children" | "type"
> & {
  name: string;
  /** What setting it up asks for, in a few words: "Sign in", "API key". */
  note: string;
  description: string;
  /** The tile's glyph: one letter, or an `Icon`. */
  mark: React.ReactNode;
  /** This is the one picked. */
  pressed?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function CatalogTile({
  name,
  note,
  description,
  mark,
  pressed = false,
  className,
  ...rest
}: CatalogTileProps) {
  return (
    <button
      {...rest}
      type="button"
      aria-pressed={pressed}
      className={cn(
        "flex w-full min-w-0 items-start gap-3 px-4 py-3 text-start cursor-pointer",
        "rounded-lg border border-border-default bg-surface text-foreground",
        "transition-[background-color,border-color] duration-instant ease-out",
        "hover:bg-surface-hover",
        "aria-pressed:bg-surface-selected aria-pressed:border-border-strong",
        "outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
        className,
      )}
    >
      <IconTile>{mark}</IconTile>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-baseline justify-between gap-2">
          <span className="font-sans text-body-strong">{name}</span>
          <span className="shrink-0 whitespace-nowrap font-sans text-caption text-subtle-foreground">
            {note}
          </span>
        </span>
        <span className="line-clamp-2 font-sans text-caption text-muted-foreground">
          {description}
        </span>
      </span>
    </button>
  );
}
