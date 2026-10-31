import { cn } from "./cn";

/**
 * A small tile with an icon over a label, for a page's ways to add something.
 *
 * Each way in is visible at once, named by what it adds ("Add URL", "Add files",
 * "Create text"), rather than hidden behind one "Add" button and a menu. The icon sits
 * top-left and the label below it, so a row of tiles reads left to right like a list of
 * verbs. It is a dense card: a hairline, a 16px radius and no shadow, with the border
 * darkening on hover.
 *
 * A button by default; pass `as` with an `href` for one that goes to a page.
 */

type TileBaseProps = {
  icon: React.ReactNode;
  label: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export type ActionTileProps = TileBaseProps &
  (
    | (Omit<React.ComponentPropsWithRef<"button">, "className" | "children" | "type"> & {
        as?: undefined;
        href?: undefined;
      })
    | (Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "children" | "href"> & {
        /** A router's link component, so a tile that navigates is a real link. */
        as: React.ElementType;
        href: string;
      })
  );

const tileClasses = [
  "inline-flex flex-col items-start justify-between gap-3",
  "min-w-32 p-4 rounded-lg",
  "border border-border-default bg-surface text-foreground",
  "font-sans text-sm font-medium leading-none text-start no-underline",
  "cursor-pointer hover:bg-surface-hover hover:border-border-strong",
  "transition-[background-color,border-color] duration-instant ease-out",
  "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  "disabled:cursor-not-allowed disabled:text-disabled-foreground",
];

export function ActionTile(props: ActionTileProps) {
  const { icon, label, className } = props;
  const content = (
    <>
      <span aria-hidden="true" className="inline-flex shrink-0">
        {icon}
      </span>
      <span>{label}</span>
    </>
  );

  if (props.as !== undefined) {
    const { as: Element, icon: _icon, label: _label, className: _className, ...rest } = props;
    return (
      <Element {...rest} className={cn(tileClasses, className)}>
        {content}
      </Element>
    );
  }

  const {
    as: _as,
    href: _href,
    icon: _icon,
    label: _label,
    className: _className,
    ...rest
  } = props;
  return (
    <button {...rest} type="button" className={cn(tileClasses, className)}>
      {content}
    </button>
  );
}
