import { cn } from "./cn";
import { Heading } from "./Heading";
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
  /** A muted glyph above the title. Decorative, so it carries no meaning alone. */
  icon?: React.ReactNode;
  /** The way forward. A primary button, sometimes with a secondary beside it. */
  action?: React.ReactNode;
  /** Less vertical room, for an empty state nested inside a panel. */
  compact?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function EmptyState({
  title,
  description,
  icon,
  action,
  compact = false,
  className,
  ...rest
}: EmptyStateProps) {
  return (
    <div
      {...rest}
      className={cn(
        "flex flex-col items-center text-center gap-3 px-4",
        // Inside a card or panel that already has its own padding.
        compact ? "py-8" : "py-16",
        className,
      )}
    >
      {icon === undefined ? null : (
        <div
          className="flex items-center justify-center size-control-lg rounded-full bg-background-sunken text-subtle-foreground mb-1"
          aria-hidden="true"
        >
          {icon}
        </div>
      )}
      <Heading level={2} size="sm">
        {title}
      </Heading>
      {description === undefined ? null : (
        // Narrower than the reading measure: a centered paragraph is hard to
        // scan past a few lines, so the constraint keeps it to two or three.
        <Text tone="muted" size="sm" className="max-w-lg">
          {description}
        </Text>
      )}
      {action === undefined ? null : (
        <div className="flex flex-wrap justify-center gap-2 mt-2">{action}</div>
      )}
    </div>
  );
}
