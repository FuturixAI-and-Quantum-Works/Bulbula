import { cn } from "./cn";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A moment in time, shown as a short relative phrase with the exact moment kept
 * alongside it.
 *
 * "3 hours ago" is what someone scanning a call log wants, and the exact time is what
 * someone matching a call to a customer complaint needs. Showing only one fails one of
 * those two people, so the exact time travels with every relative one: in the `title`
 * for a pointer, and as hidden text for a screen reader, which cannot hover.
 *
 * The caller formats both strings. Formatting needs the workspace's timezone, which a
 * primitive has no business knowing, and a date formatted in the browser would be in
 * the browser's zone rather than the customer's.
 *
 * The one place in the design system that renders `<time>`.
 */

export type TimestampProps = Omit<React.ComponentPropsWithRef<"time">, "className" | "children"> & {
  /** The instant, as an ISO 8601 string, for machines. */
  dateTime: string;
  /** The short, visible form, such as "3 hours ago". */
  relative: string;
  /** The exact moment, in the zone the caller cares about. */
  absolute: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Timestamp({ dateTime, relative, absolute, className, ...rest }: TimestampProps) {
  return (
    <time {...rest} dateTime={dateTime} title={absolute} className={cn("tabular-nums", className)}>
      <span aria-hidden="true">{relative}</span>
      <VisuallyHidden>{absolute}</VisuallyHidden>
    </time>
  );
}
