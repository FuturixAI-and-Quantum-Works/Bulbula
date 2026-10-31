import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";
import { IconTile } from "./IconTile";

/**
 * One way of adding something, as a card: a glyph, what it adds, a line on what that
 * means, and a chevron that says it leads on.
 *
 * Two of these sit side by side at the top of the Add tool page ("Custom tool" and
 * "Another server, by URL"), so each way in is visible at once and named by what it adds
 * rather than hidden behind one button and a menu. A link by default when given `as` and
 * `href`, since one of them goes to a page; a button when it only opens a form beside it.
 * `ActionTile` is the compact form of the same idea, with the label under the icon.
 */

type AddCardBaseProps = {
  /** What it adds, as a short noun phrase: "Custom tool". */
  title: string;
  /** What that means in a sentence. */
  description: string;
  /** The glyph in the tile: an `Icon`, or a single letter. */
  mark: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export type AddCardProps = AddCardBaseProps &
  (
    | (Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children" | "type"> & {
        as?: undefined;
        href?: undefined;
      })
    | (Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "children" | "href"> & {
        /** A router's link component, so a card that navigates is a real link. */
        as: React.ElementType;
        href: string;
      })
  );

const cardClasses = [
  "flex min-w-0 grow basis-64 items-center gap-3 px-4 py-3 text-start no-underline cursor-pointer",
  "rounded-lg border border-border-default bg-surface text-foreground",
  "transition-[background-color,border-color] duration-instant ease-out",
  "hover:bg-surface-hover hover:border-border-strong",
  "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
];

export function AddCard(props: AddCardProps) {
  const { title, description, mark, className } = props;
  const content = (
    <>
      <IconTile>{mark}</IconTile>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-sans text-body-strong">{title}</span>
        <span className="font-sans text-caption text-muted-foreground">{description}</span>
      </span>
      <span aria-hidden="true" className="shrink-0 text-subtle-foreground">
        <Icon icon={ArrowRight01Icon} size="sm" />
      </span>
    </>
  );

  if (props.as !== undefined) {
    const {
      as: Element,
      title: _title,
      description: _description,
      mark: _mark,
      className: _className,
      ...rest
    } = props;
    return (
      <Element {...rest} className={cn(cardClasses, className)}>
        {content}
      </Element>
    );
  }

  const {
    as: _as,
    href: _href,
    title: _title,
    description: _description,
    mark: _mark,
    className: _className,
    ...rest
  } = props;
  return (
    <button {...rest} type="button" className={cn(cardClasses, className)}>
      {content}
    </button>
  );
}
