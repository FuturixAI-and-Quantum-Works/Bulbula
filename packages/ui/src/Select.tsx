import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A native `<select>` with the platform chevron replaced by our own.
 *
 * Native is deliberate. A custom listbox has to reimplement type-ahead, arrow
 * and Home/End navigation, and the whole focus-trap dance, and it loses the OS
 * picker on mobile, which is a better experience than any div-based menu. The
 * cost is that option rows cannot be styled, and that is a fair trade.
 *
 * Reach for a custom combobox only when the requirement genuinely exceeds a
 * native select: search-as-you-type over hundreds of options, multi-select
 * chips, or per-option icons.
 */

const select = cva(
  [
    // Removes the platform chevron and the OS bezel so the control matches the
    // rest of the form. The replacement chevron is rendered below, and the
    // control keeps working with the keyboard because the element is unchanged.
    "appearance-none w-full box-border",
    "bg-surface disabled:bg-background-sunken",
    "rounded-md border border-border-strong disabled:border-border-default",
    "hover:not-focus:not-disabled:border-muted-foreground focus:border-ring",
    "font-sans",
    "text-foreground disabled:text-disabled-foreground",
    // The ring sits flush on the edge, as it does on `Input`.
    "outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-0",
    "transition-[border-color,background-color] duration-instant ease-out",
    "cursor-pointer disabled:cursor-not-allowed",
    "disabled:[-webkit-text-fill-color:var(--disabled-foreground)]",
  ],
  {
    variants: {
      // Inline padding is asymmetric: the trailing side reserves room for the
      // chevron so a long option label can never run underneath it.
      size: {
        sm: "h-control-sm ps-3 pe-9 text-body-dense",
        md: "h-control-md ps-3 pe-10 text-body",
        lg: "h-control-lg ps-4 pe-12 text-body",
      },
      invalid: {
        // Thicker as well as red. Red stays through hover and focus.
        true: "border-2 border-danger hover:not-focus:not-disabled:border-danger focus:border-danger",
        false: "",
      },
    },
    defaultVariants: { size: "md", invalid: false },
  },
);

export type SelectSize = NonNullable<VariantProps<typeof select>["size"]>;

/**
 * The sentinel value for the placeholder option. The empty string is what a
 * native select reports for an option with no value, so a required select with
 * the placeholder still chosen fails HTML validation on submit for free.
 */
const PLACEHOLDER_VALUE = "";

export type SelectProps = Omit<
  React.ComponentPropsWithRef<"select">,
  "size" | "multiple" | "className"
> & {
  /** Height from the shared control scale. Defaults to `md`. */
  size?: SelectSize;
  /** Failed validation. Sets `aria-invalid` and thickens the border. */
  invalid?: boolean;
  /**
   * Text for the empty choice, for example "Select a voice". Rendered as a
   * disabled option so it can be shown but not re-picked once a real value is
   * chosen.
   */
  placeholder?: string;
  /** `<option>` and `<optgroup>` elements. */
  children?: React.ReactNode;
  /** Classes for the positioning wrapper, for width and placement. */
  wrapperClassName?: string;
  className?: string;
};

export function Select({
  size,
  invalid = false,
  placeholder,
  disabled = false,
  value,
  defaultValue,
  className,
  wrapperClassName,
  children,
  ...rest
}: SelectProps) {
  // Uncontrolled selects need the placeholder to win initially, which only
  // happens if it is the default value.
  const resolvedDefaultValue =
    defaultValue === undefined && value === undefined && placeholder !== undefined
      ? PLACEHOLDER_VALUE
      : defaultValue;

  const showsPlaceholder = value === PLACEHOLDER_VALUE;

  return (
    // `relative` establishes the containing block for the chevron.
    <div className={cn("relative flex items-center min-w-0", wrapperClassName)}>
      <select
        {...rest}
        disabled={disabled}
        value={value}
        defaultValue={resolvedDefaultValue}
        aria-invalid={invalid || undefined}
        className={cn(
          select({ size, invalid }),
          // Shown while the placeholder option is selected, so an unset select
          // reads as empty rather than as a real choice the user made.
          showsPlaceholder && "text-subtle-foreground",
          className,
        )}
      >
        {placeholder === undefined ? null : (
          // `disabled` keeps it out of the list once a real option is chosen,
          // while `hidden` removes it from the popup on browsers that honour
          // that, so the user is not offered "no choice" as a choice.
          <option value={PLACEHOLDER_VALUE} disabled hidden>
            {placeholder}
          </option>
        )}
        {children}
      </select>
      <span
        aria-hidden="true"
        className={cn(
          // `end-3` sits inside the padding reserved above. Clicks must reach the
          // select underneath, which owns the picker.
          "absolute end-3 inline-flex items-center justify-center pointer-events-none",
          disabled ? "text-disabled-foreground" : "text-muted-foreground",
        )}
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          // Inherits the wrapper's token color rather than hardcoding a stroke,
          // so the chevron follows the disabled and themed states.
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          // Sized with a utility rather than the SVG geometry attributes, because
          // a token is a CSS custom property and an SVG attribute cannot resolve
          // `var()`.
          className="size-4 block"
        >
          <path d="M4 6l4 4 4-4" />
        </svg>
      </span>
    </div>
  );
}
