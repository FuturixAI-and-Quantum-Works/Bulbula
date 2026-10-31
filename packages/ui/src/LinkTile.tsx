import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";
import { Text } from "./Text";

/**
 * A bordered link to somewhere else in the product: an icon, a name, and optionally a
 * line saying what is there.
 *
 * For a page that has lost the person (an error, a missing page) and offers a few ways
 * back in. With no `description` it is one line ending in a chevron, a quiet row among
 * several. With a `description` it is a small card, the icon beside a title and the
 * sentence under it, for a place the person has not been told about yet.
 *
 * `ActionTile` is the neighbour: it adds something and stacks its icon over its label.
 * This one goes somewhere, so it is always a link, through the router's own component
 * (`as`) on the same terms as `ButtonLink`.
 */

export type LinkTileProps = Omit<
  React.AnchorHTMLAttributes<HTMLAnchorElement>,
  "className" | "children" | "href" | "title"
> & {
  /** The router's link component, so the tile keeps client-side navigation. */
  as?: React.ElementType;
  href: string;
  icon: React.ReactNode;
  /** Where it goes, in the words the sidebar uses. */
  title: string;
  /** What is there. Gives the tile its card layout; omit it for a one-line row. */
  description?: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function LinkTile({
  as: Element = "a",
  href,
  icon,
  title,
  description,
  className,
  ...rest
}: LinkTileProps) {
  const isCard = description !== undefined;
  return (
    <Element
      {...rest}
      href={href}
      className={cn(
        "flex gap-3 min-w-0 border border-border-default text-foreground no-underline",
        "transition-[background-color,border-color] duration-instant ease-out",
        "hover:bg-surface-hover hover:border-border-strong",
        "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        isCard ? "items-start rounded-lg bg-surface p-4" : "items-center rounded-md p-3",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex shrink-0 text-muted-foreground",
          // Lines the glyph up with the first line of the title rather than the middle
          // of a two-line block.
          isCard && "mt-0.5",
        )}
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-col">
        <Text as="span" size="sm" weight="medium">
          {title}
        </Text>
        {description === undefined ? null : (
          <Text as="span" size="sm" tone="muted">
            {description}
          </Text>
        )}
      </span>
      {isCard ? null : (
        <span aria-hidden="true" className="ms-auto inline-flex shrink-0 text-subtle-foreground">
          <Icon icon={ArrowRight01Icon} />
        </span>
      )}
    </Element>
  );
}
