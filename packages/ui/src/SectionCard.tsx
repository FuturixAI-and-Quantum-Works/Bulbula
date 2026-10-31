import { useId } from "react";
import { Card } from "./Card";
import { cn } from "./cn";
import { Heading } from "./Heading";
import { Text } from "./Text";

/**
 * One section of a long settings page: a card with its title and a line saying what it
 * is for, and room on the right of the header for a state such as "Edited".
 *
 * It is a labelled `section` with an `id`, so a rail beside the page can link to it and
 * a screen reader lands on a named region. The top margin on scroll keeps the heading
 * clear of whatever sticks to the top of the viewport when the rail jumps here.
 *
 * Not a `Fieldset`. A fieldset names a group of controls inside a form; this names a
 * block of the page, and holds fieldsets.
 */

export type SectionCardProps = {
  /** Also the anchor a rail links to. */
  id: string;
  title: string;
  /** What the section is for, in a sentence. */
  description?: React.ReactNode;
  /** The state beside the title, such as an "Edited" mark or the provider in use. */
  aside?: React.ReactNode;
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SectionCard({
  id,
  title,
  description,
  aside,
  children,
  className,
}: SectionCardProps) {
  const headingId = useId();
  return (
    <Card as="section" id={id} aria-labelledby={headingId} className={cn("scroll-mt-6", className)}>
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <Heading level={2} size="lg" id={headingId}>
              {title}
            </Heading>
            {description === undefined ? null : (
              <Text size="sm" tone="subtle">
                {description}
              </Text>
            )}
          </div>
          {aside === undefined ? null : (
            <div className="flex shrink-0 flex-wrap items-center gap-3">{aside}</div>
          )}
        </div>
        {children}
      </div>
    </Card>
  );
}
