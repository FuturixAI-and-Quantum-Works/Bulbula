import { cn } from "./cn";

/**
 * A pill that is either on or off, for choosing several from a short fixed set, such as
 * the days a clinic books. A row of these says "Mon to Sat" at a glance, which a column
 * of checkboxes does not.
 *
 * `aria-pressed`, so a screen reader announces it as a toggle button and the state
 * is not carried by the fill alone. The filled state is the accent, and the unfilled one
 * keeps a visible border, so an off chip does not read as disabled.
 */

export type ToggleChipProps = Omit<
  React.ComponentPropsWithRef<"button">,
  "className" | "type" | "aria-pressed" | "onChange"
> & {
  pressed: boolean;
  onPressedChange: (next: boolean) => void;
  className?: string;
};

export function ToggleChip({
  pressed,
  onPressedChange,
  className,
  children,
  ...rest
}: ToggleChipProps) {
  return (
    <button
      {...rest}
      type="button"
      aria-pressed={pressed}
      onClick={() => onPressedChange(!pressed)}
      className={cn(
        "inline-flex h-control-sm pointer-coarse:h-touch min-w-11 cursor-pointer items-center justify-center",
        "rounded-pill border px-3 font-sans text-sm font-medium leading-none",
        "transition-[background-color,color,border-color] duration-instant ease-out",
        "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        "disabled:cursor-not-allowed disabled:opacity-45",
        pressed
          ? "border-accent-solid bg-accent-solid text-on-accent"
          : "border-border-strong bg-surface text-muted-foreground hover:bg-surface-hover hover:text-foreground",
        className,
      )}
    >
      {children}
    </button>
  );
}
