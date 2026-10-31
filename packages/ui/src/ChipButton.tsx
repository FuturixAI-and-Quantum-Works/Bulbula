import { cn } from "./cn";

/**
 * A pill that does something when pressed: insert a column into a prompt, add a
 * suggested value.
 *
 * The button counterpart to `Tag`, in the same 28px strong-edged shape so a pressable
 * name and a read-only one look related. Set in mono because what it inserts is the
 * literal text on its face. The hit area is padded to the 44px floor with a pseudo
 * element, so a row of chips stays compact without a row of small targets.
 */

export type ChipButtonProps = Omit<React.ComponentPropsWithRef<"button">, "className" | "type"> & {
  /** Defaults to `button`, since the HTML default of `submit` would send the form. */
  type?: "button" | "submit" | "reset";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function ChipButton({ type = "button", className, children, ...rest }: ChipButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={cn(
        "relative inline-flex items-center h-7 px-3 shrink-0 max-w-full",
        "rounded-pill border border-border-strong bg-surface text-foreground",
        "font-mono text-caption whitespace-nowrap cursor-pointer select-none",
        "transition-[background-color,border-color] duration-fast ease-out",
        "hover:bg-surface-hover hover:border-muted-foreground",
        "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        "disabled:cursor-not-allowed disabled:text-disabled-foreground",
        // Extends the hit area to 44px high without making the pill taller.
        "after:absolute after:inset-x-0 after:-inset-y-2 after:content-['']",
        className,
      )}
    >
      {children}
    </button>
  );
}
