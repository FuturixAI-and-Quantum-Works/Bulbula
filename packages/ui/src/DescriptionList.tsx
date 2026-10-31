import { cn } from "./cn";
import { Text } from "./Text";

/**
 * Labelled facts about one record: a number's provider, a campaign's agent, a
 * source's byte size.
 *
 * A real `<dl>` rather than a two-column grid of text, because the association is the
 * point. A screen reader announces "Provider, Twilio" as one unit, where two adjacent
 * `Text` elements are two unrelated strings and the user has to infer the pairing from
 * reading order, which breaks entirely once the layout goes to two columns and the
 * reading order interleaves.
 *
 * ## Why the terms are a prop rather than children
 *
 * The `<dt>`/`<dd>` pairing is the whole contract, and children would let a caller
 * emit a `dd` with no `dt` or wrap a pair in a `div`, both of which are invalid
 * inside a `dl` and both of which silently lose the association. An array of items
 * cannot express either mistake.
 */

export type DescriptionItem = {
  /** What the value is. A short noun phrase. */
  term: string;
  /**
   * The value. A node rather than a string so a fact can be a `Badge`, a link, or
   * monospaced text. A provider's own number id is more readable in mono, and
   * "unbound" reads better as a muted phrase than as an empty cell.
   */
  value: React.ReactNode;
};

export type DescriptionListProps = {
  items: readonly DescriptionItem[];
  /**
   * `inline` puts each term above its value in a wrapping row, which suits a compact
   * strip of facts under a heading. `stacked` is a single column, for a narrow panel.
   * `columns` is a two-column grid of term/value pairs, for a detail page.
   * `rows` is one pair per line with the terms in a column down the left, for a record
   * the reader checks field by field, like an invitation, or a short explanation where
   * the terms are the headings of what follows ("What happened", "What to try"). On a
   * phone each term sits above its value.
   * `split` is one column of rows with the term to the left of its value, in a fixed
   * term column so the values line up: the facts rail of a card.
   */
  layout?: "inline" | "stacked" | "columns" | "rows" | "split";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

const layoutClass = {
  // Wrapping rather than scrolling: a strip of facts is exactly the content that
  // should reflow on a phone rather than needing a scrollbar.
  inline: "flex flex-row flex-wrap gap-x-8 gap-y-3",
  stacked: "flex flex-col gap-3",
  columns: "grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3",
  rows: "flex flex-col gap-4",
  split: "flex flex-col gap-3",
} satisfies Record<NonNullable<DescriptionListProps["layout"]>, string>;

/** One term and its value. Side by side in `rows` and `split`, stacked in every other layout. */
const pairClass = {
  inline: "flex flex-col gap-1",
  stacked: "flex flex-col gap-1",
  columns: "flex flex-col gap-1",
  rows: "grid grid-cols-1 gap-1 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-4",
  split: "flex flex-row items-baseline gap-3",
} satisfies Record<NonNullable<DescriptionListProps["layout"]>, string>;

export function DescriptionList({ items, layout = "inline", className }: DescriptionListProps) {
  const isSplit = layout === "split";
  return (
    <dl className={cn("m-0 min-w-0", layoutClass[layout], className)}>
      {items.map((item) => (
        // A wrapper per pair keeps the term and its value together when the list
        // wraps or becomes a grid. `<div>` is valid inside a `<dl>` as of HTML 5.2
        // precisely for this, and it is what stops a two-column layout pairing one
        // item's term with the next item's value.
        <div key={item.term} className={cn("min-w-0", pairClass[layout])}>
          <Text as="dt" size="sm" tone="muted" className={cn(isSplit && "w-term shrink-0")}>
            {item.term}
          </Text>
          <Text
            as="dd"
            size={isSplit ? "sm" : "md"}
            className={cn("m-0", isSplit && "min-w-0 flex-1")}
          >
            {item.value}
          </Text>
        </div>
      ))}
    </dl>
  );
}
