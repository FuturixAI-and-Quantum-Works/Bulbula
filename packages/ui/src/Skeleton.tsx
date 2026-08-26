import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { radius, space } from "@voxai/tokens/space.stylex";
import { easing, loop } from "@voxai/tokens/motion.stylex";
import { media } from "@voxai/tokens/media.stylex";
import type { BaseProps } from "./style-props";

/**
 * A placeholder in the shape of the content that is loading.
 *
 * Worth the effort over a centered spinner only when the skeleton actually
 * matches the layout that replaces it. A skeleton whose shape is wrong causes
 * the page to jump when real content lands, which is more disruptive than a
 * spinner would have been.
 *
 * The whole group is announced once by the container rather than per shape,
 * because a screen reader reading "loading" twelve times for a twelve-row table
 * is worse than silence.
 */

const pulse = stylex.keyframes({
  "0%": { opacity: 1 },
  "50%": { opacity: 0.45 },
  "100%": { opacity: 1 },
});

const styles = stylex.create({
  placeholder: {
    backgroundColor: color.bgSunken,
    borderRadius: radius.sm,
    // Never lets a skeleton collapse to nothing inside a flex parent.
    flexShrink: 0,

    // A pulsing placeholder is decoration rather than information, so it stops
    // entirely when motion is unwelcome and holds a dimmed state instead.
    //
    // Written per property rather than as one nested media block: StyleX accepts
    // a conditional only as the value of a property, and a media query used as a
    // block of properties fails the build with "Invalid pseudo or at-rule".
    animationName: { default: pulse, [media.reducedMotion]: "none" },
    opacity: { default: null, [media.reducedMotion]: 0.7 },
    animationDuration: loop.pulse,
    animationTimingFunction: easing.inOut,
    animationIterationCount: "infinite",
  },

  /** A line of text. Height follows the line box rather than the glyph. */
  text: {
    height: space.md,
    borderRadius: radius.xs,
  },
  /** The last line of a paragraph, short so the block reads as prose. */
  textLast: {
    width: "60%",
  },

  circle: {
    borderRadius: radius.full,
  },

  group: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
  },
});

export type SkeletonProps = BaseProps & {
  /**
   * `text` for a line of copy, `block` for a card or image, `circle` for an
   * avatar. Defaults to `block`.
   */
  variant?: "text" | "block" | "circle";
  /** CSS width. Defaults to filling the parent. */
  width?: string;
  /** CSS height. Required for `block` and `circle`; `text` derives its own. */
  height?: string;
};

export function Skeleton({ variant = "block", width, height, style, ...rest }: SkeletonProps) {
  return (
    <div
      {...rest}
      {...stylex.props(
        styles.placeholder,
        variant === "text" && styles.text,
        variant === "circle" && styles.circle,
        style,
      )}
      // Sizes come from the caller as CSS values rather than tokens, because a
      // skeleton traces the shape of specific content: a name column is 40% of
      // a row, not `space.xl`. Inline width and height are the only way to say
      // that, and they carry no color or spacing decision with them.
      style={{ width, height }}
      aria-hidden="true"
    />
  );
}

export type SkeletonTextProps = BaseProps & {
  /** Number of lines. The last one is shortened so the block reads as prose. */
  lines?: number;
  /** Announced to assistive technology in place of the individual shapes. */
  label?: string;
};

/**
 * Several text lines as one announced group, for a loading paragraph or a
 * loading list row.
 */
export function SkeletonText({ lines = 3, label = "Loading", style, ...rest }: SkeletonTextProps) {
  return (
    <div {...rest} {...stylex.props(styles.group, style)} role="status" aria-label={label}>
      {Array.from({ length: lines }, (_, index) => (
        <div
          key={index}
          {...stylex.props(
            styles.placeholder,
            styles.text,
            index === lines - 1 && lines > 1 && styles.textLast,
          )}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}
