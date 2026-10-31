"use client";

import { useEffect, useId, useRef, useState } from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";
import { Input } from "./Input";
import { Kbd } from "./Kbd";
import { Spinner } from "./Spinner";
import { Text } from "./Text";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A keyboard-first launcher: one text field over a grouped list of things to jump
 * to or do.
 *
 * Product-agnostic. It renders whatever groups it is given and reports the choice;
 * what the items are, where they come from, and what selecting one does are the
 * app's business. Filtering is the app's too, because the interesting results
 * (calls, agents) come from a server query, not from a list already in memory.
 *
 * ## Interaction
 *
 * The WAI-ARIA combobox-with-listbox pattern: focus never leaves the text field,
 * and the highlighted row is exposed through `aria-activedescendant`. Arrow keys
 * move (wrapping), Home and End jump, Enter chooses, Escape closes. Hovering a row
 * highlights it, so the pointer and the keyboard share one cursor instead of
 * drawing two. The result count is announced through a live region, since a
 * screen reader hears nothing when a list changes under a field that keeps focus.
 *
 * The overlay, focus trap, scroll lock and focus restoration are Radix's, for the
 * reasons `Dialog` gives. The interaction design follows the command palettes of
 * ElevenLabs UI and cmdk (grouped results, one cursor, hint footer); none of their
 * code is used.
 */

export type CommandItem = {
  id: string;
  label: string;
  /** A second line under the label, such as a phone number's agent. */
  description?: string | undefined;
  /** A leading glyph. Decorative; the label carries the meaning. */
  icon?: React.ReactNode;
  /** A short trailing label, such as a status. */
  trailing?: string | undefined;
  /** Called when the row is chosen. The palette closes itself afterwards. */
  onSelect: () => void;
};

export type CommandGroup = {
  id: string;
  /** The group's heading. Also its accessible name. */
  heading: string;
  items: readonly CommandItem[];
};

