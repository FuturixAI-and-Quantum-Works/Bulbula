import { cn } from "./cn";

/**
 * A row that spans a whole table, to name a group of rows ("Apps · 3") or to say a group
 * is empty.
 *
 * A row of the one table rather than a second table, so the columns of every group line
 * up and a screen reader still counts one table. The heading form is a row header for its
 * own row only: `scope="colgroup"` would make it the column header of every cell in the
 * table, so each cell of a later group would be announced under this group's name. The note
 * form is a plain cell holding a sentence.
 */

export type TableSectionRowProps = {
  /** How many columns the table has, so the row spans all of them. */
  columns: number;
  /** `heading` names a group. `note` is a sentence in the group's place, such as "None yet". */
  variant?: "heading" | "note";
  children: React.ReactNode;
  /** A link or button at the trailing edge of a heading, such as "Connect an app". */
  action?: React.ReactNode;
  className?: string;
};

export function TableSectionRow({
  columns,
  variant = "heading",
  children,
  action,
  className,
}: TableSectionRowProps) {
  if (variant === "note") {
    return (
      <tr className={cn("border-b border-b-border-subtle last:border-b-0", className)}>
        <td colSpan={columns} className="px-4 py-4 text-sm text-muted-foreground">
          {children}
        </td>
      </tr>
    );
  }

  return (
    <tr className={cn("border-b border-b-border-subtle", className)}>
      <th
        scope="row"
        colSpan={columns}
        className="px-4 pt-4 pb-2 text-start text-xs font-medium uppercase tracking-wider text-subtle-foreground"
      >
        <span className="flex items-center justify-between gap-3">
          <span>{children}</span>
          {action === undefined ? null : (
            <span className="font-medium normal-case tracking-normal text-sm">{action}</span>
          )}
        </span>
      </th>
    </tr>
  );
}
