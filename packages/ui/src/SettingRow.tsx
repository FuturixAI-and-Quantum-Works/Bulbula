import { Text } from "./Text";

/**
 * One setting in a `RowList`: a glyph, a name and what it does, and the control that
 * turns it on, with room below for the detail that only matters once it is on.
 *
 * The control is the caller's (a `Switch`, a link), so the row owns where it sits and
 * nothing about how it behaves. `children` is the panel under the text: the number to
 * transfer to, the calendar to book into. It is indented to line up with the text
 * above it, so it reads as belonging to the setting and not as the next row.
 */

export type SettingRowProps = {
  /** A glyph in a tile before the text, usually an `Icon`. Decorative. */
  icon?: React.ReactNode;
  title: string;
  description: string;
  /** A line under the description, such as what is connected or why it is unavailable. */
  note?: React.ReactNode;
  /** What turns the setting on, at the trailing edge. */
  control?: React.ReactNode;
  /** The detail shown while the setting is on. Leave it out while off. */
  children?: React.ReactNode;
};

export function SettingRow({
  icon,
  title,
  description,
  note,
  control,
  children,
}: SettingRowProps) {
  return (
    <li className="flex flex-col">
      <div className="flex items-center gap-4 px-5 py-4">
        {icon === undefined ? null : (
          <span
            aria-hidden="true"
            className="inline-flex shrink-0 items-center justify-center size-9 rounded-md border bg-background-sunken border-border-default text-muted-foreground"
          >
            {icon}
          </span>
        )}
        <div className="flex flex-col flex-1 min-w-0 gap-0.5">
          <Text size="sm" weight="medium">
            {title}
          </Text>
          <Text size="sm" tone="muted">
            {description}
          </Text>
          {note === undefined ? null : (
            <Text as="div" size="xs" tone="subtle">
              {note}
            </Text>
          )}
        </div>
        {control === undefined ? null : <span className="shrink-0">{control}</span>}
      </div>
      {children === undefined || children === null || children === false ? null : (
        <div className="flex flex-col gap-4 pb-5 pe-5 ps-5 sm:ps-18">{children}</div>
      )}
    </li>
  );
}
