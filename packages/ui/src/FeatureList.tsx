import { Icon, type IconSvgElement } from "./Icon";
import { cn } from "./cn";
import { Text } from "./Text";

/**
 * A short list of things, each with an icon in a small tile, a name and a line saying
 * what it is: "what a workspace holds", "what a plan includes".
 *
 * A real list, so a screen reader gets the item count. The tile is decoration beside a
 * title that already names the thing, so the icon stays hidden from assistive technology.
 */

export type FeatureListItem = {
  icon: IconSvgElement;
  title: string;
  description: string;
};

export type FeatureListProps = {
  items: readonly FeatureListItem[];
  /** Names the list for assistive technology. */
  label: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function FeatureList({ items, label, className }: FeatureListProps) {
  return (
    <ul aria-label={label} className={cn("m-0 grid list-none gap-3 p-0", className)}>
      {items.map((item) => (
        <li key={item.title} className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-start gap-3">
          <span
            aria-hidden="true"
            className="inline-flex size-9 items-center justify-center rounded-md border border-border-default bg-surface text-foreground"
          >
            <Icon icon={item.icon} size="md" />
          </span>
          <span className="flex min-w-0 flex-col">
            <Text as="span" size="sm" weight="medium">
              {item.title}
            </Text>
            <Text as="span" size="sm" tone="muted">
              {item.description}
            </Text>
          </span>
        </li>
      ))}
    </ul>
  );
}
