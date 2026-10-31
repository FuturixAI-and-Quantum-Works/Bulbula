import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * The only primitive that renders a text `<input>`.
 *
 * Adornments are rendered as siblings inside a wrapper rather than as absolutely
 * positioned overlays, so the input's own padding shrinks to make room for them
 * and long text can never slide underneath an icon.
 *
 * The wrapper carries the border and the focus ring, not the input. That way an
 * adornment sits inside the visible box and the whole control reads as one
 * field, which an input with a separately-bordered icon beside it does not.
 */

const wrapper = cva(
  [
    "flex items-center gap-2",
    "bg-surface",
    // `has-disabled` reads the state of the input inside, which is what lets the
    // wrapper paint a disabled field without the caller passing the flag twice.
    // The edge drops to the hairline too: a 3:1 edge says "interact with me".
    "has-disabled:bg-background-sunken has-disabled:border-border-default",
    // `border-strong` is the 3:1 edge, so the field is findable without its fill.
    "border border-border-strong",
    "transition-[border-color,box-shadow,background-color] duration-instant ease-out",
    // Lets a caller put the field in a flex row without it overflowing on a long
    // value.
    "min-w-0",
    // `focus-within` rather than `focus` because focus lands on the inner input
    // while the ring belongs to the wrapper that draws the box. The ring sits
    // flush on the edge (no offset), so an adornment's own background cannot clip
    // it and the border change and the ring read as one outline.
    "focus-within:outline-2 focus-within:outline-ring focus-within:outline-offset-0",
  ],
  {
    variants: {
      // Height lives on the wrapper so the border is included in the control
      // height and a field lines up with a button of the same size.
      size: {
        sm: "min-h-control-sm px-3 rounded-md",
        md: "min-h-control-md px-3 rounded-md",
        lg: "min-h-control-lg px-4 rounded-md",
      },
      invalid: {
        // Thicker as well as red, so the invalid state survives a red-green color
        // deficiency and a greyscale screenshot. Color is never the only channel.
        // Red wins over hover and focus: the outline still shows where focus is.
        true: "border-2 border-danger",
        false:
          "hover:not-focus-within:not-has-disabled:border-muted-foreground focus-within:border-ring",
      },
      // Last, so its border and fill replace the default ones above.
      tone: {
        default: "",
        /**
         * For a field sitting on `--surface-inverse`, such as the change note in the save
         * bar: no fill of its own, and an edge and ink drawn from the inverted pair.
         */
        inverse: [
          "bg-transparent border-foreground-inverse/40",
          "hover:not-focus-within:not-has-disabled:border-foreground-inverse/70",
          "focus-within:border-foreground-inverse focus-within:outline-foreground-inverse",
        ],
      },
    },
    defaultVariants: { size: "md", invalid: false, tone: "default" },
  },
);

const field = cva(
  [
    // The input paints nothing itself. The wrapper owns every visual affordance,
    // so the two can never disagree about the field's state.
    "appearance-none bg-transparent border-0 outline-none p-0 m-0",
    // Fills the wrapper so clicking anywhere in the box focuses the text, rather
    // than only the glyph-width of the current value.
    "grow",
    // Without this an input refuses to shrink below its default size and forces
    // the wrapper wider than its container.
    "min-w-0 w-full",
    // Stretches to the wrapper's height so the click target is the full box.
    "self-stretch",
    // Inherits the sans stack, so Hindi falls through to Devanagari with no extra class.
    "font-sans",
    // A field marked `lang="hi"` takes the taller Devanagari line, or the headline stroke
    // and matras clip, as they do on `Text` and `Textarea`.
    "[&:lang(hi)]:text-body-hi",
    "text-foreground",
    // Subtle rather than muted: placeholder text must be clearly lighter than a
    // real value, or an empty field looks filled in.
    "placeholder:text-subtle-foreground",
    "disabled:cursor-not-allowed disabled:text-disabled-foreground",
    // Safari otherwise overrides the color of a disabled input with its own.
    "disabled:[-webkit-text-fill-color:var(--disabled-foreground)]",
  ],
  {
    variants: {
      size: {
        sm: "text-body-dense",
        md: "text-body",
        lg: "text-body",
      },
      tone: {
        default: "",
        inverse: "text-foreground-inverse placeholder:text-foreground-inverse/60",
      },
      // The mono face with tabular figures, for a value that is a token to match
      // character by character: a phone number, a variable name, a URL, a header, an id.
      mono: {
        true: "font-mono tabular-nums tracking-normal",
        false: "",
      },
    },
    defaultVariants: { size: "md", tone: "default", mono: false },
  },
);

