import { cn } from "./cn";

/**
 * A block of preformatted text in mono type: a response a tool returned, a request that
 * was sent.
 *
 * Scrolls sideways inside its own box rather than widening the page, and takes focus so a
 * keyboard user can reach the part that is off screen. Whitespace and line breaks are kept,
 * since the shape of a JSON body is part of what the reader is checking.
 */

export type CodeBlockProps = {
  children: string;
  /** Names the region for assistive technology, such as "What the agent would be told". */
  label: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function CodeBlock({ children, label, className }: CodeBlockProps) {
  return (
    <pre
      // A bare `pre` has no role, and a name on a role-less element is not announced.
      role="region"
      tabIndex={0}
      aria-label={label}
      className={cn(
        "m-0 overflow-x-auto whitespace-pre-wrap px-4 py-3",
        "rounded-md border border-border-default bg-background-sunken",
        "font-mono text-mono-data text-foreground",
        "outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
        className,
      )}
    >
      {children}
    </pre>
  );
}
