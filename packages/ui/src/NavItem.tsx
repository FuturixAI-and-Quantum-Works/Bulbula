import { cn } from "./cn";

/**
 * One entry in a navigation list.
 *
 * Renders an anchor, so it behaves like a link: middle-click opens a new tab,
 * copy-link works, and the browser shows the destination on hover. A nav item
 * built from a button with an onClick handler loses all of that.
 *
 * The active state uses a fill, a weight change, and a leading marker rather
 * than color alone, because in a sidebar of a dozen items the current location
 * has to survive a glance, a colorblind user, and a dim display.
 */

export type NavItemProps = Omit<
  React.AnchorHTMLAttributes<HTMLAnchorElement>,
  "className" | "color" | "children" | "href"
> & {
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
    <a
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
        "flex items-center gap-3",
        "min-h-touch py-2 px-3 rounded-md",
        "font-sans text-base font-normal leading-none",
        // A sidebar has a fixed width, so a long label truncates rather than
        // wrapping to a second line and breaking the vertical rhythm.
        "whitespace-nowrap no-underline",
        "text-muted-foreground hover:text-foreground",
        "bg-transparent hover:bg-surface-hover",
        // The marker rail. Always present as a transparent border so the label
        // never shifts sideways when an item becomes active.
        "border-s-3 border-s-transparent",
        "transition-[color,background-color,border-color] duration-instant ease-out",
        "outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
        active && "text-accent-foreground bg-accent-subtle border-s-accent font-medium",
        disabled && "text-disabled-foreground pointer-events-none",
        // Collapsed rail: icon only, centered, label hidden.
        collapsed && "justify-center px-2",
        className,
      )}
    >
      {icon === undefined ? null : (
        // Inherits the item's color so the icon and label always agree,
        // including in the active and hover states.
        <span
          className="flex items-center justify-center shrink-0 size-5 text-current"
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
    </a>
  );
}