export type InputSize = NonNullable<VariantProps<typeof wrapper>["size"]>;
export type InputTone = NonNullable<VariantProps<typeof wrapper>["tone"]>;

/**
 * Text-entry types only. `checkbox`, `radio`, and `range` have their own
 * primitives because their semantics and styling have nothing in common with a
 * text field, and `file` needs a different control entirely.
 */
export type InputType =
  | "text"
  | "email"
  | "password"
  | "tel"
  | "url"
  | "search"
  | "number"
  // The browser's own date picker: it brings the OS picker on mobile, keyboard entry
  // and locale-correct display, none of which a div-based calendar gets right.
  | "date"
  // Its time counterpart, for the same reasons: an hour and minute, in the viewer's own
  // 12- or 24-hour convention, with the OS picker on mobile.
  | "time";

export type InputProps = Omit<
  React.ComponentPropsWithRef<"input">,
  "type" | "size" | "className"
> & {
  /** Height from the shared control scale. Defaults to `md`. */
  size?: InputSize;
  /**
   * Failed validation. Sets `aria-invalid` and thickens the border as well as
   * reddening it. The message itself belongs to `Field`.
   */
  invalid?: boolean;
  /** `inverse` for a field on the inverted surface of the save bar. Defaults to `default`. */
  tone?: InputTone;
  /** Leading icon or unit, for example a search glyph or a currency symbol. */
  startAdornment?: React.ReactNode;
  /** Trailing icon or unit, for example "ms" on a duration field. */
  endAdornment?: React.ReactNode;
  /**
   * An interactive control inside the trailing edge, such as a show-password or
   * copy button. Unlike an adornment it is announced and takes clicks, so it must
   * carry its own accessible name.
   */
  endAction?: React.ReactNode;
  /**
   * Draws the value in the mono face, for a value that is an identifier: a phone number,
   * a variable name, a URL, a header or an id.
   */
  mono?: boolean;
  /** Text-entry type. Defaults to `text`. */
  type?: InputType;
  /**
   * Classes for the outer box rather than the input, for width and placement.
   * `className` targets the input itself.
   */
  wrapperClassName?: string;
  className?: string;
};

/**
 * An adornment is decoration or a unit label, never squeezed by a long value and
 * never stretched by a short one. Clicks belong to the input behind it, which the
 * label's `htmlFor` already targets.
 */
const adornment =
  "inline-flex items-center justify-center shrink-0 text-muted-foreground leading-none pointer-events-none";

export function Input({
  size,
  invalid = false,
  tone,
  startAdornment,
  endAdornment,
  endAction,
  mono = false,
  type = "text",
  disabled = false,
  className,
  wrapperClassName,
  ...rest
}: InputProps) {
  return (
    <div
      className={cn(
        wrapper({ size, invalid, tone }),
        disabled && "cursor-not-allowed",
        wrapperClassName,
      )}
    >
      {startAdornment === undefined ? null : (
        <span aria-hidden="true" className={adornment}>
          {startAdornment}
        </span>
      )}
      <input
        {...rest}
        type={type}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        className={cn(field({ size, tone, mono }), className)}
      />
      {endAdornment === undefined ? null : (
        <span aria-hidden="true" className={adornment}>
          {endAdornment}
        </span>
      )}
      {endAction === undefined ? null : (
        // Pulled in by the wrapper's own padding so a square icon button sits flush
        // with the border instead of floating a padding's width away from it.
        <span className="inline-flex items-center shrink-0 -me-2">{endAction}</span>
      )}
    </div>
  );
}
