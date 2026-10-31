import { cn } from "./cn";

/**
 * A button whose content is a composite rather than a label.
 *
 * `Button` covers the overwhelming majority of cases: one centered label, a fixed
 * control height, a variant carrying intent. This is for the case it cannot
 * express, namely a control that opens a menu or a panel and shows a small composition
 * of its current state, such as an avatar beside a name beside a chevron, or a
 * workspace icon over a role.
 *
 * It exists because the alternative was worse. Forcing a two-line composite
 * through `Button` means a caller passing a `className` that fights its padding,
 * its height, and its centering, which AGENTS.md §2 rules out: a feature file may
 * position a primitive but never restyle one. The other alternative, a raw
 * styled `<button>` in the feature file, is the same rule broken more directly.
 * So the missing primitive is this one, and `<button>` stays owned by the design
 * system.
 *
 * Deliberately quiet. It is a surface that reveals something rather than an
 * action that commits to something, so it has no filled variant and, unlike
 * `Button`, no press movement or shaded edge: this sits in a header or a sidebar
 * and is passed over dozens of times an hour, where a control that jumps on every
 * press reads as noise.
 *
 * Every prop is forwarded, including `ref`, so it composes with Radix's `asChild`
 * which is how it becomes a `Menu` trigger and receives `aria-expanded`,
 * `aria-haspopup`, and `data-state` without knowing anything about menus.
 */

export type TriggerButtonProps = Omit<
  React.ComponentPropsWithRef<"button">,
  "className" | "type"
> & {
  /**
   * The accessible name. Required, because the visible content is a composition
   * whose meaning is not always in its text: a workspace icon beside "Acme" reads
   * as "Acme" to a screen reader, with nothing saying it is a workspace or that
   * it can be changed.
   */
  label: string;
  /**
   * Centers the content and drops the horizontal padding, for a collapsed rail
   * where only a glyph remains.
   */
  compact?: boolean;
  /**
   * Draws the control as a bordered row on the surface fill, for a switcher that has to
   * read as a field you can change (the workspace) rather than as a bare list row. Takes
   * the nav row's height on a pointer device, so it lines up with the rows under it.
   */
  outlined?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function TriggerButton({
  label,
  compact = false,
  outlined = false,
  className,
  children,
  ...rest
}: TriggerButtonProps) {
  return (
    <button
      {...rest}
      type="button"
      aria-label={label}
      className={cn(
        "flex items-center gap-2 min-w-0",
        // The same 44px floor as every other control, and `w-full` because this
        // is nearly always the full width of a sidebar or a header slot.
        "min-h-touch w-full py-2 px-2 rounded-md",
        "text-start",
        // A transparent border rather than none, so nothing shifts by a pixel if a
        // future state needs to show one.
        "bg-transparent border border-transparent",
        "text-foreground cursor-pointer select-none",
        "[-webkit-tap-highlight-color:transparent]",
        // `data-[state=open]` is Radix's, and holding the hover fill while the
        // menu is open is what ties the open panel back to the control that
        // opened it.
        "hover:bg-surface-hover active:bg-surface-active data-[state=open]:bg-surface-hover",
        "transition-[background-color,border-color] duration-instant ease-out",
        // Inset offset of 1 rather than 2: this control sits flush against a
        // sidebar edge, where a wider offset clips against it.
        "outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
        "disabled:cursor-not-allowed disabled:text-disabled-foreground",
        compact && "justify-center px-0",
        outlined && "border-border-default bg-surface md:min-h-nav-item md:py-1",
        className,
      )}
    >
      {children}
    </button>
  );
}
