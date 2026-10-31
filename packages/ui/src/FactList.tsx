import { cn } from "./cn";
import { Icon, type IconSvgElement } from "./Icon";
import { Stack } from "./Stack";

/**
 * A short list of facts, each with a glyph, a small uppercase name and its value.
 *
 * For a summary that restates what the user has chosen so far: which agent, how many
 * contacts, which numbers. The glyph is there to be scanned for, the name says what
 * the line is, and the value is the thing to check. A description list of plain
 * terms and values does the same job without the glyph; this is the version for a
 * narrow side column where the eye jumps down the icons first.
 */

export type FactListItem = {
  /** Icon data from `@hugeicons/core-free-icons`. Decorative. */
  icon: IconSvgElement;
  /** What the fact is about, in a word or two. */
  term: string;
  /** The value, as text or inline content. */
  value: React.ReactNode;
};

export type FactListProps = {
  items: readonly FactListItem[];
  /** Names the list for assistive technology. */
  label: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function FactList({ items, label, className }: FactListProps) {
  return (
    <Stack as="ul" gap="md" aria-label={label} className={cn("list-none m-0 p-0", className)}>
      {items.map((item) => (
        <li key={item.term} className="grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-2">
          <Icon icon={item.icon} size="md" className="mt-px text-subtle-foreground" />
          <dl className="m-0 min-w-0">
            <dt className="m-0 text-xs font-medium uppercase tracking-wider text-subtle-foreground">
              {item.term}
            </dt>
            <dd className="m-0 text-sm text-foreground wrap-anywhere">{item.value}</dd>
          </dl>
        </li>
      ))}
    </Stack>
  );
}
