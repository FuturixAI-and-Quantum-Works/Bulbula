import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A round button carrying an icon and no visible text, as tall as it is wide.
 * It shares `Button`'s variants, shading and press movement.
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
    // Square box: width tracks height so the control stays a circle or a rounded
    // square rather than an oval as the size changes.
    "aspect-square p-0",
    "cursor-pointer select-none",
    "[-webkit-tap-highlight-color:transparent]",
    // `translate` is listed because `active:translate-y-px` writes it in Tailwind 4.
    "transition-[background-color,color,box-shadow,translate] duration-fast ease-out",
    "active:translate-y-px",
    // The hit-area pseudo-element below is positioned against this.
    "relative",
    "outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
    "disabled:cursor-not-allowed",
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
          "bg-accent-solid text-on-accent shadow-button-primary",
          "not-disabled:hover:bg-accent-solid-hover",
          "disabled:bg-surface-active disabled:text-disabled-foreground disabled:shadow-none",
        ],
        // The voice call-to-action in icon form: a "Test call" beside an agent in a
        // list. Saffron, as on `Button`.
        voice: [
          "bg-voice-solid text-on-voice shadow-button-voice",
          "not-disabled:hover:bg-voice-solid-hover",
          "disabled:bg-surface-active disabled:text-disabled-foreground disabled:shadow-none",
        ],
        secondary: [
          "bg-accent-subtle text-accent-foreground shadow-button-secondary",
          "not-disabled:hover:bg-accent-subtle-hover",
          "disabled:bg-surface-active disabled:text-disabled-foreground disabled:shadow-none",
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
          "bg-danger-solid text-on-danger shadow-button-danger",
          "not-disabled:hover:bg-danger-solid-hover",
          "disabled:bg-surface-active disabled:text-disabled-foreground disabled:shadow-none",
        ],
      },
      // Only the visual box changes with size; the hit area above stays at least
      // 44px in every one.
      size: {
        sm: "h-control-sm",
        md: "h-control-md",
        lg: "h-control-lg",
      },
      // A circle by default. `round={false}` gives a rounded square, for a row of
      // dense table actions where circles would read as a column of dots.
      round: {
        true: "rounded-pill",
        false: "rounded-md",
      },
    },
    defaultVariants: {
      // `ghost` is the right default for a toolbar or a card action.
      variant: "ghost",
      size: "md",
      round: true,
    },
  },
);

/**
 * The variant classes, shared with `IconLink`, for the same reason `ButtonLink` shares
 * `Button`'s: a link drawn as an icon button has to match a real one to the pixel.
 */
export const iconButtonVariants = iconButton;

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
