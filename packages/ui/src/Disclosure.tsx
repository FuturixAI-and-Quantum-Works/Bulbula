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
 *
 * ## Two shapes
 *
 * `inline` is a bare heading row, for a list of leftovers. `panel` is a bordered
 * region with a title, a line saying what is inside, and a summary of what is in it
 * (`adornment`) on the closed row, for an optional part of a form that may already hold
 * something: collapsed, it still shows the three answers a campaign collects. The open
 * body sits on the sunken surface so it reads as the inside of the panel.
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
  /** `inline` is the default. `panel` draws the bordered region described above. */
  variant?: "inline" | "panel";
  /** A line under the label, for `panel`. Says what the part is for. */
  description?: string;
  /** What the part currently holds, shown on the closed row, for `panel`. Usually `Tag`s. */
  adornment?: React.ReactNode;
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
  variant = "inline",
  description,
  adornment,
  children,
  className,
}: DisclosureProps) {
  const isPanel = variant === "panel";

  return (
    <RadixCollapsible.Root
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
      defaultOpen={defaultOpen}
      className={cn(
        "min-w-0",
        isPanel && "rounded-lg border border-border-default bg-surface",
        className,
      )}
    >
      <RadixCollapsible.Trigger
        className={cn(
          "group flex w-full items-center gap-2 min-h-control-md",
          "cursor-pointer select-none text-left",
          "transition-colors duration-instant ease-out hover:bg-surface-hover",
          "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          isPanel ? "gap-3 px-4 py-3 rounded-lg" : "px-1 rounded-sm",
        )}
      >
        {isPanel ? null : (
          <Icon
            icon={ArrowDown01Icon}
            size="sm"
            className="text-muted-foreground transition-transform duration-fast ease-out group-data-[state=closed]:-rotate-90"
          />
        )}
        {isPanel ? (
          <span className="flex min-w-0 grow flex-col gap-0.5">
            <span className="text-body-strong text-foreground">{label}</span>
            {description === undefined ? null : (
              <span className="text-caption text-subtle-foreground">{description}</span>
            )}
          </span>
        ) : (
          <span className="text-sm font-medium text-foreground">{label}</span>
        )}
        {meta === undefined ? null : (
          <span className="text-xs text-subtle-foreground tabular-nums">{meta}</span>
        )}
        {isPanel && adornment !== undefined ? (
          // Hidden once open: the same facts are in the body, and the row then only has
          // to say which way the chevron points.
          <span className="hidden min-w-0 shrink flex-wrap items-center justify-end gap-1 sm:flex group-data-[state=open]:sm:hidden">
            {adornment}
          </span>
        ) : null}
        {isPanel ? (
          <Icon
            icon={ArrowDown01Icon}
            size="sm"
            className="shrink-0 text-muted-foreground transition-transform duration-fast ease-out group-data-[state=open]:rotate-180"
          />
        ) : null}
      </RadixCollapsible.Trigger>
      <RadixCollapsible.Content
        className={cn(
          isPanel
            ? "p-4 border-t border-t-border-subtle bg-background-sunken rounded-b-lg"
            : "pt-3",
        )}
      >
        {children}
      </RadixCollapsible.Content>
    </RadixCollapsible.Root>
  );
}