export type CommandPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The accessible name of the dialog. Not painted. */
  title: string;
  placeholder: string;
  query: string;
  onQueryChange: (query: string) => void;
  groups: readonly CommandGroup[];
  /** A request is in flight. Shown beside the field; stale results stay on screen. */
  isLoading?: boolean;
  /** What to say when the query matches nothing. */
  emptyMessage: string;
  /** A request failed. Replaces the list, because an empty list would read as "no matches". */
  errorMessage?: string | undefined;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function CommandPalette({
  open,
  onOpenChange,
  title,
  placeholder,
  query,
  onQueryChange,
  groups,
  isLoading = false,
  emptyMessage,
  errorMessage,
  className,
}: CommandPaletteProps) {
  const listboxId = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const flat = groups.flatMap((group) => group.items);
  // An active id that is no longer in the list (the results changed) falls back to
  // the first row, which is where the cursor belongs after any new search.
  const activeIndex = Math.max(
    0,
    flat.findIndex((item) => item.id === activeId),
  );
  const active = flat[activeIndex];

  // Keeps the highlighted row visible while arrowing through a list that scrolls.
  useEffect(() => {
    if (active === undefined) return;
    document.getElementById(optionId(listboxId, active.id))?.scrollIntoView({ block: "nearest" });
  }, [active, listboxId]);

  function choose(item: CommandItem): void {
    onOpenChange(false);
    item.onSelect();
  }

  function move(delta: number): void {
    if (flat.length === 0) return;
    const next = flat[(activeIndex + delta + flat.length) % flat.length];
    if (next !== undefined) setActiveId(next.id);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        move(-1);
        break;
      case "Home":
        event.preventDefault();
        setActiveId(flat[0]?.id ?? null);
        break;
      case "End":
        event.preventDefault();
        setActiveId(flat.at(-1)?.id ?? null);
        break;
      case "Enter":
        // `isComposing`: Enter confirms an IME candidate, it is not a choice.
        if (active !== undefined && !event.nativeEvent.isComposing) {
          event.preventDefault();
          choose(active);
        }
        break;
      default:
        break;
    }
  }

  const hasError = errorMessage !== undefined;
  const announcement = hasError
    ? errorMessage
    : flat.length === 0
      ? emptyMessage
      : `${flat.length} ${flat.length === 1 ? "result" : "results"}`;

  return (
    <RadixDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) setActiveId(null);
        onOpenChange(next);
      }}
    >
      <RadixDialog.Portal>
        <RadixDialog.Overlay
          className={cn(
            "fixed inset-0 z-400 bg-overlay",
            "ease-out fill-mode-forwards",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-normal",
            "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-exit-slow",
          )}
        />
        <RadixDialog.Content
          // The field is the focus target, so Radix's own pick (the first tabbable)
          // is the same element; stated rather than implied.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            // Remembered before focus moves, because there is no `Dialog.Trigger`
            // for Radix to hand focus back to: the palette opens from a global
            // shortcut as often as from a button.
            openerRef.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
            document.getElementById(`${listboxId}-input`)?.focus();
          }}
          onCloseAutoFocus={(event) => {
            // Back to whatever had focus when the palette opened, so a keyboard
            // user is not dropped at the top of the page. Skipped when that
            // element has since left the page (a navigation replaced it).
            const opener = openerRef.current;
            openerRef.current = null;
            if (opener !== null && opener.isConnected) {
              event.preventDefault();
              opener.focus();
            }
          }}
          className={cn(
            "fixed z-500 left-1/2 -translate-x-1/2 top-(--spacing-palette-top)",
            "flex flex-col overflow-hidden",
            "w-(--container-palette) rounded-2xl",
            "bg-surface-raised shadow-xl border border-border-default",
            "outline-none",
            "ease-out fill-mode-forwards",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-96 data-[state=open]:duration-normal",
            "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-98 data-[state=closed]:duration-exit-slow",
            className,
          )}
        >
          <RadixDialog.Title asChild>
            <VisuallyHidden>{title}</VisuallyHidden>
          </RadixDialog.Title>
          <RadixDialog.Description asChild>
            <VisuallyHidden>
              Type to search. Use the up and down arrow keys to move through results, Enter to
              choose one, and Escape to close.
            </VisuallyHidden>
          </RadixDialog.Description>

          {/* The field has no box of its own here: the palette is the box. */}
          <div className="flex items-center gap-3 px-4 min-h-control-lg border-b border-b-border-subtle">
            <span aria-hidden="true" className="flex shrink-0 text-muted-foreground">
              <Icon icon={Search01Icon} size="md" />
            </span>
            <Input
              id={`${listboxId}-input`}
              role="combobox"
              aria-expanded="true"
              aria-controls={listboxId}
              aria-autocomplete="list"
              aria-activedescendant={
                active === undefined || hasError ? undefined : optionId(listboxId, active.id)
              }
              aria-label={title}
              autoComplete="off"
              spellCheck={false}
              placeholder={placeholder}
              value={query}
              onChange={(event) => {
                setActiveId(null);
                onQueryChange(event.target.value);
              }}
              onKeyDown={handleKeyDown}
              wrapperClassName="grow bg-transparent border-0 px-0 focus-within:outline-0 focus-within:border-transparent"
            />
            {isLoading ? <Spinner size="sm" tone="muted" label="Searching" /> : null}
          </div>

          <div
            id={listboxId}
            role="listbox"
            aria-label={title}
            className="overflow-y-auto overscroll-contain max-h-(--spacing-palette-list) p-2"
          >
            {hasError ? (
              <Text size="sm" tone="danger" className="px-3 py-6 text-center">
                {errorMessage}
              </Text>
            ) : flat.length === 0 ? (
              <Text size="sm" tone="muted" className="px-3 py-6 text-center">
                {emptyMessage}
              </Text>
            ) : (
              groups.map((group) =>
                group.items.length === 0 ? null : (
                  <div
                    key={group.id}
                    role="group"
                    aria-labelledby={`${listboxId}-group-${group.id}`}
                    className="flex flex-col"
                  >
                    <Text
                      as="div"
                      id={`${listboxId}-group-${group.id}`}
                      eyebrow
                      size="xs"
                      tone="subtle"
                      className="px-3 pt-3 pb-1"
                    >
                      {group.heading}
                    </Text>
                    {group.items.map((item) => (
                      <div
                        key={item.id}
                        id={optionId(listboxId, item.id)}
                        role="option"
                        aria-selected={item.id === active?.id}
                        onMouseMove={() => {
                          if (item.id !== active?.id) setActiveId(item.id);
                        }}
                        onClick={() => choose(item)}
                        className={cn(
                          "flex items-center gap-3 px-3 min-h-touch rounded-sm cursor-pointer",
                          "text-foreground",
                          item.id === active?.id && "bg-surface-selected",
                        )}
                      >
                        {item.icon === undefined ? null : (
                          <span
                            aria-hidden="true"
                            className="flex items-center justify-center shrink-0 size-5 text-muted-foreground"
                          >
                            {item.icon}
                          </span>
                        )}
                        <span className="flex flex-col min-w-0 grow py-2">
                          <Text as="span" size="md" truncate className="leading-snug">
                            {item.label}
                          </Text>
                          {item.description === undefined ? null : (
                            <Text as="span" size="xs" tone="muted" truncate>
                              {item.description}
                            </Text>
                          )}
                        </span>
                        {item.trailing === undefined ? null : (
                          <Text as="span" size="xs" tone="subtle" className="shrink-0">
                            {item.trailing}
                          </Text>
                        )}
                      </div>
                    ))}
                  </div>
                ),
              )
            )}
          </div>

          <VisuallyHidden as="div" role="status" aria-live="polite">
            {announcement}
          </VisuallyHidden>

          {/* Key hints. Only useful with a keyboard, so touch layouts drop them. */}
          <div
            aria-hidden="true"
            className="flex items-center gap-4 px-4 min-h-control-md border-t border-t-border-subtle max-sm:hidden"
          >
            <span className="flex items-center gap-2">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
              <Text as="span" size="xs" tone="subtle">
                Move
              </Text>
            </span>
            <span className="flex items-center gap-2">
              <Kbd>↵</Kbd>
              <Text as="span" size="xs" tone="subtle">
                Open
              </Text>
            </span>
            <span className="flex items-center gap-2">
              <Kbd>Esc</Kbd>
              <Text as="span" size="xs" tone="subtle">
                Close
              </Text>
            </span>
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/** A DOM id for one option, which `aria-activedescendant` points at. */
function optionId(listboxId: string, itemId: string): string {
  return `${listboxId}-option-${itemId}`;
}
