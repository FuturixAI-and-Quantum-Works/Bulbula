import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";
import { Spinner } from "./Spinner";

/**
 * The only primitive that renders a `<button>`, apart from `IconButton`.
 *
 * Variants describe intent rather than appearance: a caller asks for the primary
 * action on a screen, not for a teal button. That is what lets a theme change the
 * palette without a single component edit, and it stops two developers picking
 * two different "important" buttons.
 */

const button = cva(
  [
    "inline-flex items-center justify-center gap-1 shrink-0",
    // Buttons sit in text flow but must never inherit a paragraph's line height,
    // or their height stops matching the inputs beside them.
    "font-medium leading-none whitespace-nowrap",
    "border border-transparent",
    "cursor-pointer select-none",
    // Removes the grey flash on tap on iOS, which reads as a rendering bug next
    // to the press animation this component defines itself.
    "[-webkit-tap-highlight-color:transparent]",
    // Named properties rather than `all`: transitioning everything animates
    // layout on any incidental change and costs a paint every frame.
    "transition-[background-color,border-color,color,transform,box-shadow]",
    "duration-instant ease-out",
    "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
    // Exactly 0.96. Below 0.95 a press reads as the control collapsing rather
    // than being pushed.
    "active:scale-[0.96] active:duration-fast",
    "disabled:cursor-not-allowed disabled:active:scale-100",
    // `position` and `overflow` are for the loading spinner, which is absolutely
    // positioned over the label so the label keeps reserving its own width.
    "relative overflow-hidden",
  ],
  {
    variants: {
      variant: {
        primary: [
          // `accent-solid`, not `accent`: the solid fill and its ink are measured
          // as a pair (see `theme.css`). Ink on paper in light, paper on espresso
          // in dark, so `on-accent` flips with the fill.
          "bg-accent-solid text-on-accent",
          "hover:bg-accent-solid-hover active:bg-accent-solid-hover",
          // A disabled control must stay readable: this is a state, not a
          // decoration, and the user needs to know what it would have done.
          "disabled:bg-neutral-subtle disabled:text-disabled-foreground",
        ],
        // The coral call-to-action: the one control on a screen that starts or
        // answers a voice moment ("Talk to agent"). Everything else primary is
        // ink, so coral stays scarce enough to mean something. Its ink is dark in
        // both themes, because white on coral fails contrast.
        voice: [
          "bg-voice-solid text-on-voice",
          "hover:bg-voice-solid-hover active:bg-voice-solid-hover",
          "disabled:bg-neutral-subtle disabled:text-disabled-foreground",
        ],
        // A hairline, not a shadow: the border already draws the edge.
        secondary: [
          "bg-surface text-foreground border-border-default",
          "hover:bg-surface-hover active:bg-surface-active",
          "disabled:bg-surface disabled:text-disabled-foreground",
        ],
        ghost: [
          "bg-transparent text-foreground",
          "hover:bg-surface-hover active:bg-surface-active",
          "disabled:text-disabled-foreground disabled:bg-transparent",
        ],
        danger: [
          "bg-danger-solid text-on-danger",
          "hover:bg-danger-solid-hover",
          "disabled:bg-neutral-subtle disabled:text-disabled-foreground",
        ],
      },
      size: {
        // Heights come from the shared control scale, so a button, an input, and
        // a select in one row agree to the pixel.
        sm: "h-control-sm px-3 text-sm rounded-sm",
        md: "h-control-md px-4 text-base rounded-md",
        lg: "h-control-lg px-6 text-lg rounded-md",
      },
      fullWidth: {
        true: "w-full",
        false: "",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "md",
      fullWidth: false,
    },
  },
);

export type ButtonVariant = NonNullable<VariantProps<typeof button>["variant"]>;
export type ButtonSize = NonNullable<VariantProps<typeof button>["size"]>;

/**
 * The variant classes, shared with `ButtonLink`.
 *
 * Exported rather than duplicated. A link styled as a button has to be pixel
 * identical to a real one, and two copies of this map is exactly how a "New agent"
 * link ends up a step shorter than the button beside it.
 */
export const buttonVariants = button;

export type ButtonProps = Omit<React.ComponentPropsWithRef<"button">, "className"> &
  VariantProps<typeof button> & {
    /**
     * Shows a spinner and blocks interaction.
     *
     * Not `disabled`: that would drop the button out of the tab order and move
     * focus somewhere unpredictable mid-request. `aria-busy` plus blocked pointer
     * events keeps focus where the user left it.
     */
    loading?: boolean;
    /** A glyph before the label. Decorative; the label carries the meaning. */
    startIcon?: React.ReactNode;
    endIcon?: React.ReactNode;
    /** Disables the press animation, where motion would be distracting. */
    static?: boolean;
    /**
     * Defaults to `button`. Explicit because the HTML default is `submit`, which
     * silently submits the nearest form and is almost never wanted.
     */
    type?: "button" | "submit" | "reset";
    /**
     * Replaces the default spinner. For a button that needs something else, such
     * as a progress percentage.
     */
    loadingIndicator?: React.ReactNode;
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function Button({
  variant,
  size,
  fullWidth,
  loading = false,
  startIcon,
  endIcon,
  static: isStatic = false,
  type = "button",
  disabled = false,
  loadingIndicator,
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled}
      // `aria-busy` rather than `aria-disabled`: the control still exists and
      // will work again shortly, which is a different thing from unavailable.
      aria-busy={loading || undefined}
      className={cn(
        button({ variant, size, fullWidth }),
        isStatic && "active:scale-100",
        loading && "cursor-progress pointer-events-none",
        className,
      )}
    >
      {startIcon === undefined ? null : (
        <span aria-hidden="true" className={cn("inline-flex shrink-0", loading && "invisible")}>
          {startIcon}
        </span>
      )}
      {/*
        The label stays in the DOM while loading so it keeps reserving its exact
        width, and only its ink is hidden. Swapping it out for a spinner makes the
        button jump to a different size mid-click.
      */}
      <span className={cn(loading && "invisible")}>{children}</span>
      {endIcon === undefined ? null : (
        <span aria-hidden="true" className={cn("inline-flex shrink-0", loading && "invisible")}>
          {endIcon}
        </span>
      )}
      {loading ? (
        <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
          {/*
            A spinner by default rather than only when a caller supplies one.
            Without it, `loading` hid the label and rendered nothing in its place,
            so the button went blank at the moment it most needed to show it was
            working. Decorative, because the button already carries `aria-busy`.
          */}
          {loadingIndicator ?? <Spinner size={size === "lg" ? "md" : "sm"} decorative />}
        </span>
      ) : null}
    </button>
  );
}
