import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A square button carrying an icon and no visible text.
 *
 * `label` is required rather than optional. An icon-only control with no
 * accessible name is announced as "button" and is unusable with a screen
 * reader, and a required prop is the only way to make that impossible to ship
 * rather than merely discouraged.
 */

const iconButton = cva(
  [
    // `inline-flex` centers the icon without the caller needing to know the
    // icon's intrinsic size.
    "inline-flex items-center justify-center",
    // Square: width tracks height so the control stays a circle or a rounded
    // square rather than an oval as the size changes.
    "aspect-square p-0",
    "border border-transparent",
    "cursor-pointer select-none",
    "[-webkit-tap-highlight-color:transparent]",
    "transition-[background-color,border-color,color,transform] duration-instant ease-out",
    // The hit-area pseudo-element below is positioned against this.
    "relative",
    "outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
    "active:scale-[0.96] active:duration-fast",
    "disabled:cursor-not-allowed disabled:active:scale-100",
    /*
      Extends the touch target to the 44px minimum without changing the visual
      box. A dense toolbar needs 32px buttons visually, but a finger still needs
      44px to hit reliably, and growing the padding instead would push the icons
      apart and break the toolbar's rhythm.

      `min-w`/`min-h` rather than a fixed size, so a button that is already larger
      than the minimum is not shrunk by this. Centered on the button regardless of
      which is bigger, the visual box or the target.
    */
    "after:content-[''] after:absolute after:top-1/2 after:left-1/2",
    "after:-translate-x-1/2 after:-translate-y-1/2",
    "after:min-w-touch after:min-h-touch after:size-full",
  ],
  {
    variants: {
      variant: {
        primary: [
          // Solid-fill tokens, paired with their own ink. See `Button` for the
          // measurements: the brand `accent` step cannot carry white text.
          "bg-accent-solid text-on-accent",
          "not-disabled:hover:bg-accent-solid-hover not-disabled:active:bg-accent-solid-hover",
          "disabled:bg-neutral-subtle disabled:text-disabled-foreground",
        ],
        secondary: [
          "bg-surface text-foreground border-border-default",
          "not-disabled:hover:bg-surface-hover not-disabled:hover:border-border-strong",
          "not-disabled:active:bg-surface-active",
          "disabled:bg-background-sunken disabled:text-disabled-foreground",
          "disabled:border-border-subtle",
        ],
        ghost: [
          "bg-transparent text-muted-foreground",
          // Darkens toward primary text on hover, so the affordance is carried by
          // contrast as well as by the background tint.
          "not-disabled:hover:bg-surface-hover not-disabled:hover:text-foreground",
          "not-disabled:active:bg-surface-active",
          "disabled:bg-transparent disabled:text-disabled-foreground",
        ],
        danger: [
          "bg-danger-solid text-on-danger",
          "not-disabled:hover:bg-danger-solid-hover not-disabled:active:bg-danger-solid-hover",
          "disabled:bg-neutral-subtle disabled:text-disabled-foreground",
        ],
      },
      // Only the visual box changes with size; the hit area above stays at least
      // 44px in every one.
      size: {
        sm: "h-control-sm rounded-sm",
        md: "h-control-md rounded-md",
        lg: "h-control-lg rounded-md",
      },
      round: {
        true: "rounded-full",
        false: "",
      },
    },
    defaultVariants: {
      // `ghost` is the right default for a toolbar or a card action.
      variant: "ghost",
      size: "md",
      round: false,
    },
  },
);

export type IconButtonVariant = NonNullable<VariantProps<typeof iconButton>["variant"]>;
export type IconButtonSize = NonNullable<VariantProps<typeof iconButton>["size"]>;

export type IconButtonProps = Omit<
  React.ComponentPropsWithRef<"button">,
  "type" | "aria-label" | "children" | "className"
> &
  VariantProps<typeof iconButton> & {
    /**
     * The control's accessible name, for example "Delete agent". Required, and
     * becomes `aria-label`. Describe the action, not the glyph: "Close", never
     * "X icon".
     */
    label: string;
    /** The glyph. Marked decorative, since `label` is the accessible name. */
    icon: React.ReactNode;
    /** An action is in flight. Blocks presses and announces busy state. */
    loading?: boolean;
    /** Disables the press-scale animation. */
    static?: boolean;
    /** Defaults to `button`, since the HTML default of `submit` is rarely intended. */
    type?: "button" | "submit" | "reset";
    className?: string;
  };

export function IconButton({
  label,
  icon,
  variant,
  size,
  round,
  loading = false,
  static: isStatic = false,
  type = "button",
  disabled = false,
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled}
      aria-label={label}
      aria-busy={loading || undefined}
      className={cn(
        iconButton({ variant, size, round }),
        isStatic && "active:scale-100",
        loading && "cursor-progress pointer-events-none",
        className,
      )}
    >
      {/*
        `relative` keeps the icon above the hit-area pseudo-element, which would
        otherwise paint over it.
      */}
      <span
        aria-hidden="true"
        className="inline-flex shrink-0 items-center justify-center relative"
      >
        {icon}
      </span>
    </button>
  );
}
