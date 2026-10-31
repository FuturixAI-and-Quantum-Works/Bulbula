import { Search01Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";
import { Kbd } from "./Kbd";

/**
 * A button drawn as a search field, which opens the command palette.
 *
 * Drawn like an input, with the same 3:1 edge: it looks like the place to type,
 * because that is what it leads to, and it sits where the eye starts at the top of
 * the sidebar rather than at the far end of the header. It is a button and not an
 * input, since typing happens in the palette's own field, and a real input here
 * would take focus and a keystroke and then have to hand both over.
 */

export type SearchTriggerProps = Omit<
  React.ComponentPropsWithRef<"button">,
  "type" | "children" | "className"
> & {
  /** The placeholder-style text, for example "Search and create". */
  label: string;
  /** The key cap, such as "⌘K". Omitted until the platform is known. */
  shortcut?: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SearchTrigger({ label, shortcut, className, ...rest }: SearchTriggerProps) {
  return (
    <button
      {...rest}
      type="button"
      aria-haspopup="dialog"
      className={cn(
        "flex w-full items-center gap-2 h-control-sm px-3 rounded-md",
        "border border-border-strong bg-surface",
        "font-sans text-body-dense text-subtle-foreground text-start",
        "cursor-pointer hover:border-muted-foreground hover:text-muted-foreground",
        "transition-[border-color,color] duration-instant ease-out",
        "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        className,
      )}
    >
      <Icon icon={Search01Icon} size="sm" />
      <span className="min-w-0 grow truncate">{label}</span>
      {shortcut === undefined ? null : <Kbd>{shortcut}</Kbd>}
    </button>
  );
}
