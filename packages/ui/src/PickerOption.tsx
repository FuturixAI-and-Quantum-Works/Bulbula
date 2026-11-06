import { Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";
import { Tag } from "./Tag";

/**
 * One choice in a `PickerPopover`'s list: a name, an optional short note, and a tick on
 * the one that is chosen.
 *
 * A `button` with the `option` role, to sit inside a `listbox`. Chosen is `aria-selected`
 * and also the tick and a heavier name, so it is not the fill alone. The left inset lines
 * the name up under the heading of the group it belongs to.
 */

export type PickerOptionProps = Omit<
  React.ComponentPropsWithRef<"button">,
  "className" | "type" | "role" | "aria-selected" | "onSelect"
> & {
  selected: boolean;
  onSelect: () => void;
  /** A few words after the name, such as "Suggested". */
  note?: string | undefined;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function PickerOption({
  selected,
  onSelect,
  note,
  className,
  children,
  ...rest
}: PickerOptionProps) {
  return (
    <button
      {...rest}
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onSelect}
      className={cn(
        "flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-sm",
        "min-h-control-lg pointer-coarse:min-h-touch ps-10 pe-3 text-start",
        "bg-transparent font-sans text-body text-foreground",
        "transition-[background-color] duration-instant ease-out",
        "hover:bg-surface-hover aria-selected:bg-surface-selected aria-selected:font-medium",
        "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        className,
      )}
    >
      <span className="min-w-0 flex-1 wrap-anywhere">{children}</span>
      {note === undefined ? null : <Tag>{note}</Tag>}
      {selected ? <Icon icon={Tick02Icon} size="sm" className="text-foreground" /> : null}
    </button>
  );
}
