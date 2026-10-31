import { cn } from "./cn";

/**
 * The trail from a section down to the page the user is on.
 *
 * The last item is the current page: it is not a link, carries
 * `aria-current="page"`, and is set in full ink so the trail reads as a location
 * with a title rather than as a row of links. Earlier items are links back up.
 *
 * Below `md` only the current page shows. A three-level trail does not fit a
 * phone header beside the menu button, and the title is the part that says where
 * you are. The ancestors are still in the DOM for a screen reader.
 *
 * The router's own link component is passed as `as`, for the reason `NavItem`
 * explains: a plain anchor reloads the whole shell on every click.
 */

export type BreadcrumbItem = {
  label: string;
  /** Omit on the last item, which is the current page. */
  href?: string;
};

export type BreadcrumbsProps = {
  /** Ancestors first, the current page last. */
  items: readonly BreadcrumbItem[];
  /** The element to render links with, normally the router's `Link`. Defaults to `a`. */
  as?: React.ElementType;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Breadcrumbs({ items, as: Link = "a", className }: BreadcrumbsProps) {
  const lastIndex = items.length - 1;

  return (
    <nav aria-label="Breadcrumb" className={cn("min-w-0", className)}>
      <ol className="flex items-center gap-2 m-0 p-0 list-none min-w-0">
        {items.map((item, index) => {
          const isCurrent = index === lastIndex;
          return (
            <li
              key={`${index}-${item.label}`}
              className={cn(
                "flex items-center gap-2 min-w-0",
                // Ancestors drop out on a narrow header; see the note above.
                !isCurrent && "max-md:hidden",
                // The current page may shrink and truncate. Ancestors keep their
                // width, so a long agent name is what gives way.
                !isCurrent && "shrink-0",
              )}
            >
              {isCurrent || item.href === undefined ? (
                <span
                  aria-current={isCurrent ? "page" : undefined}
                  className={cn(
                    "truncate font-sans text-body-dense",
                    isCurrent ? "text-foreground" : "text-subtle-foreground",
                  )}
                >
                  {item.label}
                </span>
              ) : (
                <Link
                  href={item.href}
                  className={cn(
                    "font-sans text-body-dense text-subtle-foreground no-underline whitespace-nowrap",
                    "rounded-sm hover:text-foreground",
                    "transition-colors duration-instant ease-out",
                    "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  )}
                >
                  {item.label}
                </Link>
              )}
              {isCurrent ? null : (
                <span aria-hidden="true" className="text-subtle-foreground max-md:hidden">
                  /
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
