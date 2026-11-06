"use client";

import { useRef } from "react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import * as RadixPopover from "@radix-ui/react-popover";
import { cn } from "./cn";
import { Icon } from "./Icon";
import { Input } from "./Input";

/**
 * A search field over a scrolling list of choices, in a panel that opens from a button:
 * the model picker on a stack row.
 *
 * Separate from `Popover`, whose panel is padded for a sentence of explanation and does
 * not trap focus. A picker is a small task with a search field, a long list and a
 * footer, and it has to hold keyboard focus until the person chooses or leaves. On
 * Radix's modal popover for that: focus moves into the search field on open, stays inside
 * while it is open, and returns to the trigger on close; Escape closes it.
 *
 * Arrow keys move through the list. Down from the search field lands on the first
 * control, Down and Up step between controls, and Up from the first returns to the
 * search field. A field inside the list (a typed model id) keeps its own arrow keys.
 * Choosing, and what the list holds, are the caller's: it renders `PickerOption`s and
 * whatever else belongs, and decides when to close.
 *
 * The search-and-list interaction follows the voice and model pickers of ElevenLabs UI.
 * None of its code is used.
 */

export type PickerPopoverProps = {
  /** The control that opens the panel. Rendered through `asChild`. */
  trigger: React.ReactNode;
  /** Names the panel for assistive technology. */
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Names the search field, which has no visible label. */
  searchLabel: string;
  searchPlaceholder: string;
  query: string;
  onQueryChange: (query: string) => void;
  /** The list: groups of `PickerOption`s and anything else the picker holds. */
  children: React.ReactNode;
  /** A row pinned under the list, such as a link to see everything. */
  footer?: React.ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

const CONTROLS = "button:not([disabled]), a[href]";

/** Where an arrow key goes from `origin`: into the list from the search field, and back out of it. */
function nextControl(
  controls: readonly HTMLElement[],
  search: HTMLElement,
  origin: EventTarget,
  direction: 1 | -1,
): HTMLElement | undefined {
  if (origin === search) return direction === 1 ? controls[0] : undefined;
  const index = controls.findIndex((control) => control === origin);
  return index + direction < 0 ? search : controls[index + direction];
}

export function PickerPopover({
  trigger,
  label,
  open,
  onOpenChange,
  searchLabel,
  searchPlaceholder,
  query,
  onQueryChange,
  children,
  footer,
  side = "bottom",
  align = "end",
  className,
}: PickerPopoverProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const list = listRef.current;
    const search = searchRef.current;
    if (list === null || search === null) return;
    const origin = event.target;
    const isOtherField = origin instanceof HTMLInputElement && origin !== search;
    if (isOtherField) return;

    const controls = Array.from(list.querySelectorAll<HTMLElement>(CONTROLS));
    const direction = event.key === "ArrowDown" ? 1 : -1;
    const next = nextControl(controls, search, origin, direction);
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
  }

  return (
    <RadixPopover.Root modal open={open} onOpenChange={onOpenChange}>
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          aria-label={label}
          onKeyDown={handleKeyDown}
          onOpenAutoFocus={(event) => {
            // Radix would focus the first tabbable thing, which is the search field only
            // while nothing above it is tabbable. Say so outright.
            event.preventDefault();
            searchRef.current?.focus();
          }}
          className={cn(
            // Level with `Popover`: above a `Drawer`, so a picker opened from inside one
            // does not render behind it.
            "z-600 flex flex-col overflow-hidden",
            "w-(--container-form) max-w-(--radix-popover-content-available-width)",
            // On a short screen the panel takes the room there is, and the list scrolls,
            // rather than running off the top with the search field out of reach.
            "max-h-(--radix-popover-content-available-height)",
            "rounded-xl border border-border-default bg-surface-raised text-foreground shadow-xl",
            "font-sans text-sm",
            "outline-none",
            "origin-(--radix-popover-content-transform-origin)",
            "ease-out fill-mode-forwards",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-96 data-[state=open]:duration-fast",
            "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-exit-fast",
            className,
          )}
        >
          <div className="shrink-0 border-b border-border-subtle p-3">
            <Input
              ref={searchRef}
              type="search"
              size="lg"
              aria-label={searchLabel}
              placeholder={searchPlaceholder}
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              startAdornment={<Icon icon={Search01Icon} />}
            />
          </div>
          <div
            ref={listRef}
            className="max-h-(--spacing-palette-list) min-h-0 overflow-y-auto overscroll-contain p-2"
          >
            {children}
          </div>
          {footer === undefined ? null : (
            <div className="shrink-0 border-t border-border-default">{footer}</div>
          )}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
