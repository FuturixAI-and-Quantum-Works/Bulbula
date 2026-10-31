import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A link inside body text or a table cell.
 *
 * The gap between `ButtonLink`, which wears a button's appearance for a page
 * action, and `NavItem`, which is a destination in a rail. Neither fits the most
 * ordinary link in the product: an agent's name in a list, a call id in a
 * transcript. Without this primitive a feature file writes an `<a>` with its own
 * `no-underline hover:underline`, which is both a bare element and a restyle, which are the
 * two things AGENTS.md §2 exists to prevent.
 *
 * Underlined on hover rather than always, and only in the `quiet` variant. A dense
 * table of ten agent names with ten permanent underlines reads as noise, and the
 * name is already distinguishable as a link by being the row's emphasised text. In
 * running prose the opposite is true, which is what `inline` is for: a link in a
 * sentence must be findable without hovering, so it carries its underline always.
 *
 * The element is the caller's, like `NavItem` and `MenuItem`: the design system will
 * not import `next/link`, so the app passes `as={Link}` and types `href` at its own
 * call site. That is precisely the difference from `ExternalLink`, which renders a
 * hardcoded `<a>` because its whole purpose is the `target`/`rel` pairing for a
 * destination outside the app. The two are complements rather than duplicates: this
 * one is for a route inside the product, where client-side navigation has to be
 * preserved by going through the router's own link component.
 */

const textLink = cva(
  [
    // No font size or family of its own: an anchor inherits both by default, so a
    // link inside a `Text` tracks the words around it automatically. Declaring
    // either here would pin it and break that.
    "rounded-xs",
    "transition-[color,text-decoration-color] duration-instant ease-out",
    // Offset so a descender does not collide with the underline.
    "underline-offset-2",
    "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  ],
  {
    variants: {
      tone: {
        /** Follows the surrounding text until hovered. For a link that is the row's own name. */
        inherit: "text-inherit hover:text-link",
        /** The indigo link ink. */
        accent: "text-link hover:text-link-hover",
        muted: "text-muted-foreground hover:text-foreground",
      },
      variant: {
        /**
         * Underlined only on hover and on focus. For a link that is the primary
         * text of its own row or cell, where a permanent rule is noise.
         */
        quiet: "no-underline hover:underline focus-visible:underline",
        /**
         * Always underlined. For a link inside a sentence, where color alone is
         * not an accessible way to mark it and hovering to find it is not viable.
         */
        inline: "underline decoration-from-font",
      },
      layer: {
        /** Where the link sits in the flow. The default. */
        flow: "",
        /**
         * Stretches the link's hit area over the nearest positioned ancestor, such as
         * an interactive table row, so the whole row opens. The link text stays where
         * it is; a pseudo-element does the covering.
         */
        stretched: "after:absolute after:inset-0 after:content-['']",
        /**
         * Lifts a link above a stretched one in the same row, so a second link in the
         * row (the agent, beside the call) still takes its own click.
         */
        raised: "relative z-10",
      },
    },
    defaultVariants: { tone: "inherit", variant: "quiet", layer: "flow" },
  },
);

export type TextLinkTone = NonNullable<VariantProps<typeof textLink>["tone"]>;
export type TextLinkVariant = NonNullable<VariantProps<typeof textLink>["variant"]>;
export type TextLinkLayer = NonNullable<VariantProps<typeof textLink>["layer"]>;

export type TextLinkProps = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "className"> &
  VariantProps<typeof textLink> & {
    /**
     * The element to render, for a router's link component. Defaults to `a`, which
     * is correct for an external or non-routed destination.
     */
    as?: React.ElementType;
    href: string;
    children: React.ReactNode;
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function TextLink({
  as: Element = "a",
  href,
  tone,
  variant,
  layer,
  className,
  children,
  ...rest
}: TextLinkProps) {
  return (
    <Element {...rest} href={href} className={cn(textLink({ tone, variant, layer }), className)}>
      {children}
    </Element>
  );
}
