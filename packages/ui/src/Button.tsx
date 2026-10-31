import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";
import { Spinner } from "./Spinner";

/**
 * The only primitive that renders a `<button>`, apart from `IconButton`.
 *
 * Variants describe intent rather than appearance: a caller asks for the primary
 * action on a screen, not for a charcoal button. That is what lets a theme change the
 * palette without a single component edit, and it stops two developers picking
 * two different "important" buttons.
 */

const button = cva(
  [
    "inline-flex items-center justify-center gap-2 shrink-0",
    // The size role carries the line height, so a button never inherits a
    // paragraph's and its height keeps matching the inputs beside it.
    "whitespace-nowrap",
    "cursor-pointer select-none",
    // Removes the grey flash on tap on iOS, which reads as a rendering bug next
    // to the press movement this component defines itself.
    "[-webkit-tap-highlight-color:transparent]",
    // Named properties rather than `all`: transitioning everything animates
    // layout on any incidental change and costs a paint every frame. `translate`
    // is the property `active:translate-y-px` writes in Tailwind 4, so it is the
    // one that has to be listed for the press to ease instead of jump.
    "transition-[background-color,color,box-shadow,translate]",
    "duration-fast ease-out",
    "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
    // A press moves the pill down one pixel, closing the lit top edge the shadow
    // draws, so the button reads as pushed in.
    "active:translate-y-px",
    "disabled:cursor-not-allowed",
  ],
  {
    variants: {
      variant: {
        primary: [
          // `accent-solid`, not `accent`: the solid fill and its ink are measured
          // as a pair (see `theme.css`). Charcoal with white ink in light, paper
          // with dark ink in dark, so `on-accent` flips with the fill.
          "bg-accent-solid text-on-accent shadow-button-primary",
          "hover:bg-accent-solid-hover",
          // A disabled control must stay readable: this is a state, not a
          // decoration, and the user needs to know what it would have done.
          "disabled:bg-surface-active disabled:text-disabled-foreground disabled:shadow-none",
        ],
        // The voice call-to-action: the control that starts or answers a voice
        // moment ("Test call"). Saffron carries warm ink, never white.
        voice: [
          "bg-voice-solid text-on-voice shadow-button-voice",
          "hover:bg-voice-solid-hover",
          "disabled:bg-surface-active disabled:text-disabled-foreground disabled:shadow-none",
        ],
        secondary: [
          "bg-accent-subtle text-accent-foreground shadow-button-secondary",
          "hover:bg-accent-subtle-hover",
          "disabled:bg-surface-active disabled:text-disabled-foreground disabled:shadow-none",
        ],
        // A disabled ghost stays transparent: a grey fill would turn a toolbar
        // action into a pill that looks pressed.
        ghost: [
          "bg-transparent text-foreground",
          "hover:bg-surface-hover active:bg-surface-active",
          "disabled:text-disabled-foreground disabled:bg-transparent",
        ],
        danger: [
          "bg-danger-solid text-on-danger shadow-button-danger",
          "hover:bg-danger-solid-hover",
          "disabled:bg-surface-active disabled:text-disabled-foreground disabled:shadow-none",
        ],
        // A destructive action that should not shout: the secondary fill with danger ink.
        // For a trigger that opens a confirmation, where the dialog's own button is the
        // solid `danger`.
        "danger-quiet": [
          "bg-accent-subtle text-danger-foreground shadow-button-secondary",
          "hover:bg-danger-subtle",
          "disabled:bg-surface-active disabled:text-disabled-foreground disabled:shadow-none",
        ],
        // A pressable name, the counterpart to `Tag`: it inserts the literal text on its
        // face, such as a contact-list column into a prompt. Used with `size="chip"`.
        chip: [
          "bg-surface text-foreground font-mono border border-border-strong",
          "hover:bg-surface-hover hover:border-muted-foreground",
          "disabled:text-disabled-foreground",
        ],
        // One segment of a `SegmentedControl`. Selection is read from `aria-pressed`
        // so the fill follows the same attribute a screen reader announces.
        segment: [
          "bg-transparent text-muted-foreground hover:text-foreground",
          "aria-pressed:bg-surface-raised aria-pressed:text-foreground aria-pressed:shadow-sm",
          "active:translate-y-0",
          "disabled:text-disabled-foreground",
        ],
        // For a control sitting on `--surface-inverse` (the save bar). The surface
        // flips polarity, so ink-on-ink `primary` would vanish: this is paper on ink.
        // The focus ring flips too, since the default ring is ink and disappears.
        inverse: [
          "bg-foreground-inverse text-surface-inverse",
          "hover:opacity-90 active:opacity-80",
          "focus-visible:outline-foreground-inverse",
          "disabled:opacity-50",
        ],
        inverseGhost: [
          "bg-transparent text-foreground-inverse",
          "hover:bg-foreground-inverse/15 active:bg-foreground-inverse/25",
          "focus-visible:outline-foreground-inverse",
          "disabled:opacity-50",
        ],
      },
      size: {
        // A text-weight action beside a hint, such as "Why?". Below the 44px target by
        // design: it is an inline affordance, and the control it explains is the
        // primary hit area.
        xs: "h-control-xs px-1 text-caption font-medium rounded-xs",
        // Heights come from the shared control scale, so a button, an input, and
        // a select in one row agree to the pixel. The pill radius sits on each
        // size rather than the base, so `xs` can stay a quiet text action.
        sm: "h-control-sm px-4 text-button rounded-pill",
        md: "h-control-md px-5 text-button rounded-pill",
        lg: "h-control-lg px-5 text-button-lg rounded-pill",
        // 28px, the height of `Tag`, so a row of chips stays compact. The hit area is
        // padded to the 44px floor with a pseudo element instead of a taller pill.
        chip: "relative h-7 px-3 text-caption rounded-pill after:absolute after:inset-x-0 after:-inset-y-2 after:content-['']",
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
        loading && "cursor-progress pointer-events-none",
        className,
      )}
    >
      {/*
        While loading, the indicator takes the start icon's slot and the label stays
        visible. The user pressed "Save agent"; a button that goes blank, or turns
        into a bare spinner, stops saying what is being saved. The indicator is
        decorative because the button already carries `aria-busy`.

        Each slot sets `text-lg` so an inline icon, which is `1em`, comes out a little
        larger than the label and keeps the optical weight of the type beside it.
      */}
      {loading ? (
        <span aria-hidden="true" className="inline-flex shrink-0 text-lg">
          {loadingIndicator ?? <Spinner size="sm" decorative />}
        </span>
      ) : startIcon === undefined ? null : (
        <span aria-hidden="true" className="inline-flex shrink-0 text-lg">
          {startIcon}
        </span>
      )}
      <span>{children}</span>
      {endIcon === undefined || loading ? null : (
        <span aria-hidden="true" className="inline-flex shrink-0 text-lg">
          {endIcon}
        </span>
      )}
    </button>
  );
}
