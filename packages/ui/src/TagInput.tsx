"use client";

import { useState } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";
import { IconButton } from "./IconButton";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A list of short values entered one at a time, shown as removable chips.
 *
 * Exists because a comma-separated text field is the wrong control for a set. The
 * user cannot see where one entry ends and the next begins, a trailing comma
 * silently creates an empty member, and removing the third of six means careful
 * cursor work. Chips make each member a thing you can see and delete.
 *
 * Committing on Enter *and* on comma is deliberate: both are what people try, and
 * a control that accepts only one of them reads as broken. Blur commits too, so a
 * value typed and then clicked away from is not silently discarded, which is the
 * single most common way a tag input loses work.
 *
 * The text field stays a real `<input>` so `Field` can wire its label and
 * `aria-describedby` to it, and so a password manager or IME behaves normally.
 */

const wrapper = cva(
  [
    "flex flex-wrap items-center gap-2",
    "bg-surface has-disabled:bg-background-sunken has-disabled:border-border-default",
    "border border-border-strong",
    "transition-[border-color,box-shadow,background-color] duration-instant ease-out",
    "min-w-0",
    // The ring belongs to the box the user sees, and focus lands on the inner
    // input, so it is drawn on focus-within exactly as `Input` does it.
    "focus-within:outline-2 focus-within:outline-ring focus-within:outline-offset-0",
  ],
  {
    variants: {
      size: {
        // A minimum rather than a fixed height: the box grows as chips wrap onto
        // further lines, which a fixed control height would clip.
        sm: "min-h-control-sm px-3 py-1 rounded-md",
        md: "min-h-control-md px-3 py-1.5 rounded-md",
      },
      invalid: {
        // Thicker as well as red, so the state survives without color vision.
        true: "border-2 border-danger",
        false:
          "hover:not-focus-within:not-has-disabled:border-muted-foreground focus-within:border-ring",
      },
    },
    defaultVariants: { size: "md", invalid: false },
  },
);

export type TagInputSize = NonNullable<VariantProps<typeof wrapper>["size"]>;

/** Remove glyph. Inline so the package keeps no icon-set dependency. */
function RemoveIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
      // Sized by class rather than by the SVG geometry attributes, which cannot
      // resolve a `var()` and would hardcode a pixel value.
      className="size-3 block"
    >
      <path d="M12 4 4 12M4 4l8 8" />
    </svg>
  );
}

export type TagInputProps = {
  /** The current values, in the order they are shown. */
  value: readonly string[];
  /** Called with the next list. The caller owns the state. */
  onChange: (next: readonly string[]) => void;
  /** Placeholder for the entry field, for example "Add a keyword". */
  placeholder?: string;
  /**
   * Ceiling on how many values may be added. The field is disabled at the limit
   * rather than silently dropping what the user typed.
   */
  maxTags?: number;
  /** Ceiling on one value's length, enforced on the entry field. */
  maxTagLength?: number;
  /**
   * Normalises a value before it is added, and rejects it by returning null.
   * Used for a list whose members have a format, such as a language tag.
   */
  normalize?: (raw: string) => string | null;
  /** Names each chip's remove button, as `Remove ${label}`. Defaults to "value". */
  itemNoun?: string;
  size?: TagInputSize;
  /** Failed validation. Sets `aria-invalid` on the field and thickens the border. */
  invalid?: boolean;
  /*
    These four are spread in from `Field`, whose control props type declares
    `aria-describedby` and `required` as possibly-undefined rather than optional.
    Under `exactOptionalPropertyTypes` those are different types, so each carries
    an explicit `| undefined`, since a plain `?:` would reject the spread.
  */
  required?: boolean | undefined;
  disabled?: boolean;
  /** Wired by `Field`, and applied to the entry field so the label targets it. */
  id?: string | undefined;
  "aria-describedby"?: string | undefined;
  /** Classes for the box. `className` targets the entry field. */
  wrapperClassName?: string;
  className?: string;
};

