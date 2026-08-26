import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { radius, size, space } from "@voxai/tokens/space.stylex";
import { Heading } from "./Heading";
import { Text } from "./Text";
import type { BaseProps } from "./style-props";

/**
 * What a surface shows when it has nothing to show.
 *
 * An empty state is a first-run experience, not an error. A user seeing one has
 * usually just arrived, so it has to answer what this screen is for and what to
 * do next, in that order. "No agents" alone answers neither.
 *
 * `action` is not optional by convention: an empty state with no way forward
 * leaves the user to hunt for the button themselves.
 */

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    textAlign: "center",
    gap: space.md,
    paddingBlock: space.huge,
    paddingInline: space.lg,
  },

  /** Inside a card or panel that already has its own padding. */
  compact: {
    paddingBlock: space.xxl,
  },

  icon: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: size.controlLg,
    height: size.controlLg,
    borderRadius: radius.full,
    backgroundColor: color.bgSunken,
    color: color.textSubtle,
    marginBlockEnd: space.xs,
  },

  body: {
    // Narrower than the reading measure: a centered paragraph is hard to scan
    // past a few lines, so the constraint keeps it to two or three.
    maxWidth: "34rem",
  },

  actions: {
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: space.sm,
    marginBlockStart: space.sm,
  },
});

export type EmptyStateProps = BaseProps & {
  /** What is missing, as a short noun phrase: "No agents yet". */
  title: string;
  /**
   * What this surface is for and what to do next. Two sentences at most; a
   * centered wall of text does not get read.
   */
  description?: string;
  /** A muted glyph above the title. Decorative, so it carries no meaning alone. */
  icon?: React.ReactNode;
  /** The way forward. A primary button, sometimes with a secondary beside it. */
  action?: React.ReactNode;
  /** Less vertical room, for an empty state nested inside a panel. */
  compact?: boolean;
};

export function EmptyState({
  title,
  description,
  icon,
  action,
  compact = false,
  style,
  ...rest
}: EmptyStateProps) {
  return (
    <div {...rest} {...stylex.props(styles.root, compact && styles.compact, style)}>
      {icon === undefined ? null : (
        <div {...stylex.props(styles.icon)} aria-hidden="true">
          {icon}
        </div>
      )}
      <Heading level={2} size="sm">
        {title}
      </Heading>
      {description === undefined ? null : (
        <Text tone="muted" size="sm" style={styles.body}>
          {description}
        </Text>
      )}
      {action === undefined ? null : <div {...stylex.props(styles.actions)}>{action}</div>}
    </div>
  );
}
