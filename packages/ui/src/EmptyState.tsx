import { cn } from "./cn";
import { Heading } from "./Heading";
import { Spinner } from "./Spinner";
import { Text } from "./Text";

/**
 * What a surface shows when it has nothing to show.
 *
 * An empty state is a first-run experience, not an error. A user seeing one has
 * usually just arrived, so it has to answer what this screen is for and what to
 * do next, in that order. "No agents" alone answers neither.
 *
 * `action` is not optional by convention: an empty state with no way forward
 * leaves the user to hunt for the button themselves.
 *
 * A standalone empty state is a centred hairline box with a 32px radius, the title
 * in the display face and the sentence below it muted. A `compact` one draws no box:
 * it sits inside a card whose hairline is already the edge. It never draws the aura:
 * that glow is reserved for voice moments, and a screen that wants one layers it
 * behind this component.
 */

export type EmptyStateProps = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "className" | "children"
> & {
  /** What is missing, as a short noun phrase: "No agents yet". */
  title: string;
  /**
   * What this surface is for and what to do next. Two sentences at most; a
   * centered wall of text does not get read.
   */
  description?: string;
  /**
   * Which kind of nothing this is. They look and announce differently, so a user
   * can tell a deliberately empty page from one that is still working or broken.
   *
   * - `empty`: nothing here yet, and that is normal. A muted glyph.
   * - `processing`: something is on its way, such as a recording being transcribed.
   *   A spinner replaces the glyph and the region is a polite live region.
   * - `error`: it should be here and could not be loaded. A danger-toned glyph, and
   *   the region is an alert.
   */
  variant?: "empty" | "processing" | "error";
  /**
   * A glyph above the title. Decorative, so it carries no meaning alone. Ignored
   * by `processing`, which shows a spinner.
   */
  icon?: React.ReactNode;
  /** The way forward. A primary button, sometimes with a secondary beside it. */
  action?: React.ReactNode;
  /** Less vertical room and no box, for an empty state nested inside a card. */
  compact?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function EmptyState({
  title,
  description,
  variant = "empty",
  icon,
  action,
  compact = false,
  className,
  ...rest
}: EmptyStateProps) {
  const isProcessing = variant === "processing";
  const glyph = isProcessing ? <Spinner size="md" decorative /> : icon;
  return (
    <div
      // A live region only where the state can change under the user. A plain
      // empty list is static and announcing it would be noise.
      role={variant === "error" ? "alert" : isProcessing ? "status" : undefined}
      {...rest}
      className={cn(
        "flex flex-col items-center text-center gap-3 px-6",
        compact ? "py-8" : "py-10 rounded-2xl border border-border-default",
        className,
      )}
    >
      {glyph === undefined ? null : (
        <div
          className={cn(
            "flex items-center justify-center size-control-lg rounded-md border",
            // The tile owns its glyph's size, so a caller's larger icon cannot
            // overflow it. Element-qualified, so it outranks the icon's own class.
            "[&_svg]:size-5",
            variant === "error"
              ? "bg-danger-subtle border-danger-border text-danger-foreground"
              : "bg-surface border-border-default text-foreground",
          )}
          aria-hidden="true"
        >
          {glyph}
        </div>
      )}
      <Heading level={2} size="lg" className="max-w-xs">
        {title}
      </Heading>
      {description === undefined ? null : (
        // Narrower than the reading measure: a centered paragraph is hard to
        // scan past a few lines, so the constraint keeps it to two or three.
        <Text tone="muted" size="sm" className="max-w-sm">
          {description}
        </Text>
      )}
      {action === undefined ? null : (
        <div className="flex flex-wrap justify-center gap-2 mt-2">{action}</div>
      )}
    </div>
  );
}
