import { cn } from "./cn";
import { Text } from "./Text";

/**
 * A short sequence of steps laid end to end, each with a name and a measure, such as
 * the stages between a caller going quiet and the agent replying.
 *
 * Schematic, not to scale: every step takes the same width, because the point is the
 * order and the numbers, and a proportional bar would make a 200 ms step a sliver next
 * to a 1.5 s one. The caller says so in a caption under it.
 *
 * Each tone is a role in a call, so the strip uses the same colors the transcript
 * does: the caller's grey, a neutral wait, and the agent's saffron.
 */

export type SegmentTone = "caller" | "wait" | "allow" | "agent";

export type Segment = {
  label: string;
  /** The measure, such as "200 ms". */
  detail: string;
  tone: SegmentTone;
};

const tone = {
  caller: "border-border-default bg-speaker-user-subtle text-speaker-user",
  wait: "border-info-border bg-info-subtle text-info-foreground",
  allow: "border-neutral-border bg-neutral-subtle text-neutral-foreground",
  agent: "border-voice-border bg-voice-subtle text-voice-foreground",
} satisfies Record<SegmentTone, string>;

export type SegmentStripProps = {
  segments: readonly Segment[];
  /** The whole sequence in a sentence, for assistive technology. */
  label: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SegmentStrip({ segments, label, className }: SegmentStripProps) {
  return (
    <div role="img" aria-label={label} className={cn("flex gap-1 max-sm:flex-col", className)}>
      {segments.map((segment) => (
        <div
          key={segment.label}
          className={cn(
            "flex min-w-0 grow basis-0 flex-col gap-0.5 rounded-md border px-3 py-2",
            tone[segment.tone],
          )}
        >
          <Text as="span" size="xs" weight="medium" tone="inherit">
            {segment.label}
          </Text>
          <Text as="span" size="xs" tone="inherit" mono>
            {segment.detail}
          </Text>
        </div>
      ))}
    </div>
  );
}
