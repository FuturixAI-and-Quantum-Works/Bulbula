import { cn } from "./cn";

/**
 * Text with a light sweeping across it, for something happening that has no
 * measurable end: "Connecting…", "Thinking…", "Checking availability…".
 *
 * Interaction design from ElevenLabs UI's `ShimmeringText`: a highlight band travels
 * across muted text on a linear two-second loop with a short rest, so the word reads
 * as alive without a spinner beside it. Rebuilt on tokens: the band is the foreground
 * color over the muted one, and the motion is one CSS animation on background
 * position, which `prefers-reduced-motion` already switches off globally. With no
 * motion the text is simply the muted color, so nothing is lost.
 *
 * The sweep only ever carries a status the surrounding UI also states in words, so
 * it is decoration for assistive technology and hidden from nothing: the text itself
 * is the accessible name.
 */

export type ShimmeringTextProps = {
  children: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function ShimmeringText({ children, className }: ShimmeringTextProps) {
  return (
    <span
      className={cn(
        "inline-block bg-clip-text text-transparent",
        // The band, 250% wide so it has room to travel.
        "bg-text-shimmer bg-[length:250%_100%] bg-no-repeat",
        "animate-text-shimmer",
        className,
      )}
    >
      {children}
    </span>
  );
}