export function TagInput({
  value,
  onChange,
  placeholder,
  maxTags,
  maxTagLength,
  normalize,
  itemNoun = "value",
  size,
  invalid = false,
  required,
  disabled = false,
  id,
  "aria-describedby": describedBy,
  wrapperClassName,
  className,
}: TagInputProps) {
  const [draft, setDraft] = useState("");
  /**
   * The last change, announced politely.
   *
   * Without it, adding or removing a chip is a purely visual event: focus stays
   * in the text field, so a screen reader says nothing at all and the user has no
   * confirmation their Enter press did anything.
   */
  const [status, setStatus] = useState("");

  const isFull = maxTags !== undefined && value.length >= maxTags;

  /** Adds the draft, if it survives normalising and is not already present. */
  function commit(raw: string): void {
    const trimmed = raw.trim();
    if (trimmed === "" || isFull) {
      setDraft("");
      return;
    }

    const normalized = normalize === undefined ? trimmed : normalize(trimmed);
    if (normalized === null || normalized === "") {
      // Kept in the field rather than discarded: the user typed something the
      // caller rejected, and clearing it would hide why nothing happened.
      setStatus(`${trimmed} is not a valid ${itemNoun}`);
      return;
    }

    // Duplicates are dropped silently but the draft still clears, because the
    // value the user asked for is present either way.
    if (!value.includes(normalized)) {
      onChange([...value, normalized]);
      setStatus(`Added ${normalized}`);
    }
    setDraft("");
  }

  function remove(target: string): void {
    onChange(value.filter((entry) => entry !== target));
    setStatus(`Removed ${target}`);
  }

  return (
    <div className={cn(wrapper({ size, invalid }), wrapperClassName)}>
      {value.map((entry) => (
        <span
          key={entry}
          className={cn(
            "inline-flex items-center gap-1 shrink-0 min-w-0",
            "ps-2 pe-1 rounded-xs border",
            "bg-background-sunken border-border-default",
            "font-sans text-body-dense",
            disabled ? "text-disabled-foreground" : "text-foreground",
          )}
        >
          <span className="min-w-0 truncate">{entry}</span>
          <IconButton
            label={`Remove ${entry}`}
            icon={<RemoveIcon />}
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => remove(entry)}
            // Shrinks the visible box inside the chip. The 44px hit area
            // `IconButton` adds is a pseudo-element and is unaffected, so the
            // chip stays compact while the target stays reachable by thumb.
            className="size-5"
          />
        </span>
      ))}

      <input
        id={id}
        type="text"
        value={draft}
        placeholder={isFull ? undefined : placeholder}
        maxLength={maxTagLength}
        disabled={disabled || isFull}
        // The entry field is empty after every commit, so a native `required` on it
        // would block the form even with chips present. The list is what is required.
        required={required === true && value.length === 0}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        onChange={(event) => {
          const next = event.target.value;
          // A comma is a commit rather than a character, which is what makes a
          // pasted "one, two, three" become three chips instead of one.
          if (next.includes(",")) {
            for (const part of next.split(",")) {
              commit(part);
            }
            return;
          }
          setDraft(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            // Otherwise Enter submits the surrounding form, which for an agent
            // builder means saving on the way to adding a keyword.
            event.preventDefault();
            commit(draft);
            return;
          }
          if (event.key === "Backspace" && draft === "") {
            const last = value.at(-1);
            if (last !== undefined) {
              remove(last);
            }
          }
        }}
        // Commits on blur so a typed value is not lost by clicking elsewhere.
        onBlur={() => commit(draft)}
        className={cn(
          "appearance-none bg-transparent border-0 outline-none p-0 m-0",
          // Grows to fill the rest of the line but keeps a usable width when
          // chips have consumed most of it, rather than collapsing to nothing.
          "grow min-w-24",
          "font-sans text-body",
          "text-foreground placeholder:text-subtle-foreground",
          "disabled:cursor-not-allowed disabled:text-disabled-foreground",
          className,
        )}
      />

      <VisuallyHidden aria-live="polite">{status}</VisuallyHidden>
    </div>
  );
}
