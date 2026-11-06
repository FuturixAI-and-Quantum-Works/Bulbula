import { cn } from "./cn";

/**
 * A list whose rows are separated by a hairline, with no card of its own.
 *
 * `RowList` is the same idea inside a bordered card, for a list that is the whole
 * object. This is for rows inside a card that already frames them, where a second border
 * would nest one box in another. A real list, so a screen reader announces how many rows
 * there are.
 */

export type RuleListProps = {
  /** What the list holds, for assistive technology. */
  label: string;
  /** Rows, each a `li`: a `Row` with `as="li"`. */
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function RuleList({ label, children, className }: RuleListProps) {
  return (
    <ul
      aria-label={label}
      className={cn("m-0 flex list-none flex-col divide-y divide-border-subtle p-0", className)}
    >
      {children}
    </ul>
  );
}
