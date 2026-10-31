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
   * `rows` is one pair per line with the terms in a fixed column down the left, so the
   * values line up: a record the reader checks field by field, like an invitation or the
   * facts rail of a card, or a short explanation where the terms are the headings of what
   * follows ("What happened", "What to try"). On a phone each term sits above its value.
   * `aligned` puts each term in a fixed column beside its value so the values line up down
   * a narrow side card, where a long value would otherwise wrap under its own label.
   */
  layout?: "inline" | "stacked" | "columns" | "rows" | "aligned";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

const layoutClass = {
  // Wrapping rather than scrolling: a strip of facts is exactly the content that
  // should reflow on a phone rather than needing a scrollbar.
  inline: "flex flex-row flex-wrap gap-x-8 gap-y-3",
  stacked: "flex flex-col gap-3",
  columns: "grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3",
  rows: "flex flex-col gap-3",
  aligned: "grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2",
} satisfies Record<NonNullable<DescriptionListProps["layout"]>, string>;

/**
 * One term and its value. Side by side in `rows`, a subgrid row in `aligned` so the term
 * and value share its two columns, and stacked in every other layout.
 */
const pairClass = {
  inline: "flex flex-col gap-1",
  stacked: "flex flex-col gap-1",
  columns: "flex flex-col gap-1",
  rows: "grid grid-cols-1 gap-1 sm:grid-cols-[var(--spacing-term)_minmax(0,1fr)] sm:items-baseline sm:gap-x-3",
  aligned: "col-span-2 grid grid-cols-subgrid",
} satisfies Record<NonNullable<DescriptionListProps["layout"]>, string>;

export function DescriptionList({ items, layout = "inline", className }: DescriptionListProps) {
  // A `rows` or `aligned` list is a column of short records, read at the dense size
  // beside its terms.
  const isDense = layout === "rows" || layout === "aligned";
  return (
    <dl className={cn("m-0 min-w-0", layoutClass[layout], className)}>
      {items.map((item) => (
        // A wrapper per pair keeps the term and its value together when the list
        // wraps or becomes a grid. `<div>` is valid inside a `<dl>` as of HTML 5.2
        // precisely for this, and it is what stops a two-column layout pairing one
        // item's term with the next item's value.
        <div key={item.term} className={cn("min-w-0", pairClass[layout])}>
          <Text as="dt" size="sm" tone="muted">
            {item.term}
          </Text>
          <Text as="dd" size={isDense ? "sm" : "md"} className="m-0 min-w-0">
            {item.value}
          </Text>
        </div>
      ))}
    </dl>
  );
}
