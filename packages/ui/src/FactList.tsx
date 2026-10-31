import { cn } from "./cn";
import { Text } from "./Text";

/**
 * Labelled facts about one record, each term in a fixed column beside its value, so the
 * values line up down the card: what an app lets an agent do, who uses it, how it signs in.
 *
 * A real `<dl>`, for the reason `DescriptionList` is: the term and value are one unit to a
 * screen reader. Separate from it because that one stacks each term above its value, which
 * suits a wide detail page and not a narrow side card where eight words of value would
 * wrap under their own label.
 */

export type FactItem = {
  term: string;
  value: React.ReactNode;
};

export type FactListProps = {
  items: readonly FactItem[];
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function FactList({ items, className }: FactListProps) {
  return (
    <dl className={cn("m-0 grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2", className)}>
      {items.map((item) => (
        // A `div` per pair is valid inside a `dl` and keeps each term with its value.
        <div key={item.term} className="col-span-2 grid grid-cols-subgrid">
          <Text as="dt" size="sm" tone="muted">
            {item.term}
          </Text>
          <Text as="dd" size="sm" className="m-0">
            {item.value}
          </Text>
        </div>
      ))}
    </dl>
  );
}
