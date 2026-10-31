import { cn } from "./cn";

/**
 * The aura: a heavily blurred glow of gold and saffron at the top, cooling to
 * periwinkle and then into the canvas. It is reserved for voice moments: the voice
 * orb, the test-call panel, sign-in and empty states. It never sits behind a list, a
 * table, a form or a card that holds data, and a screen has one.
 *
 * Put text only where the glow has faded to `aura-ground`, or on a `surface` card
 * above it. The glow is `aria-hidden` and ignores the pointer.
 *
 * The glow layer is wider and taller than the box so its blur has room to feather
 * out, and the root clips it (`overflow-hidden`). Clipping here, at the component
 * boundary, is what keeps the oversized layer from widening the page's scrollable
 * area, which a transform or negative inset otherwise does.
 */

export type AuraProps = {
  children?: React.ReactNode;
  /**
   * Draws the aura as a bordered, rounded panel, for one that sits beside a form on
   * the canvas rather than being the page's own ground.
   */
  framed?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Aura({ children, framed = false, className }: AuraProps) {
  return (
    <div
      className={cn(
        "relative isolate overflow-hidden bg-aura-ground",
        framed && "rounded-2xl border border-border-default",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -z-10 -inset-x-[15%] -top-[35%] h-[95%] bg-aura blur-aura opacity-(--aura-opacity)"
      />
      {children}
    </div>
  );
}
