import { cn } from "./cn";

/**
 * The actions of a `Drawer` panel, held at the bottom edge while its content scrolls.
 *
 * `Drawer` scrolls as one piece, so a button at the end of a long form would sit below
 * the fold. This pins the row to the panel's bottom with a rule above it, on the panel's
 * own surface, so the primary action is always in reach. Actions are right-aligned and
 * wrap on a narrow panel; it takes the buttons, not the behaviour.
 */

export type SheetFooterProps = {
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SheetFooter({ children, className }: SheetFooterProps) {
  return (
    <div
      className={cn(
        "sticky bottom-0 mt-auto flex flex-wrap items-center justify-end gap-3",
        "border-t border-border-default bg-surface-raised p-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
