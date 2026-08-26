import { cn } from "./cn";

/**
 * A rule separating content.
 *
 * Renders `<hr>` when it is purely a separator and a labelled group when it
 * carries text, because a divider with a label ("Advanced settings", "or") is
 * a heading for the content below it, and marking it up as an `hr` would hide
 * that from a screen reader.
 *
 * A border here is correct rather than a shadow: this line communicates
 * structure, and the shadows-for-elevation rule only applies to borders that
 * exist to fake depth.
 */

export type DividerProps = {
  /** Defaults to horizontal. */
  orientation?: "horizontal" | "vertical";
  /** A fainter rule, for dividing rows inside an already-bordered card. */
  subtle?: boolean;
  /**
   * Text sitting in the middle of the rule. Changes the markup from `hr` to a
   * labelled group, since a labelled divider names the content that follows.
   */
  label?: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Divider({
  orientation = "horizontal",
  subtle = false,
  label,
  className,
}: DividerProps) {
  if (label !== undefined) {
    return (
      <div
        className={cn("flex items-center gap-3 w-full", className)}
        role="separator"
        aria-label={label}
      >
        <span
          className={cn("h-px grow", subtle ? "bg-border-subtle" : "bg-border-default")}
          aria-hidden="true"
        />
        {/*
          The rules are backgrounds rather than borders here, so the `subtle`
          border colors above do not reach them and each side sets its own fill.
        */}
        <span className="text-xs font-medium text-muted-foreground whitespace-nowrap shrink-0">
          {label}
        </span>
        <span
          className={cn("h-px grow", subtle ? "bg-border-subtle" : "bg-border-default")}
          aria-hidden="true"
        />
      </div>
    );
  }

  return (
    <hr
      className={cn(
        "m-0 shrink-0 border-0",
        orientation === "vertical"
          ? // A vertical rule inside a row of controls needs a minimum height for
            // when the row's items are shorter than the row itself. `1lh` ties
            // that floor to the inherited line box rather than a fixed length.
            "border-l self-stretch min-h-[1lh]"
          : "border-t w-full",
        subtle &&
          (orientation === "vertical" ? "border-l-border-subtle" : "border-t-border-subtle"),
        className,
      )}
      // A vertical rule needs this explicitly; `hr` is announced as a
      // horizontal separator by default.
      aria-orientation={orientation}
    />
  );
}
