import type { VariantProps } from "class-variance-authority";
import { cn } from "./cn";
import { iconButtonVariants } from "./IconButton";

/**
 * A link that looks like an icon button.
 *
 * The create "+" beside a nav group's label goes somewhere, so it is an anchor: it opens
 * in a new tab, copies as a link, and a screen reader says "link". Only the appearance
 * comes from `IconButton`, whose variant classes are imported rather than copied, so the
 * 44px hit area and the hover fill cannot drift from the button beside it.
 *
 * Takes `as` for a router's link component, on the same terms as `NavItem`.
 */

export type IconLinkProps = Omit<
  React.AnchorHTMLAttributes<HTMLAnchorElement>,
  "className" | "color" | "href" | "children" | "aria-label"
> &
  VariantProps<typeof iconButtonVariants> & {
    /** The element to render. Pass the router's link for a destination inside the app. */
    as?: React.ElementType;
    href: string;
    /** The link's accessible name, for example "Create agent". Describe the destination, not the glyph. */
    label: string;
    /** The glyph. Marked decorative, since `label` is the accessible name. */
    icon: React.ReactNode;
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function IconLink({
  as: Element = "a",
  href,
  label,
  icon,
  variant,
  size,
  round,
  className,
  ...rest
}: IconLinkProps) {
  return (
    <Element
      {...rest}
      href={href}
      aria-label={label}
      className={cn(iconButtonVariants({ variant, size, round }), "no-underline", className)}
    >
      <span
        aria-hidden="true"
        className="inline-flex shrink-0 items-center justify-center relative"
      >
        {icon}
      </span>
    </Element>
  );
}
