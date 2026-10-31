"use client";

import { useState } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * The only primitive that renders a `<textarea>`. Used for agent prompts and
 * system messages, which are the longest text in the product.
 *
 * Auto-grow is deliberately not supported. It requires measuring on every
 * keystroke, and for a multi-thousand-word system prompt the honest answer is a
 * scrollable box with a resize handle rather than a field that grows past the
 * viewport.
 */

const textarea = cva(
  [
    "appearance-none block w-full box-border",
    "bg-surface disabled:bg-background-sunken",
    "rounded-md border border-border-strong disabled:border-border-default",
    "hover:not-focus:not-disabled:border-muted-foreground focus:border-ring",
    "p-3",
    "font-sans",
    "text-foreground disabled:text-disabled-foreground",
    // The ring sits flush on the edge, as it does on `Input`.
    "outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-0",
    "transition-[border-color,background-color] duration-instant ease-out",
    "placeholder:text-subtle-foreground",
    "disabled:cursor-not-allowed",
    "disabled:[-webkit-text-fill-color:var(--disabled-foreground)]",
  ],
  {
    variants: {
      // Prose needs a reading line height, which each role supplies. `md` uses the
      // 24px line of the Hindi role: the headline stroke and matras of Devanagari
      // need that room, and English reads comfortably on it in a long prompt.
      size: {
        sm: "text-body-dense",
        md: "text-body-hi",
        lg: "text-lg",
      },
      resize: {
        none: "resize-none",
        // Horizontal resize is never offered: widening a textarea past its column
        // breaks the form's layout, and no user wants that.
        vertical: "resize-y",
      },
      invalid: {
        // Width as well as color, so the state is not carried by hue alone. Red
        // stays through hover and focus; the outline marks focus.
        true: "border-2 border-danger hover:not-focus:not-disabled:border-danger focus:border-danger",
        false: "",
      },
    },
    defaultVariants: { size: "md", resize: "vertical", invalid: false },
  },
);

export type TextareaSize = NonNullable<VariantProps<typeof textarea>["size"]>;
export type TextareaResize = NonNullable<VariantProps<typeof textarea>["resize"]>;

/** Length of the initial value, for seeding the character count. */
function initialLength(
  value: string | readonly string[] | number | undefined,
  defaultValue: string | readonly string[] | number | undefined,
): number {
  const initial = value ?? defaultValue;
  return initial === undefined ? 0 : String(initial).length;
}

export type TextareaProps = Omit<React.ComponentPropsWithRef<"textarea">, "rows" | "className"> & {
  /** Font size from the control scale. Defaults to `md`. */
  size?: TextareaSize;
  /** Failed validation. Sets `aria-invalid` and thickens the border. */
  invalid?: boolean;
  /** Visible height in lines. Defaults to 3, enough to show context while typing. */
  rows?: number;
  /** Whether the user may drag the box taller. Defaults to `vertical`. */
  resize?: TextareaResize;
  /**
   * Caps the value's length and shows a live character count. Omit for no limit
   * and no counter, which is the right choice for a system prompt.
   */
  maxLength?: number;
  /**
   * Classes for the outer column that holds the field and its counter, for width
   * and placement. `className` targets the textarea itself.
   */
  wrapperClassName?: string;
  className?: string;
};

export function Textarea({
  size,
  invalid = false,
  rows = 3,
  resize,
  maxLength,
  disabled = false,
  value,
  defaultValue,
  onChange,
  className,
  wrapperClassName,
  ...rest
}: TextareaProps) {
  // Mirrors the value's length rather than owning the value. A controlled
  // caller keeps ownership of the text; this only tracks what to display in the
  // counter, so the component works both controlled and uncontrolled.
  const [length, setLength] = useState(() => initialLength(value, defaultValue));

  const characterCount = value === undefined ? length : String(value).length;

  return (
    <div className={cn("flex flex-col min-w-0", wrapperClassName)}>
      <textarea
        {...rest}
        rows={rows}
        maxLength={maxLength}
        disabled={disabled}
        value={value}
        defaultValue={defaultValue}
        aria-invalid={invalid || undefined}
        onChange={(event) => {
          setLength(event.target.value.length);
          onChange?.(event);
        }}
        className={cn(textarea({ size, resize, invalid }), className)}
      />
      {maxLength === undefined ? null : (
        <span
          // Polite rather than assertive: the count updates on every keystroke,
          // and an assertive region would interrupt the user constantly.
          aria-live="polite"
          className={cn(
            // Right-aligned under the field, where it reads as metadata about the
            // box above rather than as a label for something below. Tabular
            // figures so the count does not jitter the layout as digits change
            // width while typing.
            "self-end mt-1 text-caption tabular-nums",
            // The user has hit the ceiling, which is worth more than quiet grey.
            characterCount >= maxLength ? "text-danger-foreground" : "text-subtle-foreground",
          )}
        >
          {characterCount} / {maxLength}
        </span>
      )}
    </div>
  );
}
