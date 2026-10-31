import { cn } from "./cn";
import { Heading } from "./Heading";
import { Row } from "./Row";
import { Stack } from "./Stack";
import { Text } from "./Text";

/**
 * The title block at the top of a page: a heading, an optional line of context,
 * and the page's actions.
 *
 * Exists as a primitive because every screen in the dashboard opens the same way,
 * and a dozen pages each assembling their own title row is a dozen chances for
 * the heading level, the gap, or the action alignment to drift. It also keeps the
 * `h1` in one place, so no page accidentally ships two of them or none.
 *
 * The actions sit on the title's row on a wide screen and wrap below it on a
 * narrow one, which `Row`'s wrapping gives for free. A separate mobile layout is
 * not needed and would be a second thing to maintain.
 */

export type PageHeaderProps = {
  /** The page title. Rendered as the page's only `h1`. */
  title: string;
  /**
   * One line saying what the surface is for, when the title alone is ambiguous.
   * Not a place for instructions — those belong in the content. A node rather than
   * a string so a line can carry a live dot or a link: what needs attention on the home
   * page, or the agents that use a tool. Keep it to inline content, since it sits inside
   * a paragraph.
   */
  description?: React.ReactNode;
  /**
   * A short label above the title, for a page that belongs to something bigger:
   * the agent's name above a "Prompt" tab, or the section a detail page sits in.
   */
  eyebrow?: string;
  /** The page's actions, at the trailing edge. Usually one primary button. */
  actions?: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function PageHeader({ title, description, eyebrow, actions, className }: PageHeaderProps) {
  return (
    <Row as="header" gap="lg" align="start" justify="between" className={cn("w-full", className)}>
      <Stack gap="xs" className="min-w-0">
        {eyebrow === undefined ? null : (
          <Text eyebrow size="xs" tone="muted">
            {eyebrow}
          </Text>
        )}
        <Heading level={1} size="xl">
          {title}
        </Heading>
        {description === undefined ? null : (
          // `prose` caps the measure. A one-line description on a 1600px monitor
          // otherwise runs the full width and stops reading as a subtitle.
          <Text tone="muted" size="sm" prose>
            {description}
          </Text>
        )}
      </Stack>
      {actions === undefined ? null : (
        // `shrink-0` so a long title truncates rather than squeezing the buttons,
        // and `ms-auto` keeps the actions at the trailing edge once the row wraps
        // and `justify-between` no longer applies.
        <Row gap="sm" align="center" className="shrink-0 ms-auto">
          {actions}
        </Row>
      )}
    </Row>
  );
}
