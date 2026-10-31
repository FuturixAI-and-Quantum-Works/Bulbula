import { cn } from "./cn";

/**
 * A small bordered square that stands for a thing: an app's glyph or initial in a list
 * row, a card's header or a catalog entry.
 *
 * Neutral on purpose, like `Avatar`: a coloured tile per app would make a list of apps
 * read as a palette. The tile is decorative, since the name always sits beside it.
 */

export type IconTileProps = {
  /** An `Icon`, or a single letter. */
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function IconTile({ children, className }: IconTileProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center size-9",
        "rounded-sm border border-border-default bg-background-sunken",
        "font-sans text-body-strong text-muted-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}
