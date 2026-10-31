import { useId } from "react";
import { cn } from "./cn";
import { Heading } from "./Heading";
import { Row } from "./Row";
import { Stack } from "./Stack";

/**
 * One numbered part of a long form that sits in a single card.
 *
 * A setup form for a campaign has four parts that are done in order, and a column of
 * four separate cards makes each one look equally optional. Stacking the parts inside
 * one card, divided by a hairline and numbered, says "this is one thing with four
 * steps" and lets the summary beside it track them. The section is a landmark named
 * by its heading, so a screen reader can jump between the parts.
 *
 * The first section drops its top rule, so the card does not open with a line.
 */

export type FormSectionProps = {
  /** The part's name. Rendered as the section's `h2`. */
  title: string;
  /** Its position in the form, drawn in a small disc before the title. Decorative. */
  step?: number;
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function FormSection({ title, step, children, className }: FormSectionProps) {
  const headingId = useId();

  return (
    <Stack
      as="section"
      gap="lg"
      aria-labelledby={headingId}
      className={cn("p-6 border-t border-t-border-subtle first:border-t-0", className)}
    >
      <Row gap="md" align="center" wrap={false}>
        {step === undefined ? null : (
          <span
            aria-hidden="true"
            className="inline-flex shrink-0 items-center justify-center size-6 rounded-pill bg-surface-selected text-xs font-semibold text-foreground"
          >
            {step}
          </span>
        )}
        <Heading level={2} id={headingId}>
          {title}
        </Heading>
      </Row>
      {children}
    </Stack>
  );
}
