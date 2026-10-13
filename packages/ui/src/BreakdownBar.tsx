import { cn } from "./cn";
import { Row } from "./Row";
import { Stack } from "./Stack";
import { Text } from "./Text";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * One horizontal bar split into proportional segments, with a legend.
 *
 * For the question "which part of this dominates?" — which of five services a
 * call's cost went to, which of four stages a response spent its time in. A
 * stacked bar answers that in one glance where a table of five numbers needs
 * arithmetic, because the eye compares lengths far better than it compares digits.
 *
 * ## The legend is not optional
 *
 * Five segments distinguished only by hue is exactly the failure mode
 * `CallStatusDot`'s comment describes. So every segment appears in the legend with
 * its name and its formatted value, and the legend is the primary reading of the
 * data — the bar is the summary on top of it. That also means the component works
 * in greyscale and at a glance for someone who cannot separate teal from green.
 *
 * ## Why segment widths are custom properties
 *
 * A width is data here, not design. It cannot be a token, and it must not be a
 * literal in a class string: the lint rules reject that, and a class per
 * percentage would emit a new Tailwind rule for every value. So each segment
 * carries one custom property and the class reads it. Same technique as
 * `BarChart` and `Slider`'s fill.
 */

/**
 * One segment's width, as a percentage of the bar.
 *
 * A helper rather than an inline object because `React.CSSProperties` has no
 * index signature for custom properties. One justified assertion beats five.
 */
function segmentVars(fraction: number): React.CSSProperties {
  // SAFETY: the value is a percentage built from a clamped fraction, and a CSS
  // custom property accepts any value. The assertion only widens the key type,
  // which `CSSProperties` declines to model for custom properties.
  return { "--voxai-segment-width": `${fraction * 100}%` } as React.CSSProperties;
}

/**
 * The categorical palette, in order.
 *
 * Written out as literal class strings rather than composed from the index,
 * because Tailwind's scanner reads raw source text: a template like
 * `` `bg-series-${n}` `` never appears literally in the file, so no CSS is emitted
 * and every segment renders with no background. That trap has already removed a
 * component's entire fill in this repo — see the note in `Slider.tsx`.
 */
const SERIES_FILL = [
  "bg-series-1",
  "bg-series-2",
  "bg-series-3",
  "bg-series-4",
  "bg-series-5",
] as const;

/** How many categories the palette can distinguish. Past this, use a table. */
const MAX_SERIES = SERIES_FILL.length;

export type BreakdownSegment = {
  /** What this part is. Shown in the legend; never conveyed by color alone. */
  readonly label: string;
  /** The raw amount. Segments are sized as a share of their sum. */
  readonly value: number;
  /**
   * The amount as the user should read it — "$0.04", "320ms". Pre-formatted
   * because money must go through `formatMicroDollars` rather than being divided
   * here, and a primitive has no business knowing which unit this is.
   */
  readonly formatted: string;
};

export type BreakdownBarProps = {
  segments: readonly BreakdownSegment[];
  /** Names the whole breakdown for assistive technology, e.g. "Cost by service". */
  label: string;
  /**
   * Hides the legend, for a bar in a dense row where the values are already
   * beside it. Use sparingly: without a legend the bar is color-only.
   */
  hideLegend?: boolean;
  /** Shown after the legend, e.g. the total. */
  footer?: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function BreakdownBar({
  segments,
  label,
  hideLegend = false,
  footer,
  className,
}: BreakdownBarProps) {
  // Only the first five are drawn. A sixth would repeat a hue and read as the
  // same category twice, which is worse than omitting it.
  const shown = segments.slice(0, MAX_SERIES);
  const total = shown.reduce((sum, segment) => sum + Math.max(segment.value, 0), 0);

  return (
    <Stack gap="sm" className={cn("min-w-0", className)}>
      {/*
        The bar. Hidden from assistive technology because the legend below carries
        every label and value; announcing five unlabelled boxes first would make a
        screen reader user hear the data twice, once uselessly.
      */}
      <div
        aria-hidden="true"
        className={cn(
          "flex w-full flex-row overflow-hidden rounded-xs bg-background-sunken",
          // Tall enough to read as a bar rather than a rule, short enough to sit
          // in a card beside its legend.
          "h-2",
        )}
      >
        {total === 0
          ? null
          : shown.map((segment, index) => {
              const fraction = Math.max(segment.value, 0) / total;
              // A segment worth 0 draws nothing rather than a sliver, so an unused
              // service is visibly absent from the bar.
              if (fraction === 0) return null;
              return (
                <div
                  key={segment.label}
                  className={cn("h-full w-(--voxai-segment-width)", SERIES_FILL[index])}
                  style={segmentVars(fraction)}
                />
              );
            })}
      </div>

      {hideLegend ? (
        // The bar is decorative, so with no legend the data would exist nowhere in
        // the accessible tree at all.
        <VisuallyHidden as="div">
          <ul>
            {shown.map((segment) => (
              <li key={segment.label}>{`${segment.label}: ${segment.formatted}`}</li>
            ))}
          </ul>
        </VisuallyHidden>
      ) : (
        <Stack as="ul" gap="xs" aria-label={label} className="list-none m-0 p-0">
          {shown.map((segment, index) => (
            <Row as="li" key={segment.label} gap="sm" align="center" justify="between" wrap={false}>
              <Row gap="sm" align="center" wrap={false} className="min-w-0">
                {/*
                  The swatch ties the row to its slice of the bar. Decorative: the
                  label beside it is what names the category.
                */}
                <span
                  aria-hidden="true"
                  className={cn("size-2 shrink-0 rounded-full", SERIES_FILL[index])}
                />
                <Text as="span" size="xs" tone="muted" truncate>
                  {segment.label}
                </Text>
              </Row>
              <Text as="span" size="xs" weight="medium" tabular className="shrink-0">
                {segment.formatted}
              </Text>
            </Row>
          ))}
        </Stack>
      )}

      {footer === undefined ? null : footer}
    </Stack>
  );
}
