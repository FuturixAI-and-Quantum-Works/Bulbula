import { cn } from "./cn";
import { percentVar, toneFill, type ChartTone } from "./chart-support";
import { Text } from "./Text";

/**
 * A ranked list of shares: each row a name, a count, its percentage and a bar.
 *
 * For "where do the calls go" questions, such as how calls ended, which agent took them
 * or which way they ran, where a pie would force the reader to compare angles and a
 * table gives numbers with no shape. The bar is the share of the whole, so rows are
 * comparable at a glance, and the figures are text beside it, so nothing is carried by
 * length or colour alone.
 *
 * ## Every row can lead somewhere
 *
 * Each row is one link with the caller's element (`as`), so it is middle-clickable,
 * focusable and announced as a link, and the whole row is the target rather than just
 * its name. A breakdown that cannot be followed is a report; one that can is a way into
 * the records behind it.
 */

export type BreakdownRow = {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  /** This row's share of the whole, from 0 to 1. Sets the bar and the percentage. */
  readonly share: number;
  /** A second line under the label, such as a rate or an average. */
  readonly detail?: string;
  readonly tone?: ChartTone;
  readonly href: string;
  /** Names the destination for a screen reader. Defaults to "View these calls". */
  readonly hrefLabel?: string;
};

export type BreakdownListProps = {
  rows: readonly BreakdownRow[];
  /** Names the list for assistive technology. */
  label: string;
  /** What the value counts, spoken after it: "calls". */
  unit: string;
  formatValue?: (value: number) => string;
  /** The router's link component, for client-side navigation. Defaults to `a`. */
  as?: React.ElementType;
  className?: string;
};

/** "<1%" for a real but tiny share, so one call in a thousand does not read as none. */
function percentText(share: number): string {
  const percent = Math.round(share * 100);
  return percent === 0 && share > 0 ? "<1%" : `${percent}%`;
}

export function BreakdownList({
  rows,
  label,
  unit,
  formatValue = String,
  as: Link = "a",
  className,
}: BreakdownListProps) {
  return (
    <ul aria-label={label} className={cn("m-0 flex list-none flex-col gap-1 p-0", className)}>
      {rows.map((row) => (
        <li key={row.key} className="min-w-0">
          <Link
            href={row.href}
            aria-label={`${row.label}: ${formatValue(row.value)} ${unit}, ${percentText(row.share)}. ${row.hrefLabel ?? "View these calls"}`}
            className={cn(
              "flex min-w-0 flex-col gap-1.5 rounded-sm px-2 py-2 -mx-2 no-underline text-inherit",
              "transition-colors duration-instant ease-out hover:bg-surface-hover",
              "outline-none focus-visible:outline-2 focus-visible:outline-ring",
            )}
          >
            <span className="flex min-w-0 flex-row items-baseline justify-between gap-3">
              <Text as="span" size="sm" weight="medium" className="min-w-0 truncate">
                {row.label}
              </Text>
              <span className="flex shrink-0 flex-row items-baseline gap-2">
                <Text as="span" size="sm" tabular>
                  {formatValue(row.value)}
                </Text>
                <Text as="span" size="xs" tone="subtle" tabular className="w-10 text-end">
                  {percentText(row.share)}
                </Text>
              </span>
            </span>
            <span className="block h-1.5 w-full overflow-hidden rounded-pill border border-border-default bg-meter-track">
              <span
                className={cn(
                  "block h-full rounded-pill w-(--voxai-share)",
                  toneFill[row.tone ?? "accent"],
                )}
                style={percentVar("--voxai-share", row.share)}
              />
            </span>
            {row.detail === undefined ? null : (
              <Text as="span" size="xs" tone="subtle">
                {row.detail}
              </Text>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}
