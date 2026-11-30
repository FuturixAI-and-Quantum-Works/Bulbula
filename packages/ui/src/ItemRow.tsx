import { Text } from "./Text";

/**
 * One thing in a `RowList` that you open to work on: its mark, its name and state, a
 * line about it, a few facts at the trailing edge, and the one control that opens it.
 *
 * The sibling of `SettingRow`, which turns a setting on in place and grows a panel under
 * itself. An item row never grows: whatever it opens (a drawer, a page) lives elsewhere,
 * so a list of twenty stays a list of twenty rows of the same height and the eye can run
 * down it.
 *
 * `leading` is drawn as given rather than boxed, so a `MonogramTile` or an `IconTile` keeps
 * its own frame. `meta` is the row's facts, such as tags naming what it covers. It drops
 * under the description on a narrow screen instead of squeezing the name.
 */

export type ItemRowProps = {
  /** A mark before the text, such as a `MonogramTile`. Decorative. */
  leading?: React.ReactNode;
  title: string;
  /** A state beside the name, such as a `Status`. */
  status?: React.ReactNode;
  /** One line under the name. */
  description?: React.ReactNode;
  /** Facts at the trailing edge, such as a row of `Tag`s. */
  meta?: React.ReactNode;
  /** The control that opens the item. */
  action?: React.ReactNode;
  /** A hook for tests and scripts to find one row. Not styling. */
  "data-item"?: string;
};

export function ItemRow({
  leading,
  title,
  status,
  description,
  meta,
  action,
  "data-item": dataItem,
}: ItemRowProps) {
  return (
    <li className="flex min-h-touch items-center gap-4 px-4 py-3" data-item={dataItem}>
      {leading === undefined ? null : (
        // Dropped on a phone, where the name needs the width more than the mark does.
        <span aria-hidden="true" className="hidden shrink-0 sm:inline-flex">
          {leading}
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1 md:flex-row md:items-center md:gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <Text as="span" size="sm" weight="medium">
              {title}
            </Text>
            {status}
          </div>
          {description === undefined || description === null ? null : (
            <Text as="div" size="xs" tone="subtle">
              {description}
            </Text>
          )}
        </div>
        {meta === undefined || meta === null ? null : (
          <div className="flex shrink-0 flex-wrap items-center gap-2">{meta}</div>
        )}
      </div>
      {action === undefined ? null : <span className="shrink-0">{action}</span>}
    </li>
  );
}
