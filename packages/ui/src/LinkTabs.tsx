import { cn } from "./cn";

/**
 * The sections of a settings area as a row of links with an underline under the
 * current one.
 *
 * Distinct from `Tabs`, which swaps panels on one page: each of these is its own route,
 * so each is a real link (middle-click, copy-link and the browser's back button all work)
 * and the current one is marked with `aria-current`, not a selected-tab role. It draws the
 * same hairline and 2px underline as `Tabs`, so the two read as one family.
 */

export type LinkTabItem = {
  href: string;
  label: string;
  /** The page being shown. */
  current?: boolean;
};

export type LinkTabsProps = {
  /** Names the navigation for assistive technology, such as "Settings sections". */
  label: string;
  items: readonly LinkTabItem[];
  /**
   * The element to render for each link, for a router's own link component, so moving
   * between sections is a client-side navigation. See `NavItem` for what this costs the
   * `typedRoutes` check.
   */
  as?: React.ElementType;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function LinkTabs({ label, items, as: Element = "a", className }: LinkTabsProps) {
  return (
    <nav
      aria-label={label}
      className={cn(
        "flex w-full max-w-full items-stretch gap-6 border-b border-border-default",
        "overflow-x-auto overflow-y-hidden",
        "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      {items.map((item) => (
        <Element
          key={item.href}
          href={item.href}
          aria-current={item.current === true ? "page" : undefined}
          className={cn(
            "relative inline-flex items-center shrink-0 h-control-lg",
            "font-sans text-button whitespace-nowrap no-underline rounded-xs",
            "text-muted-foreground hover:text-foreground",
            "transition-[color] duration-instant ease-out",
            // Inset, because an outset ring is clipped by the scroll container.
            "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
            // The underline and the ink carry the current page together, so it
            // survives without colour vision.
            "aria-[current=page]:text-foreground",
            "after:content-[''] after:absolute after:inset-x-0 after:bottom-0",
            "after:h-0.5 after:rounded-pill after:bg-accent",
            "after:opacity-0 aria-[current=page]:after:opacity-100",
          )}
        >
          {item.label}
        </Element>
      ))}
    </nav>
  );
}
