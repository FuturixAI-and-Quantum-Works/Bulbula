import { cn } from "./cn";
import { Stack } from "./Stack";
import { Text } from "./Text";

/**
 * One labelled figure: a count, a rate, a cost.
 *
 * Exists because a row of figures appears on every surface in this product, and the
 * thing that makes such a row readable is not the styling — it is that each figure
 * says what it measures. "142" is not information; "142 dialled, including retries"
 * is. So `label` and `value` are required and `detail` is offered prominently, which
 * is a nudge rather than an enforcement.
 *
 * ## Why the value is a string
 *
 * The caller formats it. A count, a percentage, and a micro-dollar amount need three
 * different formatters, and `@voxai/core` already owns `formatMicroDollars` — a
 * `value: number` prop with a `format` enum here would be a second, competing place
 * where money gets rendered.
 *
 * Tabular figures throughout, so a row of tiles does not shift as its digits change.
 */

export type StatTileProps = {
  /** What the figure measures. A short noun phrase, not a sentence. */
  label: string;
  /** The figure, already formatted. */
  value: string;
  /**
   * What the figure counts, when the label alone invites a question. "Calls placed"
   * does not say whether a retry counts, and the answer belongs here rather than in a
   * tooltip nobody opens.
   */
  detail?: string;
  /**
   * A badge, dot, or icon beside the value — a status indicator for a live figure.
   * Not a trend arrow: this component makes no claim about direction, because a
   * figure going up is good or bad depending on which figure it is.
   */
  adornment?: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function StatTile({ label, value, detail, adornment, className }: StatTileProps) {
  return (
    // A description list, so the label and the figure are associated rather than
    // merely adjacent: a screen reader announces "Calls placed, 142" instead of two
    // unrelated strings. A plain stack of text would lose that.
    <dl className={cn("m-0 min-w-0", className)}>
      <Stack gap="xs">
        <Text as="dt" size="sm" tone="muted">
          {label}
        </Text>
        {/*
          `items-baseline` so an adornment beside a large number sits on the number's
          baseline rather than centred against its full height, which reads as
          misaligned next to type this size.
        */}
        <Text as="dd" size="lg" weight="semibold" tabular className="flex items-baseline gap-2">
          {value}
          {adornment}
        </Text>
        {detail === undefined ? null : (
          <Text size="xs" tone="subtle">
            {detail}
          </Text>
        )}
      </Stack>
    </dl>
  );
}
