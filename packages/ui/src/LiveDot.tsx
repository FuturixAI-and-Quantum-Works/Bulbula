import { cn } from "./cn";

/**
 * The pulsing teal dot that marks something happening right now.
 *
 * Exists on its own because a live state is shown in more than one container: inside a
 * `Badge` beside "Running", in front of a contact's "Calling now", at the head of a card
 * that lists the calls on the line. `Status` draws the same dot but only together with
 * its own label, which is the wrong shape for a badge.
 *
 * The ring is the only thing that moves, and it stops under reduced motion, so the dot
 * alone still reads as live. Decorative: the word beside it carries the meaning.
 */

export type LiveDotProps = {
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function LiveDot({ className }: LiveDotProps) {
  return (
    <span aria-hidden="true" className={cn("relative inline-flex size-2 shrink-0", className)}>
      <span className="size-2 rounded-full bg-live" />
      <span className="absolute inset-0 rounded-full bg-live animate-ping animation-duration-[var(--transition-duration-pulse)] motion-reduce:hidden" />
    </span>
  );
}
