"use client";

import * as RadixCollapsible from "@radix-ui/react-collapsible";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";

/**
 * A heading that shows or hides the content under it.
 *
 * For content that is real but rarely wanted, such as a list of things that are not
 * available yet: collapsed it costs one line, and the count on that line says what is
 * inside without opening it. Not for anything the user needs to act on, which belongs
 * on the page in the open.
 *
 * On Radix so the trigger is a real button that owns `aria-expanded` and
 * `aria-controls`, and Enter and Space toggle it. The chevron turns rather than
 * swapping glyphs, so the control reads as one thing changing state.
 */

export type DisclosureProps = {
  /** What is inside, in a few words. Always visible. */
  label: string;
  /** Short text after the label, usually a count. Always visible. */
  meta?: string;
  /** Open when provided. Controlled together with `onOpenChange`. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Initially open when uncontrolled. Defaults to closed. */
  defaultOpen?: boolean;
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Disclosure({
  label,
  meta,
  open,
  onOpenChange,
  defaultOpen = false,
  children,
  className,
}: DisclosureProps) {
  return (
    <RadixCollapsible.Root
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
      defaultOpen={defaultOpen}
      className={cn("min-w-0", className)}
    >
      <RadixCollapsible.Trigger
        className={cn(
          "group flex w-full items-center gap-2 min-h-control-md px-1 rounded-sm",
          "cursor-pointer select-none text-left",
          "transition-colors duration-instant ease-out hover:bg-surface-hover",
          "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        )}
      >
        <Icon
          icon={ArrowDown01Icon}
          size="sm"
          className="text-muted-foreground transition-transform duration-fast ease-out group-data-[state=closed]:-rotate-90"
        />
        <span className="text-sm font-medium text-foreground">{label}</span>
        {meta === undefined ? null : (
          <span className="text-xs text-subtle-foreground tabular-nums">{meta}</span>
        )}
      </RadixCollapsible.Trigger>
      <RadixCollapsible.Content className="pt-3">{children}</RadixCollapsible.Content>
    </RadixCollapsible.Root>
  );
}
