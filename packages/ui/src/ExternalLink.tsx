import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A link to somewhere outside the app.
 *
 * The only primitive that renders an `<a>` for an external destination, which is what
 * keeps `target` and `rel` out of feature files. That pairing is the reason this
 * exists rather than being a `Text` with a href: `target="_blank"` without
 * `rel="noopener"` hands the opened page a live `window.opener` handle on ours, and
 * that is a security decision no feature file should be making one call site at a
 * time.
 *
 * Internal navigation is not this component's job. A route inside the app goes through
 * the router's own link (`ButtonLink` or `NavItem` with `as={Link}`) so client-side
 * navigation is preserved. This is for a provider's console, an API doc, a status
 * page.
 *
 * An external link also says so. `newTab` renders a visually-hidden "(opens in a new
 * tab)" after the label, because a link that reroutes the user's window with no warning
 * is disorienting for everyone and genuinely lost work for someone using a screen
 * reader.
 */

const externalLink = cva(
  [
    "inline-flex items-center gap-1 min-w-0",
    "font-sans no-underline",
    // Underlined on hover rather than always, so a list of these does not read as a
    // wall of rules. The color already marks them as links at rest.
    "hover:underline decoration-1 underline-offset-2",
    "transition-[color] duration-instant ease-out",
    "rounded-xs",
    "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  ],
  {
    variants: {
      size: {
        xs: "text-caption",
        sm: "text-body-dense",
        md: "text-body",
      },
      tone: {
        /** The default. The indigo link ink, which reads as a link without competing with body text. */
        accent: "text-link hover:text-link-hover",
        /** For a link that is metadata rather than an action, such as a doc reference. */
        muted: "text-muted-foreground hover:text-foreground",
      },
    },
    defaultVariants: { size: "sm", tone: "accent" },
  },
);

export type ExternalLinkSize = NonNullable<VariantProps<typeof externalLink>["size"]>;
export type ExternalLinkTone = NonNullable<VariantProps<typeof externalLink>["tone"]>;

export type ExternalLinkProps = Omit<
  React.ComponentPropsWithRef<"a">,
  "className" | "target" | "rel" | "href"
> &
  VariantProps<typeof externalLink> & {
    /** The destination. Absolute, since this is for somewhere outside the app. */
    href: string;
    /**
     * Opens in a new tab, with the `rel` that makes that safe and a hidden note so
     * the behaviour is announced. Defaults to true, which is nearly always right for
     * a link that leaves the product mid-task.
     */
    newTab?: boolean;
    /** A glyph before the label. Decorative; the label carries the meaning. */
    startIcon?: React.ReactNode;
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function ExternalLink({
  href,
  newTab = true,
  startIcon,
  size,
  tone,
  className,
  children,
  ...rest
}: ExternalLinkProps) {
  return (
    <a
      {...rest}
      href={href}
      target={newTab ? "_blank" : undefined}
      /*
        Both tokens, and neither is decoration. `noopener` severs `window.opener` so
        the destination cannot script this page or navigate it somewhere else, which is
        the reverse-tabnabbing attack. `noreferrer` additionally withholds the
        referrer, so a workspace's URL is not handed to a third party. Modern browsers
        imply `noopener` for `target="_blank"`, but stating it is what makes the intent
        survive a future change to `newTab={false}`.
      */
      rel={newTab ? "noreferrer noopener" : undefined}
      className={cn(externalLink({ size, tone }), className)}
    >
      {startIcon === undefined ? null : (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {startIcon}
        </span>
      )}
      <span className="min-w-0">{children}</span>
      {newTab ? (
        /*
          Announced, not shown. The visible cue for "leaves the site" is the caller's
          icon; this is the part a screen reader needs, and it sits inside the anchor so
          it is read as part of the link's accessible name rather than as stray text
          after it.

          `VisuallyHidden` rather than a bare `sr-only` class, because that primitive
          adds the legacy `clip` rect on top of the modern technique for older
          assistive technology. Reimplementing half of it here would be a quieter
          version of the same component with one of its reasons for existing removed.
        */
        <VisuallyHidden> (opens in a new tab)</VisuallyHidden>
      ) : null}
    </a>
  );
}
