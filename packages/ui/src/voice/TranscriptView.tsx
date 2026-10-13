"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../Button";
import { cn } from "../cn";

/**
 * The scrolling container for a live transcript.
 *
 * ## The stick-to-bottom rule
 *
 * This is the detail that decides whether a live transcript is usable. Two
 * requirements pull against each other: a new turn must appear without the user
 * doing anything, and scrolling up to re-read something must not be undone a
 * second later by the next turn arriving. Getting the second one wrong is worse,
 * because it makes reading history impossible rather than merely inconvenient.
 *
 * So the container is "attached" by default and pins itself to the bottom as
 * content grows. The moment the user scrolls away from the bottom it detaches and
 * stays exactly where they left it, however many turns arrive. Scrolling back to
 * the bottom re-attaches. While detached, a button offers the way back, because a
 * user who has read enough history should not have to drag a scrollbar through a
 * twenty-minute call.
 *
 * Two details make this actually work rather than merely look right:
 *
 * - **Attachment is decided by the user's intent, not by the scroll position
 *   alone.** Pinning to the bottom itself fires a scroll event, so a naive handler
 *   reads its own programmatic scroll as a user action. The scroll handler
 *   therefore only ever *detaches*, and re-attaching needs the position to be
 *   within a threshold of the bottom.
 * - **A threshold, not an exact comparison.** Fractional device pixel ratios mean
 *   `scrollTop + clientHeight` is often a pixel or two short of `scrollHeight` at
 *   the true bottom, so an equality test is permanently false on some displays and
 *   the view never sticks at all.
 */

/**
 * How close to the bottom, in CSS pixels, still counts as "at the bottom".
 *
 * Generous enough to absorb sub-pixel rounding and a partially-rendered final
 * turn, small enough that a user who has scrolled up to read anything at all is
 * treated as detached.
 */
const BOTTOM_THRESHOLD_PX = 32;

export type TranscriptViewProps = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "className" | "children"
> & {
  /**
   * The turns. This component owns scrolling, not data: it never knows what a turn
   * is, which is what keeps it a primitive.
   */
  children?: React.ReactNode;
  /** Accessible name for the scroll region. Defaults to "Transcript". */
  label?: string;
  /** Copy for the jump-back control. Defaults to "Jump to latest". */
  jumpLabel?: string;
  /**
   * Announces new turns to a screen reader as they arrive. On by default for a live
   * call. Turn it off for a finished transcript, where nothing is arriving and a
   * live region would be re-announced on every re-render.
   */
  live?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function TranscriptView({
  children,
  label = "Transcript",
  jumpLabel = "Jump to latest",
  live = true,
  className,
  ...rest
}: TranscriptViewProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  /**
   * Whether the view is following new content. A ref alongside the state, because
   * the ResizeObserver callback below runs outside React's render cycle and must
   * read the current value rather than the one captured when it was created.
   *
   * Initialised from `live`, which is the load-bearing part. Attached means "pin to
   * the bottom", and that is right for a call in progress — the newest turn is the
   * one being spoken. It is wrong for a finished transcript: starting attached
   * scrolls a completed call to its last line, so a reader auditing it lands at the
   * end of the conversation and has to scroll up to find the beginning. A finished
   * transcript is a document, and a document opens at the top.
   */
  const attachedRef = useRef(live);
  const [attached, setAttached] = useState(live);

  const setAttachment = useCallback((next: boolean) => {
    attachedRef.current = next;
    setAttached(next);
  }, []);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior) => {
      const scroller = scrollerRef.current;
      if (scroller === null) return;
      scroller.scrollTo({ top: scroller.scrollHeight, behavior });
      // Set before the scroll finishes: a smooth scroll fires intermediate events
      // that would otherwise be read as the user scrolling up.
      setAttachment(true);
    },
    [setAttachment],
  );

  // Keeps the view pinned as content grows. A ResizeObserver on the content rather
  // than an effect on `children`, because a streaming turn grows the content
  // without React re-rendering this component at all, and the pin has to survive
  // that.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller === null) return;

    const pin = () => {
      if (!attachedRef.current) return;
      // `auto` rather than `smooth`: during a live call new text arrives every few
      // hundred milliseconds, and a smooth scroll would never finish before the
      // next one starts, leaving the view permanently mid-animation.
      scroller.scrollTop = scroller.scrollHeight;
    };

    const observer = new ResizeObserver(pin);
    // Observing the scroller catches a container resize; observing each child
    // catches content growth. The scroller's own scrollHeight change does not fire
    // a resize, so the inner element is the one that matters.
    for (const child of scroller.children) {
      observer.observe(child);
    }
    observer.observe(scroller);
    pin();

    return () => observer.disconnect();
  }, [children]);

  const handleScroll = () => {
    const scroller = scrollerRef.current;
    if (scroller === null) return;
    const distanceFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    // A threshold rather than an equality test. See the note above: on a display
    // with a fractional pixel ratio the exact comparison is never true.
    setAttachment(distanceFromBottom <= BOTTOM_THRESHOLD_PX);
  };

  return (
    <div
      {...rest}
      className={cn(
        // Fills whatever height the layout gives it. Both `h-full` and `grow` are
        // set because the parent may be either kind of container and each is inert
        // in the other case. `grow` alone was the original bug: inside a plain
        // block parent it does nothing, so the root took its content's full height
        // and spilled out of the card instead of scrolling.
        "relative flex min-h-0 h-full grow",
        className,
      )}
    >
      <div
        ref={scrollerRef}
        onScroll={handleScroll}
        // A labelled, focusable region: a keyboard user must be able to put focus
        // in the transcript to scroll it, and a screen reader user needs it named
        // to know what they have landed in.
        role="log"
        tabIndex={0}
        aria-label={label}
        // `polite` never `assertive`: a transcript updates every few seconds, and
        // an assertive region would interrupt the user mid-sentence every time.
        aria-live={live ? "polite" : "off"}
        aria-relevant="additions"
        className={cn(
          // `overflow-y` alone would let a long unbroken string scroll
          // horizontally too, turning a transcript into a two-axis pan.
          "overflow-y-auto overflow-x-hidden",
          // Required for a flex child to shrink below its content's height, which
          // is what makes it scroll rather than stretch its parent.
          "min-h-0 grow px-3 py-4",
          // Keeps momentum scrolling from dragging the whole page once the
          // transcript reaches its end.
          "overscroll-contain",
          // The same ring every other focusable primitive uses. This is
          // `tabIndex={0}` on purpose, so a keyboard user tabbing through a call
          // screen lands here — and without these classes it was the one element
          // that showed the browser's own thin blue outline instead of ours,
          // which reads as an unstyled gap in the middle of the interface.
          // `-outline-offset-2` rather than `outline-offset-2`: the ring is drawn
          // inside the scroller, because an offset ring on a scrolling region that
          // fills its card is clipped by the card's own edge.
          "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2",
          "focus-visible:outline-ring",
        )}
      >
        <div className="flex flex-col gap-4">{children}</div>
      </div>

      {attached ? null : (
        // Floated over the scroller rather than placed in the flow, so appearing
        // and disappearing never reflows the transcript under the user's eye. Only
        // the button itself is clickable; the strip must not swallow a click meant
        // for the text behind it.
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => scrollToBottom("smooth")}
            // The transcript scrolls underneath, so the button needs its own opaque
            // surface to stay readable over text.
            className="pointer-events-auto rounded-full bg-surface-raised"
          >
            {jumpLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
