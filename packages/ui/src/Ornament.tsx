import { cn } from "./cn";

/**
 * The sound mark: a dot, two rings and a halo of eight points, drawn in the current ink.
 *
 * It sits above the title of a page that has nothing to show yet (the first-run home,
 * a page that cannot be found), where a glyph from the icon set would say "a thing is
 * missing" and this says "a voice goes here". Decorative, so it is hidden from
 * assistive technology; the title beside it carries the meaning.
 *
 * Takes its colour from the text colour of whatever holds it, which is why it has no
 * tone prop.
 */

export type OrnamentProps = {
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Ornament({ className }: OrnamentProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
      className={cn("size-14 shrink-0 text-foreground", className)}
    >
      <circle cx="32" cy="32" r="5" fill="currentColor" stroke="none" />
      <circle cx="32" cy="32" r="11" />
      <circle cx="32" cy="32" r="17" />
      <g fill="currentColor" stroke="none">
        <circle cx="32" cy="7" r="3" />
        <circle cx="57" cy="32" r="3" />
        <circle cx="32" cy="57" r="3" />
        <circle cx="7" cy="32" r="3" />
        <circle cx="49.7" cy="14.3" r="2" />
        <circle cx="49.7" cy="49.7" r="2" />
        <circle cx="14.3" cy="49.7" r="2" />
        <circle cx="14.3" cy="14.3" r="2" />
      </g>
    </svg>
  );
}
