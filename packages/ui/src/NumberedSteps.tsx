import { cn } from "./cn";

/**
 * A short ordered explanation: how something works, in three or four steps, each a
 * title and a line of detail. For an empty page, where the best thing to show someone
 * is what will happen once they start.
 *
 * A real ordered list, so the steps are announced as "1 of 3". The numbers are drawn
 * in tinted circles and hidden from assistive technology, which counts the list
 * itself.
 */

export type NumberedStep = {
  title: string;
  description: string;
};

export type NumberedStepsProps = {
  steps: readonly NumberedStep[];
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function NumberedSteps({ steps, className }: NumberedStepsProps) {
  return (
    <ol
      className={cn(
        "list-none m-0 p-0 grid gap-4 grid-cols-1 md:grid-cols-3 text-start",
        className,
      )}
    >
      {steps.map((step, index) => (
        <li key={step.title} className="flex gap-3 items-start min-w-0">
          <span
            aria-hidden="true"
            className="inline-flex shrink-0 items-center justify-center size-7 rounded-full bg-accent-subtle text-accent-foreground font-mono text-xs font-medium"
          >
            {index + 1}
          </span>
          <span className="flex flex-col gap-1 min-w-0">
            <span className="text-sm font-medium text-foreground leading-snug">{step.title}</span>
            <span className="text-sm text-muted-foreground leading-normal">{step.description}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
