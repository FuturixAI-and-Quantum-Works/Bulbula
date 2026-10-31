import { Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";

/**
 * Where someone is in a short sequence of steps, such as a setup flow.
 *
 * One pill holding every step, so the whole route is visible at once and the current
 * step is the lifted segment inside it. An ordered list, with `aria-current="step"` on
 * the current one, so a screen reader says "step 2 of 6, current". A finished step shows
 * a tick in place of its number and can be revisited: `onSelect` makes it a button.
 * Steps not reached yet are plain text, since jumping ahead past an unanswered step
 * leaves the flow half filled.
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

const segment = [
  "flex items-center gap-3 flex-1 min-w-0 min-h-touch ps-2 pe-4 rounded-pill",
  "text-body-strong whitespace-nowrap no-underline",
  "transition-[background-color,color] duration-fast ease-out",
].join(" ");

const mark =
  "inline-flex shrink-0 items-center justify-center size-6 rounded-full border text-xs font-mono font-medium";

export function StepIndicator({
  steps,
  current,
  onSelect,
  label = "Progress",
  className,
}: StepIndicatorProps) {
  return (
    <ol
      aria-label={label}
      className={cn(
        "flex flex-wrap items-center gap-1 list-none m-0 p-1",
        "bg-surface border border-border-default rounded-pill",
        className,
      )}
    >
      {steps.map((step, index) => {
        const isCurrent = index === current;
        const isDone = index < current;
        const content = (
          <>
            <span
              aria-hidden="true"
              className={cn(
                mark,
                isCurrent || isDone
                  ? "bg-accent-solid border-accent-solid text-on-accent"
                  : "border-border-strong text-muted-foreground",
              )}
            >
              {isDone ? <Icon icon={Tick02Icon} size="xs" /> : index + 1}
            </span>
            <span className="truncate">{step}</span>
          </>
        );
        return (
          <li
            key={step}
            aria-current={isCurrent ? "step" : undefined}
            className="flex flex-1 basis-40 min-w-0"
          >
            {isDone && onSelect !== undefined ? (
              <button
                type="button"
                aria-label={`${step}, done`}
                onClick={() => onSelect(index)}
                className={cn(
                  segment,
                  "cursor-pointer bg-transparent text-muted-foreground",
                  "hover:bg-surface-hover hover:text-foreground",
                  "outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
                )}
              >
                {content}
              </button>
            ) : (
              <span
                className={cn(
                  segment,
                  isCurrent ? "bg-surface-selected text-foreground" : "text-muted-foreground",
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
