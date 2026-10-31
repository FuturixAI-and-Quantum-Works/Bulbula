"use client";

import * as RadixTooltip from "@radix-ui/react-tooltip";
import { cn } from "./cn";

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
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Tooltip({
  content,
  children,
  side = "top",
  align = "center",
  delayMs = 400,
  className,
}: TooltipProps) {
  return (
    <RadixTooltip.Root delayDuration={delayMs}>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          side={side}
          align={align}
          sideOffset={6}
          className={cn(
            "z-700 max-w-2xs",
            // The inverse plane, like a toast: a hint reads as a different layer from
            // the page without a border, and the arrow joins it without a seam.
            "bg-surface-inverse text-foreground-inverse rounded-md shadow-md py-2 px-3",
            "font-sans text-caption",
            // Tooltips explaining a setting run to a sentence or two, so they
            // have to wrap rather than push off screen.
            "text-pretty",
            // Grows from the edge nearest its trigger, so the motion points back
            // at what the tooltip is describing.
            "origin-(--radix-tooltip-content-transform-origin)",
            // Radix sets `data-state` on the content, which is the only hook for
            // giving the exit its own timing. Without it the tooltip fades out as
            // slowly as it faded in, and because a tooltip is tied to the
            // pointer, that reads as the hint trailing behind the cursor.
            //
            // The exit only fades. Scaling back down on the way out draws the eye
            // to something the user has already finished reading.
            "ease-out fill-mode-forwards",
            "data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-96 data-[state=delayed-open]:duration-fast",
            "data-[state=instant-open]:animate-in data-[state=instant-open]:fade-in-0 data-[state=instant-open]:zoom-in-96 data-[state=instant-open]:duration-fast",
            "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-exit-tooltip",
            className,
          )}
        >
          {content}
          <RadixTooltip.Arrow className="fill-surface-inverse" width={10} height={5} />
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
