import { Card } from "./Card";
import { Badge } from "./Badge";
import { cn } from "./cn";
import { Text } from "./Text";

/**
 * A short ordered list of what is about to happen, in a card, with one step marked as
 * where the reader is now.
 *
 * `NumberedSteps` is the open, three-column form for an empty page. This is the
 * enclosed, vertical one for a narrow panel beside a form: each step is a row with its
 * number, a title and a line of detail, and the current step carries a badge so the
 * position survives greyscale.
 *
 * A real ordered list, so a screen reader hears "1 of 3". The numbers are decoration
 * for the eye and hidden from it.
 */

export type StepListItem = {
  title: string;
  description: string;
};

export type StepListProps = {
  steps: readonly StepListItem[];
  /** Which step the reader is on, counting from zero. Omit it to mark none. */
  currentIndex?: number;
  /** The words on the current step's badge. */
  currentLabel?: string;
  /** Names the list for assistive technology. */
  label: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function StepList({
  steps,
  currentIndex,
  currentLabel = "You are here",
  label,
  className,
}: StepListProps) {
  return (
    <Card padding="none" className={cn("overflow-hidden", className)}>
      <ol aria-label={label} className="m-0 flex list-none flex-col p-0">
        {steps.map((step, index) => (
          <li
            key={step.title}
            className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-start gap-3 border-t border-border-subtle px-5 py-4 first:border-t-0"
          >
            <Text as="span" mono size="xs" tone="subtle" aria-hidden="true" className="pt-0.5">
              {String(index + 1).padStart(2, "0")}
            </Text>
            <span className="flex min-w-0 flex-col">
              <Text as="span" size="sm" weight="medium">
                {step.title}
              </Text>
              <Text as="span" size="sm" tone="muted">
                {step.description}
              </Text>
            </span>
            {index === currentIndex ? <Badge tone="info">{currentLabel}</Badge> : <span />}
          </li>
        ))}
      </ol>
    </Card>
  );
}
