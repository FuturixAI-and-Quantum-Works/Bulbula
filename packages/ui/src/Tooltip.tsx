"use client";

import * as RadixTooltip from "@radix-ui/react-tooltip";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { layer, radius, shadow, space } from "@voxai/tokens/space.stylex";
import { duration, easing, exit } from "@voxai/tokens/motion.stylex";
import { font, fontSize, lineHeight } from "@voxai/tokens/type.stylex";
import type { StyleProp } from "./style-props";

/**
 * A hover and focus hint.
 *
 * A tooltip is only ever supplementary. It does not appear on a touch device,
 * it disappears the moment a pointer moves, and a screen reader user may never
 * hear it. So anything a user must know to operate a control belongs in a label
 * or help text, and a tooltip carries the extra detail that would clutter the
 * layout: what a technical setting means, the full text of something truncated,
 * the exact timestamp behind "3 minutes ago".
 *
 * Never put an action inside one. Never use one as the only accessible name for
 * an icon button; `IconButton` requires a real label for that reason.
 */

const tooltipEnter = stylex.keyframes({
  from: { opacity: 0, scale: "0.96" },
  to: { opacity: 1, scale: "1" },
});

/**
 * The exit only fades. Scaling back down on the way out draws the eye to
 * something the user has already finished reading.
 */
const tooltipExit = stylex.keyframes({
  from: { opacity: 1 },
  to: { opacity: 0 },
});

const styles = stylex.create({
  content: {
    zIndex: layer.tooltip,
    maxWidth: "18rem",

    backgroundColor: color.surfaceRaised,
    color: color.text,
    borderRadius: radius.md,
    boxShadow: shadow.lg,
    paddingBlock: space.sm,
    paddingInline: space.md,

    fontFamily: font.sans,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    // Tooltips explaining a setting run to a sentence or two, so they have to
    // wrap rather than push off screen.
    textWrap: "pretty",

    // Radix sets `data-state` on the content, which is the only hook for giving
    // the exit its own timing. Without it the tooltip fades out as slowly as it
    // faded in, and because a tooltip is tied to the pointer, that reads as the
    // hint trailing behind the cursor.
    animationName: {
      default: tooltipEnter,
      ":is([data-state='closed'])": tooltipExit,
    },
    animationDuration: {
      default: duration.fast,
      ":is([data-state='closed'])": exit.tooltip,
    },
    animationTimingFunction: easing.out,
    animationFillMode: "forwards",
    // Grows from the edge nearest its trigger, so the motion points back at
    // what the tooltip is describing.
    transformOrigin: "var(--radix-tooltip-content-transform-origin)",
  },

  arrow: {
    fill: color.surfaceRaised,
  },
});

export type TooltipProps = {
  /** The hint text. Keep it to a sentence or two. */
  content: React.ReactNode;
  /** The control the tooltip describes. */
  children: React.ReactNode;
  /** Preferred side. Flips automatically when there is no room. */
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  /**
   * Delay before showing, in milliseconds. Defaults to 400: long enough that
   * sweeping the pointer across a toolbar does not flash a row of tooltips,
   * short enough that deliberately resting on a control feels responsive.
   */
  delayMs?: number;
  style?: StyleProp;
};

export function Tooltip({
  content,
  children,
  side = "top",
  align = "center",
  delayMs = 400,
  style,
}: TooltipProps) {
  return (
    <RadixTooltip.Root delayDuration={delayMs}>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          side={side}
          align={align}
          sideOffset={6}
          {...stylex.props(styles.content, style)}
        >
          {content}
          <RadixTooltip.Arrow {...stylex.props(styles.arrow)} width={10} height={5} />
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}

/**
 * Wraps the part of the app that uses tooltips, so a pointer moving between
 * neighbouring triggers shows the second one immediately instead of waiting out
 * the delay again. Mount it once near the root.
 */
export function TooltipProvider({ children }: { children: React.ReactNode }) {
  return (
    <RadixTooltip.Provider delayDuration={400} skipDelayDuration={200}>
      {children}
    </RadixTooltip.Provider>
  );
}
