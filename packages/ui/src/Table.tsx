import { cn } from "./cn";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A data table.
 *
 * The one place in the design system that renders `<table>` and its parts. A
 * campaign's contacts, a workspace's numbers, and a knowledge base's sources are all
 * genuinely tabular (a row means one record and a column means one field of it), and
 * a list of `<div>`s carrying `role="row"` gives a screen reader user none of what a
 * real table does: no row and column counts announced on entry, no "column 3 of 5"
 * as they move, and no way to navigate by cell.
 *
 * The container is a flat hairline box with a 24px radius and no shadow. The header
 * row sits on the sunken surface in small uppercase type, rows are at least 52px
 * tall and divided by a faint rule, and a row's state (hover, selected, live) is a
 * tint of the whole row.
 *
 * ## Why the parts share this file
 *
 * `AGENTS.md` §2 asks for one component per file and forbids "a second nameable,
 * reusable thing" alongside. A `TableCell` is not that: outside a `TableRow` it is
 * invalid HTML, so the parts are one compound component rather than several
 * primitives that happen to be related. Same shape as `Menu` and its items.
 *
 * ## Overflow
 *
 * The scroll container is inside this primitive rather than left to the page. A
 * five-column table cannot fit 390px, and the alternative to scrolling it here is a
 * horizontal scrollbar on the whole document, which reads as a page bug rather than
 * a table that is wider than the phone. `AGENTS.md` §3a is the general form of this:
 * do not leave overflow to the page.
 *
 * The container takes `tabindex="0"` when it scrolls so a keyboard user can reach the
 * hidden columns at all; without it the only way to scroll a table is a pointer.
 */

