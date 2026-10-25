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
  /**
   * `vertical` is a rail down the side. `horizontal` is a strip of tabs across the
   * top of the page, as the ElevenLabs agent editor lays out its sections, with an
   * underline under the current one and no icons. The marks work the same in both.
   */
  orientation?: "vertical" | "horizontal";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SectionRail({
  items,
  value,
  onValueChange,
  label,
  orientation = "vertical",
  className,
}: SectionRailProps) {
  const isHorizontal = orientation === "horizontal";
  return (
    <nav
      aria-label={label}
      className={cn(
        isHorizontal
          ? [
              "flex items-stretch gap-1 border-b border-b-border-default",
              // A strip that scrolls rather than wraps, so it never grows a second row.
              "overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            ]
          : "flex flex-col gap-1",
        className,
      )}
    >
      {items.map((item) => {
        const isCurrent = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            aria-current={isCurrent ? "true" : undefined}
            onClick={() => onValueChange(item.value)}
            className={cn(
              "flex items-center gap-2",
              "font-sans text-sm leading-none text-left cursor-pointer",
              "transition-[background-color,color,border-color] duration-instant ease-out",
              "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
              isHorizontal
                ? [
                    "shrink-0 min-h-control-md px-3 font-medium whitespace-nowrap",
                    // The underline sits on the strip's own rule, so the tab never
                    // changes height.
                    "border-b-2 -mb-px",
                    isCurrent
                      ? "border-b-foreground text-foreground"
                      : "border-b-transparent text-muted-foreground hover:text-foreground",
                  ]
                : [
                    "w-full min-h-control-md px-3 py-2 rounded-md",
                    // Weight changes with the fill, so the current section survives
                    // without color vision.
                    isCurrent
                      ? "bg-surface-selected text-foreground font-semibold"
                      : "bg-transparent text-muted-foreground font-medium hover:bg-surface-hover hover:text-foreground",
                  ],
            )}
          >
            {item.icon === undefined || isHorizontal ? null : (
              <span aria-hidden="true" className="inline-flex shrink-0">
                {item.icon}
              </span>
            )}
            <span className={cn("min-w-0 truncate", !isHorizontal && "grow")}>{item.label}</span>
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
