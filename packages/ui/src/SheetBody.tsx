import { cn } from "./cn";

/**
 * The content of a `Drawer` that is a stack of cards, on the sunken surface so the cards
 * lift off the panel instead of dissolving into it.
 *
 * It grows to fill the room between the pinned title and a pinned `SheetFooter`, so the
 * sunken surface runs edge to edge even when the cards are few and the panel is tall.
 */

export type SheetBodyProps = {
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SheetBody({ children, className }: SheetBodyProps) {
  return (
    <div className={cn("flex min-w-0 grow flex-col gap-3 bg-background-sunken p-4", className)}>
      {children}
    </div>
  );
}
