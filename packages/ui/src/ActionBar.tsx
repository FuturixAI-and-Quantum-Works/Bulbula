import { cn } from "./cn";

/**
 * A bar pinned to the bottom of its scrolling container, holding the actions for
 * edits that are pending: a count of what changed, a way to throw it away, and a way
 * to commit it.
 *
 * On the inverted surface on purpose. This is the one place the page's polarity flips:
 * paper text on charcoal in light mode, charcoal text on paper in dark. A pending-changes
 * bar that looks like the page it floats over is a bar nobody notices until they have
 * navigated away, and the flip is what makes it read as a different layer asking for a
 * decision. Controls inside it use the `inverse` and `inverseGhost` button variants,
 * because the charcoal `primary` would vanish against it.
 *
 * Sticky rather than fixed, so it sits at the bottom of the content column and
 * respects the shell's sidebar instead of spanning under it. `pointer-events-none`
 * on the outer strip keeps the gutters beside the pill clickable.
 */

export type ActionBarProps = {
  children: React.ReactNode;
  /** Names the region, for example "Unsaved changes". */
  label: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function ActionBar({ children, label, className }: ActionBarProps) {
  return (
    <div className={cn("sticky bottom-4 z-100 pointer-events-none flex justify-center", className)}>
      <div
        role="region"
        aria-label={label}
        className={cn(
          "pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-2",
          "w-full min-w-0 py-2 pl-5 pr-2",
          // `shadow-bar`, not a menu shadow: the bar shares its color with whatever dark
          // surface it sits over, so it needs a shadow that lifts it off that page.
          "bg-surface-inverse text-foreground-inverse rounded-xl shadow-bar",
          "font-sans text-sm",
          // Rises into place so a bar appearing on the first edit is seen arriving
          // rather than popping in under the eye.
          "animate-in fade-in-0 slide-in-from-bottom-2 duration-fast ease-out",
        )}
      >
        {children}
      </div>
    </div>
  );
}
