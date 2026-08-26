import type { VariantProps } from "class-variance-authority";
import { buttonVariants } from "./Button";
import { cn } from "./cn";

/**
 * A link that looks like a button.
 *
 * This exists because "the primary action on this page" and "this navigates
 * somewhere" are both true of a great many controls — "New agent", "View call
 * history", "Add a number" — and the two facts pull in opposite directions. A
 * `<button>` with an `onClick` that pushes a route loses middle-click, cmd-click,
 * copy-link, the browser's status bar preview, and correct announcement: a screen
 * reader says "button" for something that changes the page.
 *
 * So the element is an anchor and only the appearance comes from `Button`. The
 * variant classes are imported from it rather than copied, so the two cannot drift
 * — a link a step shorter than the button beside it is the exact bug this avoids.
 *
 * Deliberately has no `loading` state, unlike `Button`. A navigation is the
 * browser's to perform, and a link that spins is one that has been turned back
 * into a button.
 *
 * Takes `as` for a router's link component, on the same terms as `NavItem`: the
 * design system will not import `next/link`, so the app passes `as={Link}` and
 * keeps its route typing at the call site.
 */

export type ButtonLinkProps = Omit<
  React.AnchorHTMLAttributes<HTMLAnchorElement>,
  "className" | "color" | "href"
> &
  VariantProps<typeof buttonVariants> & {
    /**
     * The element to render. Defaults to a plain `a`, which does a full page
     * load — pass the router's link for any destination inside the app, or every
     * click tears down and refetches the whole shell.
     */
    as?: React.ElementType;
    href: string;
    /** A glyph before the label. Decorative; the label carries the meaning. */
    startIcon?: React.ReactNode;
    endIcon?: React.ReactNode;
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function ButtonLink({
  as: Element = "a",
  href,
  variant,
  size,
  fullWidth,
  startIcon,
  endIcon,
  className,
  children,
  ...rest
}: ButtonLinkProps) {
  return (
    <Element
      {...rest}
      href={href}
      className={cn(
        buttonVariants({ variant, size, fullWidth }),
        // `Button`'s base includes `overflow-hidden` for its loading spinner, and
        // it is harmless here. What is not inherited is the disabled styling: an
        // anchor cannot be disabled, and a link that should not be followed should
        // not be rendered as a link at all.
        "no-underline",
        className,
      )}
    >
      {startIcon === undefined ? null : (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {startIcon}
        </span>
      )}
      <span>{children}</span>
      {endIcon === undefined ? null : (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {endIcon}
        </span>
      )}
    </Element>
  );
}
