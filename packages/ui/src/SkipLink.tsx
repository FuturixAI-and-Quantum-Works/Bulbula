import { cn } from "./cn";

/**
 * The first focusable element on the page, jumping past the navigation to the
 * content.
 *
 * A dashboard sidebar holds a dozen links, and without this a keyboard or screen
 * reader user tabs through every one of them on every page load before reaching
 * anything they came for. It is the cheapest accessibility win there is and the
 * most commonly missing.
 *
 * Visible only on focus, which is the one case where hiding a control is
 * correct: a sighted mouse user never needs it, and a keyboard user finds it
 * immediately because it is the first stop. Note the difference from
 * `VisuallyHidden` — that stays hidden always, whereas this must *become*
 * visible, so it cannot use the clip-rect technique.
 */

export type SkipLinkProps = {
  /**
   * The id of the element to jump to, without the `#`. That element needs
   * `tabIndex={-1}` or the browser moves the viewport without moving focus, and
   * the next Tab press continues from the skip link rather than from the
   * content.
   */
  targetId: string;
  /** The visible text once focused. Defaults to the conventional wording. */
  label?: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SkipLink({ targetId, label = "Skip to main content", className }: SkipLinkProps) {
  return (
    <a
      href={`#${targetId}`}
      className={cn(
        // Removed from the flow entirely until focused, so it cannot occupy a
        // row in the header layout or push the first real element down.
        "sr-only",
        // `focus:not-sr-only` is what reverses the clip. Everything after it only
        // applies once the element is real, so ordering matters: the positioning
        // below would otherwise fight the clip.
        "focus:not-sr-only",
        "focus:fixed focus:top-2 focus:left-2 focus:z-800",
        "focus:flex focus:items-center",
        "focus:min-h-touch focus:py-2 focus:px-4 focus:rounded-md",
        "focus:bg-accent-solid focus:text-on-accent",
        "focus:font-sans focus:text-base focus:font-medium focus:no-underline",
        "focus:shadow-lg",
        // The ring sits outside a filled control, so it needs an offset to stay
        // legible against the accent fill.
        "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        className,
      )}
    >
      {label}
    </a>
  );
}
