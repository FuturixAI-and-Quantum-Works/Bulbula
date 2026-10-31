"use client";

import * as RadixMenu from "@radix-ui/react-dropdown-menu";
import { ArrowDown01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";

/**
 * A control for choosing several values from a short list.
 *
 * `Select` is native and single-valued on purpose, and a column of checkboxes works
 * until the list is long or sits inside a form that is already tall. This is the
 * middle: a field that shows what is chosen and opens a list of check rows, so five
 * numbers cost one line of the form instead of five.
 *
 * Built on the same Radix menu as `Menu`, for the same reason: arrow keys, type-ahead,
 * Escape, and focus return are what a hand-made popover gets wrong. The list stays
 * open as rows are toggled, because choosing three of five is three clicks and a
 * list that closes after each one is five more.
 *
 * Interaction design from ElevenLabs UI's and shadcn's multi-select: a field-shaped
 * trigger summarising the choice, rows with a check on the leading edge, and bulk
 * "all" and "none" at the foot. No code is taken from either.
 */

export type MultiSelectOption = {
  /** What the option stands for. Unique within the list. */
  value: string;
  /** The row's content. A node, so a caller can set a phone number in mono. */
  label: React.ReactNode;
  /** A quieter line under the label. */
  description?: React.ReactNode | undefined;
  /**
   * Plain text for type-ahead and for the accessible name, since `label` may be
   * markup that has no usable text content.
   */
  textValue: string;
};

export type MultiSelectProps = {
  /** The control's accessible name, also used for the list. Required. */
  label: string;
  options: readonly MultiSelectOption[];
  value: readonly string[];
  onValueChange: (value: readonly string[]) => void;
  /** Shown while nothing is chosen. */
  placeholder: string;
  /**
   * What the field shows once something is chosen. Defaults to a count. A caller whose
   * options are short, such as phone numbers, passes the values themselves.
   */
  renderSummary?: (selected: readonly MultiSelectOption[]) => React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
  /** Id for a `Field`'s label to point at. */
  id?: string;
  "aria-describedby"?: string | undefined;
};

export function MultiSelect({
  label,
  options,
  value,
  onValueChange,
  placeholder,
  renderSummary,
  className,
  id,
  "aria-describedby": describedBy,
}: MultiSelectProps) {
  const selected = options.filter((option) => value.includes(option.value));

  function toggle(optionValue: string, checked: boolean): void {
    onValueChange(
      checked ? [...value, optionValue] : value.filter((existing) => existing !== optionValue),
    );
  }

  const summary =
    selected.length === 0
      ? null
      : renderSummary === undefined
        ? `${selected.length} selected`
        : renderSummary(selected);

  return (
    <RadixMenu.Root>
      <RadixMenu.Trigger asChild>
        <button
          id={id}
          type="button"
          aria-label={label}
          aria-describedby={describedBy}
          className={cn(
            "flex items-center gap-2 w-full min-w-0 box-border",
            "h-control-md ps-3 pe-3 rounded-md",
            "bg-surface border border-border-strong",
            "hover:not-data-[state=open]:border-muted-foreground data-[state=open]:border-ring",
            "text-body text-start font-sans",
            "cursor-pointer",
            "transition-[border-color] duration-instant ease-out",
            // The ring sits flush on the edge, as it does on `Input`.
            "outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-0",
            className,
          )}
        >
          <span
            className={cn(
              "min-w-0 grow truncate",
              summary === null ? "text-subtle-foreground" : "text-foreground",
            )}
          >
            {summary ?? placeholder}
          </span>
          <Icon icon={ArrowDown01Icon} size="sm" className="text-muted-foreground" />
        </button>
      </RadixMenu.Trigger>

      <RadixMenu.Portal>
        <RadixMenu.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          aria-label={label}
          className={cn(
            "z-600 flex flex-col gap-1 min-w-(--radix-dropdown-menu-trigger-width)",
            "bg-surface-raised rounded-md border border-border-default shadow-lg p-1",
            "max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto",
            "font-sans outline-none",
            "origin-(--radix-dropdown-menu-content-transform-origin)",
            "ease-out fill-mode-forwards",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-96 data-[state=open]:duration-fast",
            "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-exit-fast",
          )}
        >
          {options.map((option) => (
            <RadixMenu.CheckboxItem
              key={option.value}
              checked={value.includes(option.value)}
              textValue={option.textValue}
              // Keeps the list open so several rows can be toggled in one visit.
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) => toggle(option.value, checked)}
              className={cn(
                "flex items-center gap-3 w-full min-h-touch py-2 px-2 rounded-sm",
                "text-start text-body text-foreground",
                "cursor-pointer select-none outline-none",
                "transition-[background-color] duration-instant ease-out",
                "data-highlighted:bg-surface-hover",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex items-center justify-center shrink-0 size-4.5 rounded-xs border",
                  "border-border-strong bg-surface text-on-accent",
                )}
              >
                <RadixMenu.ItemIndicator className="flex items-center justify-center size-4.5 rounded-xs bg-accent-solid">
                  <Icon icon={Tick02Icon} size="xs" />
                </RadixMenu.ItemIndicator>
              </span>
              <span className="flex flex-col min-w-0 grow">
                <span className="min-w-0 truncate">{option.label}</span>
                {option.description === undefined ? null : (
                  <span className="min-w-0 truncate text-caption text-subtle-foreground">
                    {option.description}
                  </span>
                )}
              </span>
            </RadixMenu.CheckboxItem>
          ))}

          <RadixMenu.Separator className="h-px my-1 bg-border-subtle" />
          <div className="flex items-center justify-between gap-2 px-1">
            <RadixMenu.Item
              onSelect={(event) => {
                event.preventDefault();
                onValueChange(options.map((option) => option.value));
              }}
              className="px-2 py-1 rounded-sm text-body-dense text-muted-foreground cursor-pointer outline-none data-highlighted:bg-surface-hover data-highlighted:text-foreground"
            >
              Select all
            </RadixMenu.Item>
            <RadixMenu.Item
              disabled={value.length === 0}
              onSelect={(event) => {
                event.preventDefault();
                onValueChange([]);
              }}
              className="px-2 py-1 rounded-sm text-body-dense text-muted-foreground cursor-pointer outline-none data-highlighted:bg-surface-hover data-highlighted:text-foreground data-disabled:text-disabled-foreground data-disabled:cursor-not-allowed"
            >
              Clear
            </RadixMenu.Item>
          </div>
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  );
}
