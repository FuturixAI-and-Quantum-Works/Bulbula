import { cn } from "./cn";

/**
 * A key cap: the glyph a shortcut is written with, such as `⌘K` or `Esc`.
 *
 * Exists so a shortcut hint is one consistent object wherever it appears. Set in
 * the data face because a key is a literal, not prose, and it is decoration for a
 * sighted reader only: the control it sits on carries the shortcut for assistive
 * technology through `aria-keyshortcuts`, so the cap itself is hidden from the
 * accessibility tree and a screen reader does not read "command K" twice.
 */

export type KbdProps = {
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Kbd({ children, className }: KbdProps) {
  return (
    <kbd
      aria-hidden="true"
      className={cn(
        "inline-flex items-center justify-center shrink-0",
        "min-w-5 h-5 px-1 rounded-sm",
        "border border-border-default bg-background-sunken",
        "font-mono text-2xs leading-none text-muted-foreground",
        "select-none",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