export type TableProps = {
  /**
   * What the table lists, for assistive technology. Required, and rendered as a
   * visible `<caption>` only when `captionVisible` is set.
   *
   * Required because a table announced with no name leaves a screen reader user
   * counting columns to work out what they are reading. Two tables on one page, such
   * as a campaign's contacts and its numbers, are indistinguishable without it.
   */
  caption: string;
  /** Shows the caption above the table rather than only announcing it. */
  captionVisible?: boolean;
  /** `TableHead` and `TableBody`. */
  children: React.ReactNode;
  /**
   * Row height. `comfortable` is the default; `compact` is for a long, dense list
   * such as a call log, where more rows per screen matters more than air.
   *
   * Carried as a data attribute that the cells read through `group-data-*`
   * variants, rather than through React context. That keeps the table family
   * usable from server components, which a context provider would not be.
   */
  density?: "comfortable" | "compact";
  /**
   * Pins the header row while the body scrolls. The table then scrolls inside its
   * own box, capped at the panel-scroll height, because a sticky header only
   * sticks within its nearest scrolling ancestor and that ancestor is already
   * this container (see Overflow above).
   */
  stickyHeader?: boolean;
  /**
   * How tall a sticky-header table may grow before it scrolls. `panel` (the default)
   * is a fixed height, right for a table that is one section of a page. `viewport`
   * fills what is left of the screen, right for a table that is the page, so it does
   * not stop at a dozen rows above a block of empty space.
   */
  stickyHeight?: "panel" | "viewport";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Table({
  caption,
  captionVisible = false,
  density = "comfortable",
  stickyHeader = false,
  stickyHeight = "panel",
  children,
  className,
}: TableProps) {
  return (
    <div
      // Scrolls the table rather than the document. See the note above. The box owns
      // the hairline and the radius, and `overflow-x-auto` clips the header's
      // sunken fill to the rounded corners. `relative` so a visually hidden label in a
      // far column ("Actions") is contained here: an absolutely positioned element with no
      // positioned ancestor escapes every `overflow` clip and widens the whole document,
      // which put a horizontal scrollbar on the Agents, Calls and Numbers pages on a phone.
      className={cn(
        "relative w-full min-w-0 overflow-x-auto rounded-xl border border-border-default bg-surface",
        "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        stickyHeader && "overflow-y-auto",
        stickyHeader && stickyHeight === "panel" && "max-h-panel-scroll",
        stickyHeader && stickyHeight === "viewport" && "max-h-table-viewport",
      )}
      // Reachable by keyboard, and announced as a scrollable region rather than as a
      // stray focusable div.
      tabIndex={0}
      role="region"
      aria-label={caption}
    >
      <table
        data-density={density}
        data-sticky-header={stickyHeader || undefined}
        className={cn(
          "group/table",
          // `auto` rather than `fixed`: these tables hold a phone number beside a
          // status badge beside a timestamp, and the natural widths are more useful
          // than equal ones.
          "w-full border-collapse text-start",
          className,
        )}
      >
        <caption
          className={cn(
            "text-start",
            captionVisible
              ? "px-4 py-3 text-sm font-medium text-muted-foreground"
              : // The same treatment `VisuallyHidden` applies. Inlined rather than
                // composed, because `<caption>` must be the table's first child and
                // wrapping it in another element moves it out of that position.
                "absolute w-px h-px p-0 -m-px overflow-hidden whitespace-nowrap [clip-path:inset(50%)]",
          )}
        >
          {caption}
        </caption>
        {children}
      </table>
    </div>
  );
}

export type TableHeadProps = {
  children: React.ReactNode;
  className?: string;
};

/** The header row group. Holds one `TableRow` of `TableHeaderCell`s. */
export function TableHead({ children, className }: TableHeadProps) {
  // The rule under the header lives on the header cells, not here: with collapsed
  // borders a border on `<thead>` does not travel with a sticky header and the
  // rule is left behind as the body scrolls under it.
  return <thead className={className}>{children}</thead>;
}

export type TableBodyProps = {
  children: React.ReactNode;
  className?: string;
};

export function TableBody({ children, className }: TableBodyProps) {
  return <tbody className={className}>{children}</tbody>;
}

export type TableRowProps = {
  children: React.ReactNode;
  /**
   * A hover tint, for a row that is clickable or that the eye has to track across
   * many columns. Off by default: a hover state on a row nothing happens to is a
   * false affordance.
   */
  interactive?: boolean;
  /**
   * Marks a row that needs attention. `warning` tints it amber, for a row that
   * needs a fix. `live` tints it teal, for a call in progress; it holds its tint
   * on hover because the row is already the loudest thing on the page. The tint
   * alone would be colour as the only channel, so the row's own content must
   * still say what is going on.
   */
  tone?: "default" | "warning" | "live";
  /** The row the user has chosen, such as the call open in a side panel. */
  selected?: boolean;
  className?: string;
};

export function TableRow({
  children,
  interactive = false,
  tone = "default",
  selected = false,
  className,
}: TableRowProps) {
  return (
    <tr
      data-tone={tone === "default" ? undefined : tone}
      data-selected={selected || undefined}
      className={cn(
        // A rule between rows rather than around them, and dropped on the last row so
        // the table does not end in a line that reads as a cut-off row.
        "border-b border-b-border-subtle last:border-b-0",
        // A floor rather than a fixed height: table rows grow to fit their content.
        "h-13 group-data-[density=compact]/table:h-10",
        selected && "bg-surface-selected",
        tone === "warning" && "bg-warning-subtle",
        tone === "live" && "bg-live-subtle",
        // `relative` so a link in one cell can stretch over the whole row (`TextLink`'s
        // `stretched` layer) and the row, not the page, is what it covers.
        interactive && "relative transition-colors duration-instant ease-out",
        // A selected row keeps its tint and a live row keeps its own, so hover only
        // lifts a row that has no state of its own to show.
        interactive && tone !== "live" && !selected && "hover:bg-surface-hover",
        className,
      )}
    >
      {children}
    </tr>
  );
}

export type TableGroupRowProps = {
  /** How many columns the table has, so the label spans all of them. */
  columns: number;
  /** The group's name: "History". */
  children: React.ReactNode;
  className?: string;
};

/**
 * A label row that splits a table into groups, such as live calls above history.
 *
 * A row of its own rather than a second table, so the columns of both groups line up
 * and a screen reader still counts one table. A data cell and not a header: a `th` with
 * `scope="colgroup"` would be read as the column header of every cell in the table, the
 * rows above the label included, when it only introduces the rows that follow it.
 */
export function TableGroupRow({ columns, children, className }: TableGroupRowProps) {
  return (
    <tr className={cn("border-b border-b-border-subtle", className)}>
      <td
        colSpan={columns}
        className="bg-background-sunken px-4 py-2 text-start text-xs font-medium uppercase tracking-wider text-subtle-foreground"
      >
        {children}
      </td>
    </tr>
  );
}

/** Horizontal alignment. `end` is for numbers, which read right-aligned. */
type CellAlign = "start" | "end";

const alignClass = {
  start: "text-start",
  end: "text-end",
} satisfies Record<CellAlign, string>;

export type TableHeaderCellProps = {
  children: React.ReactNode;
  /** `end` for a numeric column, matching the cells below it. */
  align?: CellAlign;
  /**
   * Which axis this header labels. `col` is the default and correct for nearly every
   * table; `row` is for the first cell of a row when that cell names the row.
   */
  scope?: "col" | "row";
  /** Hides the label visually while keeping it as the column's accessible name. */
  labelHidden?: boolean;
  className?: string;
};

export function TableHeaderCell({
  children,
  align = "start",
  scope = "col",
  labelHidden = false,
  className,
}: TableHeaderCellProps) {
  return (
    <th
      // Without an explicit scope a screen reader has to guess which cells a header
      // governs, and guesses wrong on any table that is not perfectly rectangular.
      scope={scope}
      className={cn(
        "h-10 py-2 px-3 first:ps-4 last:pe-4",
        "border-b border-b-border-subtle bg-background-sunken",
        // Opaque, so rows scrolling underneath do not show through the pinned header.
        "group-data-[sticky-header]/table:sticky group-data-[sticky-header]/table:top-0 group-data-[sticky-header]/table:z-10",
        "text-xs font-medium uppercase tracking-wider text-subtle-foreground",
        // Column headers do not wrap: a two-line header makes the whole header row
        // taller and the table's rhythm inconsistent between pages.
        "whitespace-nowrap align-middle",
        alignClass[align],
        className,
      )}
    >
      {/*
        The label is hidden inside the cell rather than the cell being hidden. An
        `sr-only` header takes the cell out of the layout, so the rule under the header
        row stops short above that column and the table looks cut off at the edge.
      */}
      {labelHidden ? <VisuallyHidden>{children}</VisuallyHidden> : children}
    </th>
  );
}

export type TableCellProps = {
  children: React.ReactNode;
  align?: CellAlign;
  /**
   * Keeps the cell on one line. For a phone number or a timestamp, where a wrap
   * makes the value harder to read than a scroll does.
   */
  nowrap?: boolean;
  /**
   * Tabular figures, for a column of numbers.
   *
   * A prop rather than something the caller adds, because a feature file writing
   * `tabular-nums` onto a cell is restyling a primitive, the case AGENTS.md §2
   * names as a missing variant. It belongs here: proportional digits are not the
   * same width, so a column of durations comes out ragged and two rows
   * cannot be compared digit against digit, which is the entire reason the column
   * is a column.
   */
  tabular?: boolean;
  className?: string;
};

export function TableCell({
  children,
  align = "start",
  nowrap = false,
  tabular = false,
  className,
}: TableCellProps) {
  return (
    <td
      className={cn(
        "px-3 first:ps-4 last:pe-4",
        "py-3 group-data-[density=compact]/table:py-1.5",
        "text-sm text-foreground align-middle",
        alignClass[align],
        nowrap && "whitespace-nowrap",
        tabular && "tabular-nums",
        className,
      )}
    >
      {children}
    </td>
  );
}
