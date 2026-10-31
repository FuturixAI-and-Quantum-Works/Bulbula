import { cn } from "./cn";

/**
 * A card for what is on the line right now: the calls in progress in one campaign.
 *
 * Teal wash and teal edge, the colour reserved for live. It is a separate primitive
 * rather than a `Card` tone because a live card is allowed exactly one job (listing
 * things that are happening) and a tone on `Card` would be available to every screen
 * that wants a coloured box. The content carries the state too, with a pulsing dot and
 * the word "live", so the tint is never the only channel.
 */

export type LiveCardProps = Omit<React.HTMLAttributes<HTMLElement>, "className" | "color"> & {
  as?: "div" | "section" | "aside";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function LiveCard({ as: Element = "section", className, children, ...rest }: LiveCardProps) {
  return (
    <Element
      {...rest}
      className={cn(
        "min-w-0 rounded-xl border border-live-border bg-live-subtle px-6 py-5",
        className,
      )}
    >
      {children}
    </Element>
  );
}
