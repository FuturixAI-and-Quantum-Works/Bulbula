"use client";

import { useRef } from "react";
import { CharacterCount } from "./CharacterCount";
import { cn } from "./cn";

/**
 * A `Textarea` that marks the `{variables}` in what is typed, so the parts a call fills
 * in are visible as such.
 *
 * A prompt mixes words the agent says and words the platform replaces, `{firstName}`
 * or `{orderId}`, and nothing in plain text tells them apart. The marks are drawn on a
 * layer behind the field, in the same font, padding and wrapping, while the field's own
 * text is transparent over it, so the person types into a normal textarea and sees the
 * marks move with it. The two scroll together.
 *
 * The layer is a picture of the text and nothing more: hidden from assistive technology,
 * deaf to the pointer, and never the source of the value.
 *
 * With `maxLength` it shows the same count under the field as `Textarea` does, so a long
 * paste that hits the ceiling is not cut off without a word.
 */

/**
 * A `{name}` token: a letter or underscore, then letters, digits and underscores, so
 * `{firstName}` and `{order_id}` both mark. The call engine fills exactly this pattern, and
 * marking a narrower one would leave a placeholder that does get filled looking like plain
 * words.
 */
const VARIABLE = /(\{[A-Za-z_][A-Za-z0-9_]*\})/g;

export type HighlightedTextareaProps = Omit<
  React.ComponentPropsWithRef<"textarea">,
  "className" | "rows" | "value" | "defaultValue" | "children"
> & {
  value: string;
  /** Visible height in lines. */
  rows: number;
  /** Failed validation. Sets `aria-invalid` and thickens the border. */
  invalid?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

/** Everything the two layers must share, or the marks drift off the words. */
const shared = [
  "box-border m-0 p-3 w-full font-sans text-body-hi",
  "whitespace-pre-wrap wrap-break-word [scrollbar-gutter:stable]",
].join(" ");

export function HighlightedTextarea({
  value,
  rows,
  invalid = false,
  disabled = false,
  maxLength,
  className,
  onScroll,
  ...rest
}: HighlightedTextareaProps) {
  const backdropRef = useRef<HTMLDivElement | null>(null);

  return (
    <div className={cn("flex flex-col min-w-0", className)}>
      <div className="relative bg-surface rounded-md">
        <div
          ref={backdropRef}
          aria-hidden="true"
          className={cn(
            shared,
            "absolute overflow-hidden pointer-events-none text-foreground",
            invalid ? "inset-0.5" : "inset-px",
          )}
        >
          {value.split(VARIABLE).map((part, index) =>
            // `split` with one capture group puts every match at an odd index.
            index % 2 === 1 ? (
              <mark
                key={index}
                className="bg-info-subtle text-info-foreground rounded-xs ring-1 ring-info-border"
              >
                {part}
              </mark>
            ) : (
              part
            ),
          )}
          {/* A final newline has no width, so the layer needs a character to keep its last line. */}{" "}
        </div>
        <textarea
          {...rest}
          value={value}
          rows={rows}
          maxLength={maxLength}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          onScroll={(event) => {
            if (backdropRef.current !== null) {
              backdropRef.current.scrollTop = event.currentTarget.scrollTop;
            }
            onScroll?.(event);
          }}
          className={cn(
            shared,
            "relative block resize-none overflow-y-auto appearance-none",
            "bg-transparent text-transparent caret-foreground selection:bg-info-subtle selection:text-transparent",
            "rounded-md border border-border-strong",
            "hover:not-focus:not-disabled:border-muted-foreground focus:border-ring",
            "outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-0",
            "transition-[border-color] duration-instant ease-out",
            "disabled:cursor-not-allowed",
            invalid &&
              "border-2 border-danger hover:not-focus:not-disabled:border-danger focus:border-danger",
          )}
        />
      </div>
      {maxLength === undefined ? null : <CharacterCount count={value.length} max={maxLength} />}
    </div>
  );
}
