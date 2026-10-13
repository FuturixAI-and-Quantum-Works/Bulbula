import { cn } from "./cn";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A vertical list of sections on one page, with the current one marked.
 *
 * Not `Tabs`. Tabs are alternate views of one subject and read as a row of equal
 * peers; a configuration with eight sections needs a rail that can be scanned down,
 * with a mark on each section that has something to say (an unsaved edit, a problem).
 * The marks are the point: with sections hiding behind a rail, the rail is the only
 * place a user can see that the thing they are about to save also changed something
 * three sections away.
 *
 * Buttons rather than links because switching section changes no URL. The current one
 * carries `aria-current`, and a mark is spelled out for assistive technology rather
 * than carried by its dot alone.
 */

export type SectionRailMarkTone = "changed" | "warning" | "error";

export type SectionRailItem = {
  value: string;
  label: string;
  icon?: React.ReactNode;
  /** Something about this section that needs seeing from the rail. */
  mark?: { tone: SectionRailMarkTone; label: string };
};

const markTone = {
  changed: "bg-accent-solid",
  warning: "bg-warning-solid",
  error: "bg-danger-solid",
} satisfies Record<SectionRailMarkTone, string>;

export type SectionRailProps = {
  items: readonly SectionRailItem[];
  value: string;
  onValueChange: (value: string) => void;
  /** Names the navigation, for example "Agent sections". */
  label: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SectionRail({ items, value, onValueChange, label, className }: SectionRailProps) {
  return (
    <nav aria-label={label} className={cn("flex flex-col gap-1", className)}>
      {items.map((item) => {
        const isCurrent = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            aria-current={isCurrent ? "true" : undefined}
            onClick={() => onValueChange(item.value)}
            className={cn(
              "flex items-center gap-2 w-full min-h-control-md px-3 py-2",
              "font-sans text-sm leading-none text-left rounded-md cursor-pointer",
              "transition-[background-color,color] duration-instant ease-out",
              "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
              // Weight changes with the fill, so the current section survives without
              // color vision.
              isCurrent
                ? "bg-surface-selected text-foreground font-semibold"
                : "bg-transparent text-muted-foreground font-medium hover:bg-surface-hover hover:text-foreground",
            )}
          >
            {item.icon === undefined ? null : (
              <span aria-hidden="true" className="inline-flex shrink-0">
                {item.icon}
              </span>
            )}
            <span className="grow min-w-0 truncate">{item.label}</span>
            {item.mark === undefined ? null : (
              <>
                <span
                  aria-hidden="true"
                  title={item.mark.label}
                  className={cn("shrink-0 size-2 rounded-full", markTone[item.mark.tone])}
                />
                <VisuallyHidden>{item.mark.label}</VisuallyHidden>
              </>
            )}
          </button>
        );
      })}
    </nav>
  );
}
