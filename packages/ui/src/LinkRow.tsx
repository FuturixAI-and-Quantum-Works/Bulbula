import { cn } from "./cn";
import { Text } from "./Text";

/**
 * One entry in a `RowList` that opens on a click anywhere: two lines, each with a
 * trailing fact, so a long list of records stays scannable at any width.
 *
 * The record's own link goes in `title`, with `TextLink`'s `layer="stretched"`, and
 * covers the row; a second link inside the row takes `layer="raised"` to keep its own
 * click. This element is the positioned ancestor the stretched link fills.
 *
 * Why two lines and not columns: a table of seven columns has to scroll sideways or break
 * words on a phone. Here the name and its trailing fact share the first line, the detail
 * and its fact share the second, and the trailing facts never shrink, so the name is the
 * thing that truncates and nothing ever wraps mid-word. The trailing edge still lines up
 * from row to row, which keeps a column of times or lengths readable by eye.
 */

export type LinkRowProps = {
  /** A mark before the text, such as an icon. Decorative; dropped on a phone. */
  leading?: React.ReactNode;
  /** The record's name, usually its stretched link. */
  title: React.ReactNode;
  /** A state beside the name, such as a `Status`. Shown only when it says something. */
  status?: React.ReactNode;
  /** The first line's trailing fact, such as when it happened. */
  titleEnd?: React.ReactNode;
  /** The second line. */
  description?: React.ReactNode;
  /** The second line's trailing fact, such as how long it lasted. */
  descriptionEnd?: React.ReactNode;
  /** A control after the text, such as a Cancel button. */
  action?: React.ReactNode;
  /** `live` tints the row teal for something happening now, and holds the tint on hover. */
  tone?: "default" | "live";
  /** A hook for tests and scripts to find one row. Not styling. */
  "data-item"?: string;
};

export function LinkRow({
  leading,
  title,
  status,
  titleEnd,
  description,
  descriptionEnd,
  action,
  tone = "default",
  "data-item": dataItem,
}: LinkRowProps) {
  return (
    <li
      data-item={dataItem}
      className={cn(
        "relative flex min-h-touch items-center gap-3 px-4 py-3 transition-colors duration-instant ease-out",
        tone === "live" ? "bg-live-subtle" : "hover:bg-surface-hover",
      )}
    >
      {leading === undefined ? null : (
        <span aria-hidden="true" className="hidden shrink-0 text-subtle-foreground sm:inline-flex">
          {leading}
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Text as="span" size="sm" weight="medium" truncate>
              {title}
            </Text>
            {status === undefined || status === null ? null : (
              <span className="shrink-0">{status}</span>
            )}
          </div>
          {titleEnd === undefined ? null : (
            <Text as="span" size="sm" tone="muted" tabular className="shrink-0">
              {titleEnd}
            </Text>
          )}
        </div>
        {description === undefined && descriptionEnd === undefined ? null : (
          <div className="flex min-w-0 items-baseline justify-between gap-3">
            <Text as="span" size="xs" tone="subtle" truncate>
              {description}
            </Text>
            {descriptionEnd === undefined ? null : (
              <Text as="span" size="xs" tone="subtle" tabular className="shrink-0">
                {descriptionEnd}
              </Text>
            )}
          </div>
        )}
      </div>
      {action === undefined ? null : <span className="relative z-10 shrink-0">{action}</span>}
    </li>
  );
}
