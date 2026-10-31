import { cn } from "../cn";

/**
 * A finished transcript, laid out as part of the page.
 *
 * `TranscriptView` is for a conversation that is still arriving: it owns a scroll
 * region, pins to the newest turn, and offers a way back down. A finished call has
 * none of those needs, and giving it a fixed-height scroller clips turns mid-line and
 * puts a second scrollbar inside the page's own. This is the document form: no
 * height of its own, so the page scrolls it, and it reads as a column of turns.
 *
 * Still a `log` region so assistive technology names it. It is not a live region by
 * default: nothing arrives, and a live region would be re-announced on every render.
 * Pass `live` while a call is running and the page refreshes under it.
 */

export type TranscriptListProps = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "className" | "children" | "role"
> & {
  children?: React.ReactNode;
  /** Accessible name for the region. Defaults to "Transcript". */
  label?: string;
  /** Announces turns as they are added. Only for a call that is still running. */
  live?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function TranscriptList({
  children,
  label = "Transcript",
  live = false,
  className,
  ...rest
}: TranscriptListProps) {
  return (
    <div
      {...rest}
      role="log"
      aria-label={label}
      aria-live={live ? "polite" : "off"}
      aria-relevant="additions"
      className={cn("flex min-w-0 flex-col gap-3", className)}
    >
      {children}
    </div>
  );
}
