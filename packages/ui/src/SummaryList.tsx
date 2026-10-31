import { Icon, type IconSvgElement } from "./Icon";
import { cn } from "./cn";
import { Text } from "./Text";

/**
 * A list of plain lines, each with a small icon that says whether the thing is in or
 * out: what a new workspace starts with, what a change will touch.
 *
 * `done` draws the icon in the success ink and `quiet` in the subtle one, so the lines
 * that matter read first. The words say the same thing the colour does ("copied", "left
 * behind"), because colour is never the only channel for state. A real list, so a screen
 * reader gets the item count.
 */

export type SummaryListItem = {
  icon: IconSvgElement;
  label: string;
  /** `done` for something that is included or happened; `quiet` for the rest. */
  tone: "done" | "quiet";
};

export type SummaryListProps = {
  items: readonly SummaryListItem[];
  /** Names the list for assistive technology. */
  label: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

const iconInk = {
  done: "text-success-foreground",
  quiet: "text-subtle-foreground",
} satisfies Record<SummaryListItem["tone"], string>;

export function SummaryList({ items, label, className }: SummaryListProps) {
  return (
    <ul aria-label={label} className={cn("m-0 grid list-none gap-3 p-0", className)}>
      {items.map((item) => (
        <li key={item.label} className="grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-3">
          <span aria-hidden="true" className={cn("inline-flex pt-0.5", iconInk[item.tone])}>
            <Icon icon={item.icon} size="md" />
          </span>
          <Text as="span" size="sm">
            {item.label}
          </Text>
        </li>
      ))}
    </ul>
  );
}
