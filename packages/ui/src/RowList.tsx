import { Card } from "./Card";

/**
 * A list of rows that read as one object: a hairline card with a rule between rows.
 *
 * The container for `SettingRow` and `ReviewRow`. A real list, so a screen reader
 * announces how many rows there are before reading them. It clips its children to the
 * rounded corners, so a row's hover fill never squares them off.
 */

export type RowListProps = {
  /** What the list holds, for assistive technology. */
  label: string;
  /** `SettingRow`s or `ReviewRow`s. */
  children: React.ReactNode;
};

export function RowList({ label, children }: RowListProps) {
  return (
    <Card padding="none">
      <ul
        aria-label={label}
        className="list-none m-0 p-0 flex flex-col overflow-hidden rounded-xl divide-y divide-border-subtle"
      >
        {children}
      </ul>
    </Card>
  );
}
