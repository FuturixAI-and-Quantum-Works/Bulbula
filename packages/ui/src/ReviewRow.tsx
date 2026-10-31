import { Text } from "./Text";

/**
 * One answer in a review: what it is called, what was chosen, and the way back to
 * change it.
 *
 * The term sits in a fixed column so a stack of rows lines up down the page and the
 * eye can read the left edge as a list of questions and the middle as the answers. The
 * action, usually a "Change" link, is the caller's.
 */

export type ReviewRowProps = {
  /** The question this answers, such as "Voice". */
  term: string;
  /** The answer, as one or two lines. */
  children: React.ReactNode;
  /** The control that goes back to this answer. */
  action?: React.ReactNode;
};

export function ReviewRow({ term, children, action }: ReviewRowProps) {
  return (
    <li className="flex items-center gap-4 px-5 py-3 min-h-touch">
      <Text as="span" size="sm" tone="subtle" className="shrink-0 w-18 sm:w-24">
        {term}
      </Text>
      <div className="flex flex-col flex-1 min-w-0">{children}</div>
      {action === undefined ? null : <span className="shrink-0">{action}</span>}
    </li>
  );
}
