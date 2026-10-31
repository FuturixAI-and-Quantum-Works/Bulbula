import { cn } from "./cn";

/**
 * Where someone is in a short sequence of steps, such as a setup flow.
 *
 * An ordered list, with `aria-current="step"` on the current one, so a screen reader
 * says "step 2 of 4, current". Finished steps can be revisited: `onSelect` makes
 * them buttons; steps not reached yet are plain text, since jumping ahead past an
 * unanswered step leaves the flow half filled.
 */

export type StepIndicatorProps = {
  /** The step names, in order. */
  steps: readonly string[];
  /** Zero-based index of the current step. */
  current: number;
  /** Called with a finished step's index when it is chosen. */
  onSelect?: (index: number) => void;
  /** Names the list for assistive technology. */
  label?: string;
  className?: string;
};

const pill = [
  "inline-flex items-center gap-2 min-h-touch px-3 rounded-pill border text-sm leading-snug",
  "transition-[background-color,border-color,color] duration-fast ease-out",
].join(" ");

const number =
  "inline-flex items-center justify-center size-5 rounded-full font-mono text-xs font-medium";

export function StepIndicator({
  steps,
  current,
  onSelect,
  label = "Progress",
  className,
}: StepIndicatorProps) {
  return (
    <ol aria-label={label} className={cn("flex flex-wrap gap-2 list-none m-0 p-0", className)}>
      {steps.map((step, index) => {
        const isCurrent = index === current;
        const isDone = index < current;
        const content = (
          <>
            <span
              className={cn(
                number,
                isCurrent && "bg-accent-solid text-on-accent",
                isDone && "bg-accent-subtle text-accent-foreground",
                !isCurrent && !isDone && "bg-neutral-subtle text-muted-foreground",
              )}
            >
              {index + 1}
            </span>
            <span>{step}</span>
          </>
        );
        return (
          <li key={step} aria-current={isCurrent ? "step" : undefined}>
            {isDone && onSelect !== undefined ? (
              <button
                type="button"
                onClick={() => onSelect(index)}
                className={cn(
                  pill,
                  "cursor-pointer border-border-default bg-surface text-foreground",
                  "hover:bg-surface-hover",
                  "outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
                )}
              >
                {content}
              </button>
            ) : (
              <span
                className={cn(
                  pill,
                  isCurrent
                    ? "border-accent bg-accent-subtle text-accent-foreground font-medium"
                    : "border-border-subtle bg-surface text-muted-foreground",
                )}
              >
                {content}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
