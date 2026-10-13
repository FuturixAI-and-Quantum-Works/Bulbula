"use client";

import * as RadixPopover from "@radix-ui/react-popover";
import { cn } from "./cn";

/**
 * A small floating panel opened by a control, holding content the user may read or
 * type into.
 *
 * Distinct from `Tooltip` and `Menu`. A tooltip is hover-only and never holds
 * anything interactive; a menu is a list of actions. A popover is dismissed by an
 * outside click or Escape, keeps focus inside while open, and can hold a sentence of
 * explanation or a field. It is what a "Why?" link or a change-note editor needs:
 * more than a tooltip can safely carry, less than a dialog's full-screen interruption.
 *
 * On Radix for the focus contract: focus moves in on open and returns to the trigger
 * on close, and the trigger carries `aria-expanded` and `aria-controls` without the
 * caller thinking about it.
 */

export type PopoverProps = {
  /**
   * The control that opens the popover. Rendered through `asChild`, so pass a single
   * `Button`, `IconButton` or `TextLink`-like element and it receives the trigger's
   * props instead of being wrapped.
   */
  trigger: React.ReactNode;
  /** What the popover holds. */
  children: React.ReactNode;
  /** Names the panel for assistive technology. Required: a floating region with no name is noise. */
  label: string;
  /** Preferred side. Flips automatically when there is no room. */
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  /** Controlled open state, for a popover another control also opens. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Popover({
  trigger,
  children,
  label,
  side = "bottom",
  align = "start",
  open,
  onOpenChange,
  className,
}: PopoverProps) {
  return (
    <RadixPopover.Root
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
    >
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          aria-label={label}
          className={cn(
            // Above `Dialog` (z-500) and level with `Menu`, since a popover opened from
            // inside a drawer must not render behind it.
            "z-600",
            "w-popover max-w-(--radix-popover-content-available-width)",
            "bg-surface-raised text-foreground rounded-lg border border-border-default shadow-lg p-4",
            "font-sans text-sm text-pretty",
            "outline-none",
            // Grows from the edge nearest the trigger, so the motion points back at the
            // control that opened it. The exit only fades.
            "origin-(--radix-popover-content-transform-origin)",
            "ease-out fill-mode-forwards",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-96 data-[state=open]:duration-fast",
            "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-exit-fast",
            className,
          )}
        >
          {children}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
