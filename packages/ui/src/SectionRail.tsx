import { cn } from "./cn";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A list of the sections on one page, with the current one marked.
 *
 * Not `Tabs`. Tabs are alternate views of one subject and read as a row of equal
 * peers; a configuration with eight sections needs a rail that can be scanned down,
 * with a mark on each section that has something to say (an unsaved edit, a problem).
 * The marks are the point: with sections spread down a long page, the rail is the only
 * place a user can see that the thing they are about to save also changed something
 * three sections away.
 *
 * Items are links when the rail is given `hrefFor`, so a section has an address that
 * can be shared and a browser's own "open in new tab" works. Otherwise they are
 * buttons, for a rail that switches a panel and changes no URL. The current one carries
 * `aria-current`, and a mark is spelled out for assistive technology rather than
 * carried by its dot or count alone.
 *
 * Items can be gathered under group labels. A rail of nine items with no grouping is a
 * list to read; under four short labels it is a map to glance at.
 */

export type SectionRailMarkTone = "changed" | "warning" | "error";

export type SectionRailItem = {
  value: string;
  label: string;
  icon?: React.ReactNode;
  /** Something about this section that needs seeing from the rail. */
  mark?: { tone: SectionRailMarkTone; label: string };
  /**
   * How many things the mark stands for. With it the mark is a number in a pill, which
   * says how much; without it the mark is a dot, which says only that something is
   * there.
   */
  count?: number;
};

export type SectionRailGroup = {
  /** The group's label, such as "Sound". Hidden once the rail wraps into a strip. */
  label: string;
  items: readonly SectionRailItem[];
};

const markDot = {
  changed: "bg-accent-solid",
  warning: "bg-warning-solid",
  error: "bg-danger-solid",
} satisfies Record<SectionRailMarkTone, string>;

const markPill = {
  changed: "border-warning-border bg-warning-subtle text-warning-foreground",
  warning: "border-warning-border bg-warning-subtle text-warning-foreground",
  error: "border-danger-border bg-danger-subtle text-danger-foreground",
} satisfies Record<SectionRailMarkTone, string>;

export type SectionRailProps = {
  /** A flat list of items. Use `groups` instead to put labels between them. */
  items?: readonly SectionRailItem[];
  groups?: readonly SectionRailGroup[];
  value: string;
  onValueChange: (value: string) => void;
  /** Names the navigation, for example "Agent sections". */
  label: string;
  /**
   * Turns each item into a link to this address. The click still calls
   * `onValueChange`, so the page can scroll to the section and keep its own state.
   */
  hrefFor?: (value: string) => string;
  /**
   * `vertical` is a rail down the side. `horizontal` is a strip of tabs across the
   * top of the page, with a 2px underline under the current one and no icons.
   * `adaptive` is vertical on a wide screen and a wrapping strip of the same items on
   * a narrow one, with the group labels dropped. The marks work the same in all three.
   */
  orientation?: "vertical" | "horizontal" | "adaptive";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SectionRail({
  items,
  groups,
  value,
  onValueChange,
  label,
  hrefFor,
  orientation = "vertical",
  className,
}: SectionRailProps) {
  const isHorizontal = orientation === "horizontal";
  const isAdaptive = orientation === "adaptive";
  const resolvedGroups: readonly SectionRailGroup[] =
    groups ?? [{ label: "", items: items ?? [] }];

  const itemClass = (isCurrent: boolean): string =>
    cn(
      "flex items-center gap-2 no-underline",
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
              ? "border-b-accent text-foreground"
              : "border-b-transparent text-muted-foreground hover:text-foreground",
          ]
        : [
            "min-h-control-md pointer-coarse:min-h-touch px-3 py-2 rounded-sm",
            isAdaptive ? "w-full max-xl:w-auto" : "w-full",
            // Weight changes with the fill, so the current section survives
            // without color vision.
            isCurrent
              ? "bg-surface-selected text-foreground font-semibold"
              : "bg-transparent text-muted-foreground font-medium hover:bg-surface-hover hover:text-foreground",
          ],
    );

  const itemContent = (item: SectionRailItem) => (
    <>
      {item.icon === undefined || isHorizontal ? null : (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {item.icon}
        </span>
      )}
      <span className={cn("min-w-0 truncate", !isHorizontal && "grow")}>{item.label}</span>
      {item.mark === undefined ? null : (
        <>
          {item.count === undefined ? (
            <span
              aria-hidden="true"
              title={item.mark.label}
              className={cn("shrink-0 size-2 rounded-full", markDot[item.mark.tone])}
            />
          ) : (
            <span
              aria-hidden="true"
              title={item.mark.label}
              className={cn(
                "shrink-0 min-w-5 px-2 rounded-pill border text-center",
                "text-xs font-medium leading-4.5 tabular-nums",
                markPill[item.mark.tone],
              )}
            >
              {item.count}
            </span>
          )}
          <VisuallyHidden>{item.mark.label}</VisuallyHidden>
        </>
      )}
    </>
  );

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
          : isAdaptive
            ? "flex flex-col gap-1 max-xl:flex-row max-xl:flex-wrap"
            : "flex flex-col gap-1",
        className,
      )}
    >
      {resolvedGroups.map((group, index) => (
        // `contents` so the labels and items stay direct children of the rail's flex
        // layout, which is what lets an adaptive rail wrap them into one strip.
        <div key={group.label === "" ? index : group.label} className="contents">
          {group.label === "" ? null : (
            <p
              className={cn(
                "m-0 mb-1 ml-2 font-sans text-xs font-medium uppercase tracking-wider text-subtle-foreground",
                // The first label has nothing above it to separate from.
                index === 0 ? "mt-0" : "mt-5",
                // A wrapped strip has no room for the labels, and the items speak for
                // themselves.
                isAdaptive && "max-xl:hidden",
              )}
            >
              {group.label}
            </p>
          )}
          {group.items.map((item) => {
            const isCurrent = item.value === value;
            if (hrefFor === undefined) {
              return (
                <button
                  key={item.value}
                  type="button"
                  aria-current={isCurrent ? "true" : undefined}
                  onClick={() => onValueChange(item.value)}
                  className={itemClass(isCurrent)}
                >
                  {itemContent(item)}
                </button>
              );
            }
            return (
              <a
                key={item.value}
                href={hrefFor(item.value)}
                aria-current={isCurrent ? "true" : undefined}
                onClick={() => onValueChange(item.value)}
                className={itemClass(isCurrent)}
              >
                {itemContent(item)}
              </a>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
