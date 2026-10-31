import { cn } from "./cn";
import { ProgressBar } from "./ProgressBar";
import { Sparkline } from "./Sparkline";
import { Stack } from "./Stack";
import { Text } from "./Text";

/**
 * One labelled figure: a count, a rate, a duration.
 *
 * Exists because a row of figures appears on every surface in this product, and the
 * thing that makes such a row readable is not the styling, it is that each figure
 * says what it measures. "142" is not information; "142 dialled, including retries"
 * is. So `label` and `value` are required and `detail` is offered prominently, which
 * is a nudge rather than an enforcement.
 *
 * The tile draws no box. The caller wraps it in a `Card`, and a dense `Card`
 * (`padding="md"`) is the right one, so the radius and padding are the card's.
 *
 * ## Why the value is a string
 *
 * The caller formats it. A count, a percentage and a duration need three different
 * formatters, so a `value: number` prop with a `format` enum here would be a second,
 * competing place where numbers get rendered.
 *
 * The figure is set in the display face with lining, tabular numerals, so a row of
 * tiles does not shift as its digits change and every digit sits on the baseline.
 */

export type StatTileProps = {
  /** What the figure measures. A short noun phrase, not a sentence. */
  label: string;
  /** The figure, already formatted. */
  value: string;
  /**
   * The figure's unit, set small beside it: "min", "ms". Apart from `value` so the
   * number keeps the display face and the unit does not compete with it, and so a
   * reader's eye still lands on the digits first.
   */
  unit?: string;
  /**
   * What the figure counts, when the label alone invites a question. "Calls placed"
   * does not say whether a retry counts, and the answer belongs here rather than in a
   * tooltip nobody opens.
   */
  detail?: string;
  /**
   * A badge, dot, or icon beside the value, as a status indicator for a live figure.
   * Not a trend arrow: this component makes no claim about direction, because a
   * figure going up is good or bad depending on which figure it is.
   */
  adornment?: React.ReactNode;
  /**
   * The change against the previous period, beside the figure. Pass a `DeltaChip`;
   * the tile does not compute it, because only the caller knows whether a rise is
   * good and how a near-zero baseline should read.
   */
  delta?: React.ReactNode;
  /**
   * The series behind the figure, oldest first, drawn as a sparkline at the
   * tile's right edge. Shape only; the figure carries the number.
   */
  trend?: readonly number[];
  /**
   * A share, from 0 to 1, drawn as a track under the figure. For a rate, where the
   * fill says at a glance how much of the whole it is and a sparkline would only say
   * which way it has moved.
   */
  meter?: { readonly fraction: number; readonly label: string };
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function StatTile({
  label,
  value,
  unit,
  detail,
  adornment,
  delta,
  trend,
  meter,
  className,
}: StatTileProps) {
  return (
    // A description list, so the label and the figure are associated rather than
    // merely adjacent: a screen reader announces "Calls placed, 142" instead of two
    // unrelated strings. A plain stack of text would lose that.
    <dl className={cn("m-0 min-w-0", className)}>
      <Stack gap="xs">
        <dt className="m-0 text-xs font-medium uppercase tracking-wider text-subtle-foreground">
          {label}
        </dt>
        <div className="flex items-end justify-between gap-3 min-w-0">
          {/*
            `items-baseline` so the delta beside a large number sits on the number's
            baseline rather than centred against its full height, which reads as
            misaligned next to type this size. The colour is on the `dd` and the type
            role on the inner span, so the two never compete in one class list.
          */}
          <dd className="m-0 flex flex-wrap items-baseline gap-x-2 gap-y-1 min-w-0 text-foreground">
            <span className="font-display text-stat">{value}</span>
            {unit === undefined ? null : (
              <Text as="span" size="sm" tone="muted">
                {unit}
              </Text>
            )}
            {delta}
            {adornment}
          </dd>
          {trend === undefined ? null : <Sparkline data={trend} className="shrink-0" />}
        </div>
        {meter === undefined ? null : (
          <ProgressBar
            label={meter.label}
            total={1}
            size="sm"
            segments={[{ value: meter.fraction, label: meter.label, tone: "success" }]}
          />
        )}
        {detail === undefined ? null : (
          <Text size="xs" tone="subtle">
            {detail}
          </Text>
        )}
      </Stack>
    </dl>
  );
}
