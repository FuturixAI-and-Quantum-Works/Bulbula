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
    // Regular weight, as on ElevenLabs: a pill's shape already marks it as a control,
    // and medium on top of it reads heavy.
    "font-normal leading-none whitespace-nowrap",
    "border border-transparent",
    "cursor-pointer select-none",
    // Removes the grey flash on tap on iOS, which reads as a rendering bug next
    // to the press animation this component defines itself.
    "[-webkit-tap-highlight-color:transparent]",
    // Named properties rather than `all`: transitioning everything animates
    // layout on any incidental change and costs a paint every frame.
    "transition-[background-color,border-color,color,box-shadow]",
    "duration-instant ease-out",
    "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
    // No press scale. A control that shrinks under the pointer is a gimmick on a
    // full-width form submit, and the colour step on `active:` already confirms the
    // press without moving the layout.
    "disabled:cursor-not-allowed",
  ],
  {
    variants: {
      variant: {
        primary: [
          // `accent-solid`, not `accent`: the solid fill and its ink are measured
          // as a pair (see `theme.css`). The signature violet with white ink in
          // light, a lighter violet with dark ink in dark, so `on-accent` flips
          // with the fill.
          "bg-accent-solid text-on-accent",
          "hover:bg-accent-solid-hover active:bg-accent-solid-hover",
          // A disabled control must stay readable: this is a state, not a
          // decoration, and the user needs to know what it would have done.
          "disabled:bg-neutral-subtle disabled:text-disabled-foreground",
        ],
        // The voice call-to-action: the control that starts or answers a voice
        // moment ("Talk to agent"). The same signature fill as primary today, kept
        // as its own variant so the two can diverge without touching every caller.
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
        xs: "h-control-xs px-1 text-xs rounded-xs",
        // Heights come from the shared control scale, so a button, an input, and
        // a select in one row agree to the pixel. Full radius from `sm` up, after
        // ElevenLabs, whose buttons are all pills; inputs stay rounded rectangles,
        // so a field and its button read as two different kinds of thing.
        sm: "h-control-sm px-3 text-sm rounded-full",
        md: "h-control-md px-5 text-base rounded-full",
        lg: "h-control-lg px-6 text-lg rounded-full",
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
      */}
      {loading ? (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {loadingIndicator ?? <Spinner size="sm" decorative />}
        </span>
      ) : startIcon === undefined ? null : (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {startIcon}
        </span>
      )}
      <span>{children}</span>
      {endIcon === undefined || loading ? null : (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {endIcon}
        </span>
      )}
    </button>
  );
}
