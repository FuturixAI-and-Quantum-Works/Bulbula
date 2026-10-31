import { cn } from "./cn";

/**
 * One entry in a navigation list.
 *
 * Renders an anchor, so it behaves like a link: middle-click opens a new tab,
 * copy-link works, and the browser shows the destination on hover. A nav item
 * built from a button with an onClick handler loses all of that.
 *
 * The active state is a filled row in full ink, one indicator rather than color
 * alone: the fill is a lightness step, so it survives a glance, a colorblind
 * user, and a dim display without a second or third cue stacked on it.
 */

export type NavItemProps = Omit<
  React.AnchorHTMLAttributes<HTMLAnchorElement>,
  "className" | "color" | "children" | "href"
> & {
  /**
   * The element to render, for a router's own link component.
   *
   * Defaults to a plain `a`, which does a full page load. Every navigation
   * inside the dashboard should pass the router's link instead —
   * `as={Link}` — or each click tears down and re-fetches the whole app
   * shell, which on a sidebar is the difference between instant and a
   * visible flash on every click.
   *
   * `React.ElementType` rather than a typed generic, and it costs something:
   * with Next's `typedRoutes` on, a `Link` reached this way no longer checks
   * `href` against the real route set. The alternative is `@voxai/ui`
   * importing `next/link`, which would tie the design system to one framework
   * for the sake of one prop's type. The route-level typing is recovered by
   * the app defining its nav items once, in a typed array, rather than
   * spelling out an `href` at each call site.
   */
  as?: React.ElementType;
  href: string;
  /** The visible label. Also the accessible name when collapsed. */
  label: string;
  /** A leading glyph. Decorative, since the label carries the meaning. */
  icon?: React.ReactNode;
  /** A count, badge, or status at the trailing edge. */
  trailing?: React.ReactNode;
  /** The current location. Sets `aria-current`, not just a visual state. */
  active?: boolean;
  disabled?: boolean;
  /** Icon-only rail. The label becomes the accessible name. */
  collapsed?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function NavItem({
  as: Element = "a",
  href,
  label,
  icon,
  trailing,
  active = false,
  disabled = false,
  collapsed = false,
  className,
  ...rest
}: NavItemProps) {
  return (
    <Element
      {...rest}
      href={href}
      // The real signal for assistive technology. The fill and marker are the
      // visual half of the same statement.
      aria-current={active ? "page" : undefined}
      aria-disabled={disabled || undefined}
      // Collapsed, the visible text is gone, so the label has to come from
      // somewhere the accessibility tree can still reach.
      aria-label={collapsed ? label : undefined}
      className={cn(
        "flex items-center gap-2",
        // A 36px row, so the whole nav fits a laptop screen without scrolling. Below
        // `md` the nav is a drawer used with a finger, so it keeps the 44px touch
        // target there.
        "min-h-touch md:min-h-nav-item py-1 px-2 rounded-sm",
        "font-sans text-button leading-none",
        // A sidebar has a fixed width, so a long label truncates rather than
        // wrapping to a second line and breaking the vertical rhythm.
        "whitespace-nowrap no-underline",
        // Muted at rest, full ink on hover and when current: the active fill marks the
        // current page and the ink step backs it up for anyone who misses a grey tint.
        "text-muted-foreground hover:text-foreground",
        "bg-transparent hover:bg-surface-hover active:bg-surface-active",
        "transition-[color,background-color] duration-instant ease-out",
        "outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
        // One indicator: a filled row in full ink. Not a fill plus a heavier weight
        // plus a marker rail, which said "you are here" three times and moved the
        // label sideways to make room for the third. `aria-current` carries the
        // same statement for assistive technology.
        active && "bg-surface-selected text-foreground hover:bg-surface-selected",
        disabled && "text-disabled-foreground pointer-events-none",
        // Collapsed rail: icon only, centered, label hidden.
        collapsed && "justify-center px-0",
        className,
      )}
    >
      {icon === undefined ? null : (
        // Inherits the item's color so the icon and label always agree,
        // including in the active and hover states.
        <span
          className="flex items-center justify-center shrink-0 size-4.5 text-current"
          aria-hidden="true"
        >
          {icon}
        </span>
      )}
      {collapsed ? null : (
        <span className="overflow-hidden text-ellipsis min-w-0 grow">{label}</span>
      )}
      {collapsed || trailing === undefined ? null : (
        // A count or status pushed to the trailing edge.
        <span className="flex items-center shrink-0 ms-auto">{trailing}</span>
      )}
    </Element>
  );
}
